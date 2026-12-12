import zlib from "node:zlib";
import type { AppConfig } from "./config.ts";
import type { ServerTimingPhase } from "./types.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export class B3IQError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;

  constructor(status: number, code: string, detail: string) {
    super(`${code} (HTTP ${status}): ${detail}`);
    this.name = "B3IQError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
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
  prompt_tokens: number;
  completion_tokens: number;
  model: string;
}

export function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseServerTiming(header: string | null): ServerTimingPhase[] {
  if (!header) return [];
  const phases: ServerTimingPhase[] = [];
  for (const rawPart of header.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const segments = part.split(";").map((s) => s.trim());
    const name = segments[0];
    if (!name) continue;
    for (const seg of segments.slice(1)) {
      const match = /^dur\s*=\s*([0-9]+(?:\.[0-9]+)?)$/i.exec(seg);
      if (match) {
        const dur = Number.parseFloat(match[1]);
        if (Number.isFinite(dur)) phases.push({ name, dur_ms: roundMs(dur) });
        break;
      }
    }
  }
  return phases;
}

export function estimateRunCostUsd(params: {
  promptTokens: number;
  completionTokens: number;
  vmSeconds: number;
}): number {
  const inputCost = (Math.max(0, params.promptTokens) / 1_000_000) * 0.1;
  const outputCost = (Math.max(0, params.completionTokens) / 1_000_000) * 0.3;
  const computeCost = Math.max(0, params.vmSeconds) * 0.000015;
  return Math.round((inputCost + outputCost + computeCost) * 1_000_000) / 1_000_000;
}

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
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly inferTimeoutMs: number;
  readonly execTimeoutMs: number;

  constructor(config: Pick<AppConfig, "b3iqApiUrl" | "b3iqApiKey" | "inferTimeoutMs" | "execTimeoutMs">) {
    this.baseUrl = config.b3iqApiUrl.replace(/\/+$/, "");
    this.apiKey = config.b3iqApiKey;
    this.inferTimeoutMs = config.inferTimeoutMs;
    this.execTimeoutMs = config.execTimeoutMs;
  }

  #headers(extra: Record<string, string> = {}, includeInSandboxBearer = false): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    } else if (includeInSandboxBearer) {
      headers.authorization = "Bearer in-sandbox";
    }
    return headers;
  }

  async #fetchJson<T>(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<{ data: T; headers: Headers; duration_ms: number }> {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      const duration_ms = roundMs(performance.now() - started);
      const text = await resp.text();
      if (!resp.ok) {
        let code = `http_${resp.status}`;
        let detail = text.slice(0, 320);
        try {
          const parsed = JSON.parse(text) as { error?: { code?: string; message?: string }; message?: string };
          code = parsed.error?.code || code;
          detail = parsed.error?.message || parsed.message || detail;
        } catch {
          // keep text
        }
        throw new B3IQError(resp.status, code, detail);
      }
      const data = (text ? JSON.parse(text) : {}) as T;
      return { data, headers: resp.headers, duration_ms };
    } finally {
      clearTimeout(timer);
    }
  }

  async createSandbox(params: CreateSandboxParams): Promise<{ sandbox: SandboxInfo; duration_ms: number }> {
    const { data, duration_ms } = await this.#fetchJson<SandboxInfo>(
      `${this.baseUrl}/v1/sandboxes`,
      {
        method: "POST",
        headers: this.#headers({ "content-type": "application/json" }),
        body: JSON.stringify({ ...params, on_idle: "stop" }),
      },
      25_000,
    );
    return { sandbox: data, duration_ms };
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
      throw new B3IQError(500, "write_files_failed", res.stderr || res.stdout || "exec failed");
    }
  }

  async forkSandbox(
    sandboxId: string,
    count: number,
    metadata?: Record<string, string>,
  ): Promise<ForkSandboxResult> {
    const { data, headers, duration_ms } = await this.#fetchJson<
      { data?: SandboxInfo[]; sandboxes?: SandboxInfo[]; id?: string } | SandboxInfo[]
    >(
      `${this.baseUrl}/v1/sandboxes/${encodeURIComponent(sandboxId)}/fork`,
      {
        method: "POST",
        headers: this.#headers({ "content-type": "application/json" }),
        body: JSON.stringify({ count, ...(metadata ? { metadata } : {}) }),
      },
      30_000,
    );
    const sandboxes = Array.isArray(data)
      ? data
      : Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.sandboxes)
          ? data.sandboxes
          : data.id
            ? [data as SandboxInfo]
            : [];
    if (sandboxes.length === 0) {
      throw new B3IQError(502, "invalid_fork_response", `Expected ${count} forked sandboxes, received 0`);
    }
    return {
      sandboxes,
      server_timing: parseServerTiming(headers.get("server-timing")),
      duration_ms,
    };
  }

  async execCommand(
    sandboxId: string,
    cmd: string[],
    cwd = "/workspace",
    timeoutMs = this.execTimeoutMs,
  ): Promise<ExecCommandResult> {
    const { data, duration_ms } = await this.#fetchJson<{
      exit_code?: number | null;
      signal?: string | null;
      timed_out?: boolean;
      stdout?: string;
      stderr?: string;
    }>(
      `${this.baseUrl}/v1/sandboxes/${encodeURIComponent(sandboxId)}/exec`,
      {
        method: "POST",
        headers: this.#headers({ "content-type": "application/json" }),
        body: JSON.stringify({ cmd, cwd, timeout_ms: timeoutMs }),
      },
      timeoutMs + 5_000,
    );
    return {
      exit_code: data.exit_code ?? null,
      signal: data.signal ?? null,
      timed_out: Boolean(data.timed_out),
      stdout: data.stdout || "",
      stderr: data.stderr || "",
      duration_ms,
    };
  }

  async deleteSandbox(sandboxId: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      await fetch(`${this.baseUrl}/v1/sandboxes/${encodeURIComponent(sandboxId)}`, {
        method: "DELETE",
        headers: this.#headers(),
        signal: controller.signal,
      });
    } catch {
      // best-effort teardown
    } finally {
      clearTimeout(timer);
    }
  }

  async chatCompletion(params: {
    model: string;
    messages: ChatMessage[];
    temperature: number;
    max_tokens?: number;
  }): Promise<ChatCompletionResult> {
    const { data, duration_ms } = await this.#fetchJson<{
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    }>(
      `${this.baseUrl}/v1/infer/chat/completions`,
      {
        method: "POST",
        headers: this.#headers({ "content-type": "application/json" }, true),
        body: JSON.stringify({
          model: params.model,
          messages: params.messages,
          temperature: params.temperature,
          max_tokens: params.max_tokens ?? 220,
          response_format: { type: "json_object" },
        }),
      },
      this.inferTimeoutMs,
    );
    return {
      content: data.choices?.[0]?.message?.content || "",
      duration_ms,
      prompt_tokens: Number(data.usage?.prompt_tokens || 110),
      completion_tokens: Number(data.usage?.completion_tokens || 70),
      model: String(data.model || params.model),
    };
  }
}
