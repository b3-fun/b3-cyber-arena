import zlib from "node:zlib";
import { B3IQ, B3IQError, type ClientOptions, type ServerTiming } from "@b3iq/sdk";
import { reportedTokens } from "../redteam-service/inference.mjs";
import type { AppConfig } from "./config.ts";
import type { ServerTimingPhase } from "./types.ts";

export { B3IQError };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface SandboxInfo {
  id: string;
  status: string;
  forkable?: boolean;
  metadata?: Record<string, string> | null;
}

export interface CreateSandboxParams {
  template: string;
  vcpu: number;
  memory_mib: number;
  timeout_s: number;
  forkable?: boolean;
  egress: { mode: "deny" | "public" | "allowlist"; allow?: string[] };
  metadata?: Record<string, string>;
}

export interface ForkSandboxResult {
  sandboxes: SandboxInfo[];
  server_timing: ServerTimingPhase[];
  duration_ms: number;
}

export interface ExecCommandResult {
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
  stdout: string;
  stderr: string;
  duration_ms: number;
}

export interface ChatCompletionResult {
  content: string;
  duration_ms: number;
  usage_reported: boolean;
  prompt_tokens: number;
  completion_tokens: number;
  model: string;
  request_model: string;
}

export function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Server-Timing phases in header order, `total` included, as the fork telemetry shows them. */
function timingPhases(timing: ServerTiming): ServerTimingPhase[] {
  return timing.entries
    .filter((entry) => entry.name === "total" || entry.name in timing.phases)
    .map((entry) => ({ name: entry.name, dur_ms: roundMs(entry.dur) }));
}

/** One deadline for a whole call, retries included. */
function deadline(timeoutMs: number): AbortSignal {
  return AbortSignal.timeout(timeoutMs);
}

/** What the arena needs from B3IQ. Tests stub it; `HttpB3IQClient` implements it with `@b3iq/sdk`. */
export interface B3IQClient {
  createSandbox(params: CreateSandboxParams): Promise<{ sandbox: SandboxInfo; duration_ms: number }>;
  writeFiles(sandboxId: string, files: Record<string, string>): Promise<void>;
  forkSandbox(sandboxId: string, count: number, metadata?: Record<string, string>): Promise<ForkSandboxResult>;
  execCommand(sandboxId: string, cmd: string[], cwd?: string, timeoutMs?: number): Promise<ExecCommandResult>;
  deleteSandbox(sandboxId: string): Promise<void>;
  chatCompletion(params: {
    model: string;
    messages: ChatMessage[];
    temperature: number;
    max_tokens?: number;
  }): Promise<ChatCompletionResult>;
}

export class HttpB3IQClient implements B3IQClient {
  readonly #b3iq: B3IQ;
  readonly #inferTimeoutMs: number;
  readonly #execTimeoutMs: number;

  /**
   * With no options the SDK finds its own way: the node's in-sandbox API when this runs as a deployed service
   * (no key; the service's `uses:` grant decides what it may call), else https://api.b3iq.org with `B3IQ_API_KEY`.
   */
  constructor(config: Pick<AppConfig, "inferTimeoutMs" | "execTimeoutMs">, options: ClientOptions = {}) {
    this.#b3iq = new B3IQ(options);
    this.#inferTimeoutMs = config.inferTimeoutMs;
    this.#execTimeoutMs = config.execTimeoutMs;
  }

