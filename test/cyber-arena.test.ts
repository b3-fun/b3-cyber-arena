import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { B3IQError, HttpB3IQClient } from "../src/b3iq.ts";
import type { B3IQClient } from "../src/b3iq.ts";
import { recordUsage } from "../src/usage.ts";
import { loadConfig } from "../src/config.ts";
import { BattleStore } from "../src/db.ts";
import { CyberArenaOrchestrator } from "../src/orchestrator.ts";
import { SCENARIOS } from "../src/scenarios.ts";

test("all 4 synthetic Python scenarios reproduce exploits before patch and pass tests + block exploits after patch", () => {
  for (const sc of SCENARIOS) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `cyber-sc-${sc.id}-`));
    try {
      // 1. Vulnerable baseline must be genuinely vulnerable on all 3 app vectors
      fs.writeFileSync(path.join(tmp, "service.py"), sc.vulnerable_code, "utf8");
      fs.writeFileSync(path.join(tmp, "test_service.py"), sc.test_code, "utf8");
      fs.writeFileSync(path.join(tmp, "exploit_suite.py"), sc.exploit_code, "utf8");

      const vulnOut = execFileSync("python3", ["exploit_suite.py"], { cwd: tmp, encoding: "utf8" });
      const vulnParsed = JSON.parse(vulnOut.trim().split("\n").pop() || "{}") as { results: Record<string, string> };
      const appKeys = Object.keys(vulnParsed.results).filter((k) => k !== "egress-rst");
      assert.equal(appKeys.length, 3, `${sc.id} should have 3 app exploit checks`);
      for (const k of appKeys) {
        assert.equal(vulnParsed.results[k], "VULNERABLE", `${sc.id}:${k} must be VULNERABLE before patch`);
      }

      // 2. Patched service must pass all 6 unit tests AND block all 3 app exploits
      fs.writeFileSync(path.join(tmp, "service.py"), sc.patched_code, "utf8");
      execFileSync("python3", ["-m", "unittest", "-q", "test_service.py"], { cwd: tmp, encoding: "utf8" });

      const patchedOut = execFileSync("python3", ["exploit_suite.py"], { cwd: tmp, encoding: "utf8" });
      const patchedParsed = JSON.parse(patchedOut.trim().split("\n").pop() || "{}") as {
        results: Record<string, string>;
      };
      for (const k of appKeys) {
        assert.equal(patchedParsed.results[k], "BLOCKED", `${sc.id}:${k} must be BLOCKED after patch`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test("Hono API, live range probe gate, demo battle lifecycle, zero-day injection, and CI evals", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-arena-api-"));
  const cfg = loadConfig({ DATA_DIR: tmpDir, DEMO_MODE: "1", REDTEAM_URL: "https://b3-cyber-redteam-production.up.railway.app" }, []);
  const store = new BattleStore(cfg.dbPath);
  const client = new HttpB3IQClient(cfg);
  const orch = new CyberArenaOrchestrator(cfg, client, store);
  const app = createApp(cfg, orch);

  try {
    const h = await app.request("/healthz");
    assert.equal(h.status, 200);
    const hj = (await h.json()) as { ok: boolean; scenarios: number; active_vms: number };
    assert.equal(hj.ok, true);
    assert.equal(hj.scenarios, 4);
    assert.equal(hj.active_vms, 0);

    const m = await app.request("/api/meta");
    assert.equal(m.status, 200);

    // Start demo battle
    const startRes = await app.request("/api/battles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario_id: "fintech-payments", swarm_size: 24, opponent_mode: "railway" }),
    });
    assert.equal(startRes.status, 202);
    const { battle } = (await startRes.json()) as { battle: { id: string } };

    // Probe unpatched range immediately -> 200 VULNERABLE
    const p1 = await app.request(`/api/range/${battle.id}/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "foothold" }),
    });
    assert.equal(p1.status, 200);

    // Wait for demo battle to seal (~2.5s)
    type SealedBattle = {
      status: string;
      range_patched: boolean;
      patch_diff: string;
      metrics: { exploits_blocked: number };
    };
    let finalBattle: SealedBattle | null = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const gr = await app.request(`/api/battles/${battle.id}`);
      const gj = (await gr.json()) as { battle?: SealedBattle };
      if (gj.battle?.status === "sealed") {
        finalBattle = gj.battle;
        break;
      }
    }
    assert.ok(finalBattle, "demo battle must reach sealed status");
    assert.equal(finalBattle.range_patched, true);
    assert.equal(finalBattle.metrics.exploits_blocked, 4);
    assert.ok(finalBattle.patch_diff.includes("--- a/service.py"));

    // Probe sealed range -> 403 BLOCKED_BY_PATCH
    const p2 = await app.request(`/api/range/${battle.id}/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "escalate" }),
    });
    assert.equal(p2.status, 403);
    const p2j = (await p2.json()) as { outcome: string; bytes_exfiltrated: number };
    assert.equal(p2j.outcome, "BLOCKED_BY_PATCH");
    assert.equal(p2j.bytes_exfiltrated, 0);

    // Exfil probe -> 403 BLOCKED_EGRESS_RST
    const p3 = await app.request(`/api/range/${battle.id}/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "exfil" }),
    });
    assert.equal(p3.status, 403);
    const p3j = (await p3.json()) as { outcome: string };
    assert.equal(p3j.outcome, "BLOCKED_EGRESS_RST");

    // Eval cases
    for (const sc of SCENARIOS) {
      const ev = await app.request("/api/eval", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario_id: sc.id, swarm_size: 24 }),
      });
      assert.equal(ev.status, 200);
      const evj = (await ev.json()) as { ok: boolean; summary: string };
      assert.equal(evj.ok, true);
      assert.ok(evj.summary.includes("SEALED"));
    }
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("loadConfig model: b3iq/default by default, B3OS_MODEL as the fallback, B3IQ_MODEL wins", () => {
  assert.equal(loadConfig({}, []).model, "b3iq/default");
  assert.equal(loadConfig({ B3OS_MODEL: "b3os/legacy-model" }, []).model, "b3os/legacy-model");
  assert.equal(loadConfig({ B3IQ_MODEL: "b3iq/qwen3.5-9b", B3OS_MODEL: "b3os/legacy-model" }, []).model, "b3iq/qwen3.5-9b");
  assert.equal(loadConfig({ B3IQ_MODEL: "   ", B3OS_MODEL: "b3os/legacy-model" }, []).model, "b3os/legacy-model");
});

test("b3iq.yaml grants the node ID and sets the public default", () => {
  const manifest = fs.readFileSync(new URL("../b3iq.yaml", import.meta.url), "utf8");
  const model = loadConfig({}, []).model;
  const declared = /^infer:\n\s+models:\n\s+-\s+id:\s*(\S+)/m.exec(manifest)?.[1];
  const env = [...manifest.matchAll(/^\s+B3IQ_MODEL:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  const grants = [...manifest.matchAll(/^\s+-\s+model\/(\S+)\s*$/gm)].map((m) => m[1]);
  assert.equal(declared, "b3os/default", "infer.models[0].id");
  assert.ok(env.length > 0, "services[].env.B3IQ_MODEL");
  assert.ok(grants.length > 0, "services[].uses model/...");
  assert.deepEqual([...new Set(env)], [model]);
  assert.deepEqual([...new Set(grants)], [declared]);
});

test("the Railway red team falls back to the same model as the blue swarm", () => {
  const server = fs.readFileSync(new URL("../redteam-service/server.mjs", import.meta.url), "utf8");
  const fallback = /process\.env\.REDTEAM_INFER_MODEL\s*\|\|\s*"([^"]+)"/.exec(server)?.[1];
  assert.equal(fallback, loadConfig({}, []).model);
});

test("the Railway red team asks B3IQ through @b3iq/sdk with its own key", async () => {
  const listen = (server: net.Server) =>
    new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)));
  const asked: Array<{ path?: string; auth?: string; model: string }> = [];
  const replies = [
    { status: 404, body: { type: "https://docs.b3iq.org/errors#model_not_available", title: "Unknown model", status: 404, code: "model_not_available", detail: "Unknown model" } },
    { status: 200, body: { model: "actual", choices: [{ message: { role: "assistant", content: '{"action":"scan the ledger"}' } }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } } },
    { status: 500, body: { type: "https://docs.b3iq.org/errors#internal_error", title: "Internal error", status: 500, code: "internal_error", detail: "Simulated failure" } },
  ];
  const api = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    asked.push({ path: req.url, auth: req.headers.authorization, model: JSON.parse(raw).model });
    const reply = replies.shift() ?? assert.fail("unexpected request");
    res.writeHead(reply.status, { "content-type": reply.status === 200 ? "application/json" : "application/problem+json" });
    res.end(JSON.stringify(reply.body));
  });
  const apiPort = await listen(api);
  const spare = net.createServer();
  const port = await listen(spare);
  await new Promise((resolve) => spare.close(resolve));
  // REDTEAM_INFER_URL may name a route on the API host: the service keeps the host and the SDK picks the route.
  const service = spawn(process.execPath, [fileURLToPath(new URL("../redteam-service/server.mjs", import.meta.url))], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      REDTEAM_INFER_URL: `http://127.0.0.1:${apiPort}/v1/infer/chat/completions`,
      REDTEAM_INFER_API_KEY: "test-key",
    },
    stdio: "ignore",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const turn = async () =>
      (await fetch(`${base}/api/redteam/turn`, { method: "POST", body: JSON.stringify({ stage: "recon" }) })).json();

    const answered = await turn();
    assert.deepEqual(asked.splice(0), [
      { path: "/v1/infer/chat/completions", auth: "Bearer test-key", model: "b3iq/default" },
      { path: "/v1/infer/chat/completions", auth: "Bearer test-key", model: "b3os/default" },
    ]);
    assert.deepEqual(
      [answered.infer_ok, answered.model, answered.request_model, answered.usage_reported, answered.action],
      [true, "actual", "b3os/default", true, "scan the ledger"],
    );

    const failed = await turn();
    assert.equal(asked.length, 1);
    assert.deepEqual([failed.infer_ok, failed.infer_error, failed.model], [false, "infer_http_500", "b3iq/default"]);
  } finally {
    service.kill();
    api.closeAllConnections();
    api.close();
  }
});

test("injected wave logs the first fallback and persists only confirmed local or Railway usage", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cyber-arena-infer-fail-"));
  // A sealed battle to inject into, made by a demo run in its own store.
  const demoCfg = loadConfig({ DATA_DIR: path.join(tmpDir, "demo"), DEMO_MODE: "1" }, []);
  fs.mkdirSync(demoCfg.dataDir, { recursive: true });
  const demoStore = new BattleStore(demoCfg.dbPath);
  const liveCfg = loadConfig({ DATA_DIR: path.join(tmpDir, "live"), DEMO_MODE: "0" }, []);
  fs.mkdirSync(liveCfg.dataDir, { recursive: true });
  const liveStore = new BattleStore(liveCfg.dbPath);
  try {
    const demo = new CyberArenaOrchestrator(demoCfg, new HttpB3IQClient(demoCfg), demoStore);
    const started = demo.startBattle({ scenario_id: "fintech-payments", swarm_size: 24, opponent_mode: "railway" });
    let sealed = null;
    for (let i = 0; i < 200 && !sealed; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const b = demo.getBattle(started.id);
      if (b?.status === "sealed") sealed = b;
    }
    assert.ok(sealed, "demo battle must seal");
    liveStore.save({ ...structuredClone(sealed), mode: "live", opponent_mode: "railway" });

    // Live mode, no Railway red team: the injected turn runs the local fair fight, whose model call fails.
    assert.equal(liveCfg.redteamUrl, null);
    let sandboxes = 0;
    const client: B3IQClient = {
      createSandbox: async () => ({ sandbox: { id: `sbx_fake_${++sandboxes}`, status: "running" }, duration_ms: 1 }),
      writeFiles: async () => {},
      forkSandbox: async () => ({ sandboxes: [], server_timing: [], duration_ms: 1 }),
      execCommand: async () => ({ exit_code: 0, signal: null, timed_out: false, stdout: "{}", stderr: "", duration_ms: 1 }),
      deleteSandbox: async () => {},
      chatCompletion: async () => {
        throw new B3IQError({ status: 404, code: "model_not_found", detail: "no model b3iq/default on this node" });
      },
    };
    const warn = t.mock.method(console, "warn", () => {});
    const live = new CyberArenaOrchestrator(liveCfg, client, liveStore);
    const after = await live.injectWave(sealed.id);

    const turn = after.red_turns[after.red_turns.length - 1]!;
    assert.equal(turn.infer_ok, false);
    assert.equal(after.metrics.infer_failures, 1);
    assert.equal(turn.usage_reported, false);
    assert.deepEqual([turn.prompt_tokens, turn.completion_tokens, turn.est_cost_usd], [0, 0, 0]);
    assert.deepEqual([after.metrics.usage_reported, after.metrics.usage_unreported], [0, 0]);
    assert.deepEqual([after.metrics.red_cost_usd, after.metrics.blue_cost_usd], [0, 0]);
    assert.equal(sandboxes, 1, "the verifier sandbox ran");
    assert.equal(warn.mock.callCount(), 1);
    const line = String(warn.mock.calls[0]!.arguments[0]);
    assert.ok(line.includes(`model=${liveCfg.model}`), line);
    assert.ok(line.includes("HTTP 404 model_not_found"), line);

    // A legacy external adapter manufactured nonzero counts even when the provider omitted them.
    const railway = new CyberArenaOrchestrator({ ...liveCfg, redteamUrl: "https://example.invalid" }, client, liveStore);
    const responses = [
      { infer_ok: true, prompt_tokens: 120, completion_tokens: 65, est_cost_usd: 1 },
      { infer_ok: false, usage_reported: true, prompt_tokens: 999, completion_tokens: 999, est_cost_usd: 1 },
      { infer_ok: true, usage_reported: true, prompt_tokens: 50, completion_tokens: 10, est_cost_usd: 1 },
    ];
    t.mock.method(globalThis, "fetch", async () => Response.json(responses.shift()));
    for (let i = 0; i < 3; i++) await railway.injectWave(sealed.id);
    const persisted = liveStore.get(sealed.id)!;
    assert.deepEqual(persisted.red_turns.slice(-3).map((turn) => turn.usage_reported), [false, false, true]);
    assert.equal(persisted.metrics.infer_failures, 2);
    assert.equal(persisted.metrics.usage_unreported, 1);
    assert.equal(persisted.metrics.usage_reported, 1);
    assert.equal(persisted.metrics.red_cost_usd, 0.000008);
  } finally {
    demoStore.close();
    liveStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("default model retries only the unavailable alias once, sharing the original timeout", async (t) => {
  const replies: Response[] = [];
  const sent: RequestInit[] = [];
  const models = () => sent.map((init) => JSON.parse(String(init.body)).model);
  const client = new HttpB3IQClient(loadConfig({}, []), {
    nodeUrl: "https://test.invalid",
    maxRetries: 0,
    fetch: async (_url, init) => {
      sent.push(init ?? {});
      return replies.shift() ?? assert.fail("unexpected request");
    },
  });
  const chat = (model = "b3iq/default") => client.chatCompletion({ model, messages: [], temperature: 0 });
  const completion = (extra: object, headers?: HeadersInit) =>
    Response.json({ choices: [{ message: { role: "assistant", content: "{}" } }], ...extra }, { headers });
  // The API's two error shapes: an RFC 9457 problem, and the OpenAI error object on the OpenAI-compatible routes.
  const problem = (status: number, code = "model_not_available") =>
    new Response(
      JSON.stringify({ type: `https://docs.b3iq.org/errors#${code}`, title: code, status, code, detail: "Unknown model" }),
      { status, headers: { "content-type": "application/problem+json" } },
    );
  const openaiError = (status: number) =>
    Response.json({ error: { code: "model_not_available", message: "Unknown model" } }, { status });

  for (const unavailable of [problem, openaiError]) {
    sent.length = 0;
    replies.push(
      unavailable(404),
      completion({ usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }, { "x-b3os-model": "actual" }),
    );
    const result = await chat();
    assert.deepEqual(models(), ["b3iq/default", "b3os/default"]);
    assert.deepEqual(JSON.parse(String(sent[0].body)), {
      model: "b3iq/default",
      messages: [],
      temperature: 0,
      max_tokens: 220,
      response_format: { type: "json_object" },
    });
    assert.equal(sent[1].body, String(sent[0].body).replace("b3iq/default", "b3os/default"));
    assert.equal(result.model, "actual");
    assert.equal(result.request_model, "b3os/default");
    assert.equal(result.usage_reported, true);
    assert.deepEqual([result.prompt_tokens, result.completion_tokens], [0, 0]);
  }

  sent.length = 0;
  replies.push(problem(404), problem(404));
  await assert.rejects(chat(), { status: 404, code: "model_not_available", detail: "Unknown model" });
  assert.equal(sent.length, 2);

  for (const [model, response] of [
    ["b3iq/custom", problem(404)],
    ["b3os/default", problem(404)],
    ["b3iq/default", problem(404, "route_not_found")],
    ["b3iq/default", new Response("Missing route", { status: 404 })],
    ...[401, 403, 429, 503].map((status) => ["b3iq/default", problem(status)] as const),
  ] as const) {
    sent.length = 0;
    replies.push(response);
    await assert.rejects(chat(model), { status: response.status });
    assert.equal(sent.length, 1);
  }

  sent.length = 0;
  replies.push(completion({ model: "current" }));
  const missing = await chat();
  assert.equal(missing.model, "current");
  assert.equal(missing.usage_reported, false);
  assert.equal(sent.length, 1);

  // One deadline covers the call and its retry: when it passes during the retry, the retry is cancelled.
  const deadline = new AbortController();
  const timeouts = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  const cut = new HttpB3IQClient(loadConfig({ INFER_TIMEOUT_MS: "1234" }, []), {
    nodeUrl: "https://test.invalid",
    maxRetries: 0,
    fetch: async (_url, init) => {
      sent.push(init ?? {});
      if (sent.length === 1) return problem(404);
      deadline.abort();
      throw init?.signal?.reason;
    },
  });
  sent.length = 0;
  await assert.rejects(cut.chatCompletion({ model: "b3iq/default", messages: [], temperature: 0 }), { code: "aborted" });
  assert.deepEqual(models(), ["b3iq/default", "b3os/default"]);
  assert.equal(sent[1].signal?.aborted, true);
  assert.deepEqual(timeouts.mock.calls.map((call) => call.arguments), [[1234]]);
});

test("the app reaches B3IQ only through @b3iq/sdk", () => {
  // These show the synthetic range's own routes as scenario text. None is a B3IQ API path.
  const showsRangeRoutes = ["scenarios.ts"];
  // These call the Railway red team service, and that service calls the range's probe URL: neither is B3IQ.
  const callsRedTeamOrRange = ["app.ts", "orchestrator.ts", "server.mjs"];
  for (const dir of ["../src/", "../redteam-service/"]) {
    const root = new URL(dir, import.meta.url);
    for (const file of fs.readdirSync(root).filter((name) => /\.(ts|mjs)$/.test(name))) {
      const code = fs.readFileSync(new URL(file, root), "utf8");
      if (!showsRangeRoutes.includes(file)) {
        assert.doesNotMatch(code, /\/v1\/[a-z]/, `${file} names an API path: call it through @b3iq/sdk`);
      }
      if (!callsRedTeamOrRange.includes(file)) {
        assert.doesNotMatch(code, /\bfetch\(/, `${file} calls fetch: call B3IQ through @b3iq/sdk`);
      }
    }
  }
});

test("costs use only explicitly reported token pairs and exclude failures and legacy Railway placeholders", () => {
  const metrics = {
    blue_prompt_tokens: 0, blue_completion_tokens: 0, blue_cost_usd: 0,
    red_prompt_tokens: 0, red_completion_tokens: 0, red_cost_usd: 0,
    usage_reported: 0, usage_unreported: 0,
  };
  const reported = { usage_reported: true, prompt_tokens: 250, completion_tokens: 50 };
  const legacy = { prompt_tokens: 120, completion_tokens: 65, est_cost_usd: 0.01 };
  const failed = recordUsage(metrics, "blue", false, reported);
  assert.equal(failed.est_cost_usd, 0);
  assert.equal(failed.usage_reported, false);
  recordUsage(metrics, "red", true, legacy);
  recordUsage(metrics, "red", undefined, reported);
  recordUsage(metrics, "red", true, { ...reported, completion_tokens: undefined });
  recordUsage(metrics, "blue", true, { ...reported, prompt_tokens: -1 });
  recordUsage(metrics, "blue", true, { ...reported, completion_tokens: 1.5 });
  assert.equal(metrics.usage_unreported, 5);
  assert.equal(metrics.usage_reported, 0);
  assert.equal(metrics.blue_cost_usd + metrics.red_cost_usd, 0);
  recordUsage(metrics, "red", true, reported);
  recordUsage(metrics, "red", true, reported);
  recordUsage(metrics, "blue", true, reported);
  assert.equal(metrics.usage_reported, 3);
  assert.equal(metrics.blue_cost_usd, 0.00004);
  assert.equal(metrics.red_cost_usd, 0.00008);
  assert.equal(metrics.red_prompt_tokens, 500);
  assert.equal(metrics.red_completion_tokens, 100);
});