  async createSandbox(params: CreateSandboxParams): Promise<{ sandbox: SandboxInfo; duration_ms: number }> {
    const started = performance.now();
    const sandbox = await this.#b3iq.sandboxes.createSandbox(
      { ...params, on_idle: "stop" },
      { signal: deadline(25_000) },
    );
    return { sandbox, duration_ms: roundMs(performance.now() - started) };
  }

  /**
   * Writes multiple files atomically via compressed base64 over POST /exec
   * (avoids large PUT /files proxy limits and executes in a single round-trip).
   */
  async writeFiles(sandboxId: string, files: Record<string, string>): Promise<void> {
    const encoded = zlib.deflateSync(Buffer.from(JSON.stringify(files), "utf8")).toString("base64");
    const py = [
      "import base64, json, os, zlib",
      `data = json.loads(zlib.decompress(base64.b64decode('${encoded}')).decode('utf-8'))`,
      "for p, content in data.items():",
      "    d = os.path.dirname(p)",
      "    if d: os.makedirs(d, exist_ok=True)",
      "    with open(p, 'w', encoding='utf-8') as f: f.write(content)",
      "print('OK', len(data))",
    ].join("\n");
    const res = await this.execCommand(sandboxId, ["python3", "-c", py], "/workspace", 15_000);
    if (res.exit_code !== 0) {
      throw new B3IQError({
        status: 500,
        code: "write_files_failed",
        detail: res.stderr || res.stdout || "exec failed",
      });
    }
  }

  async forkSandbox(
    sandboxId: string,
    count: number,
    metadata?: Record<string, string>,
  ): Promise<ForkSandboxResult> {
    const started = performance.now();
    const { data: forks, response } = await this.#b3iq.sandboxes
      .forkSandbox(sandboxId, { count, metadata }, { signal: deadline(30_000) })
      .withResponse();
    if (forks.data.length === 0) {
      throw new B3IQError({
        status: 502,
        code: "invalid_fork_response",
        detail: `Expected ${count} forked sandboxes, received 0`,
      });
    }
    return {
      sandboxes: forks.data,
      server_timing: timingPhases(response.timing),
      duration_ms: roundMs(performance.now() - started),
    };
  }

  async execCommand(
    sandboxId: string,
    cmd: string[],
    cwd = "/workspace",
    timeoutMs = this.#execTimeoutMs,
  ): Promise<ExecCommandResult> {
    const started = performance.now();
    const result = await this.#b3iq.sandboxes.exec(
      sandboxId,
      { cmd, cwd, timeout_ms: timeoutMs },
      { signal: deadline(timeoutMs + 5_000) },
    );
    return {
      exit_code: result.exit_code,
      signal: result.signal,
      timed_out: result.timed_out,
      stdout: result.stdout,
      stderr: result.stderr,
      duration_ms: roundMs(performance.now() - started),
    };
  }

  async deleteSandbox(sandboxId: string): Promise<void> {
    try {
      await this.#b3iq.sandboxes.deleteSandbox(sandboxId, { signal: deadline(12_000) });
    } catch {
      // best-effort teardown
    }
  }

  async chatCompletion(params: {
    model: string;
    messages: ChatMessage[];
    temperature: number;
    max_tokens?: number;
  }): Promise<ChatCompletionResult> {
    const started = performance.now();
    const signal = deadline(this.#inferTimeoutMs);
    const ask = (model: string) =>
      this.#b3iq.infer
        .createChatCompletion(
          {
            model,
            messages: params.messages,
            temperature: params.temperature,
            max_tokens: params.max_tokens ?? 220,
            response_format: { type: "json_object" },
          },
          { signal },
        )
        .withResponse();

    let requestModel = params.model;
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask(requestModel);
    } catch (err) {
      // A node that predates b3-fun/b3iq#3483 knows the default model only by its old name.
      const oldNode = requestModel === "b3iq/default" && B3IQError.is(err, "model_not_available") && err.status === 404;
      if (!oldNode) throw err;
      signal.throwIfAborted();
      requestModel = "b3os/default";
      answer = await ask(requestModel);
    }

    const { data, response } = answer;
    return {
      content: data.choices[0]?.message.content || "",
      duration_ms: roundMs(performance.now() - started),
      ...reportedTokens(data.usage),
      model: response.headers.get("x-b3os-model") || data.model || requestModel,
      request_model: requestModel,
    };
  }
}
