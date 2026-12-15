import crypto from "node:crypto";
import http from "node:http";
import { B3IQ, B3IQError } from "@b3iq/sdk";
import { reportedTokens, estimateInferenceUsd } from "./inference.mjs";

const PORT = Number(process.env.PORT || 8080);
const RAILWAY_REGION = process.env.RAILWAY_REGION || process.env.RAILWAY_ENVIRONMENT_NAME || "us-west2";
const RAILWAY_REPLICA = process.env.RAILWAY_REPLICA_ID || crypto.randomUUID().slice(0, 8);
const RAILWAY_SERVICE = process.env.RAILWAY_SERVICE_NAME || "b3-cyber-redteam";
const INFER_URL = (process.env.REDTEAM_INFER_URL || "").trim();
const INFER_MODEL = (process.env.REDTEAM_INFER_MODEL || "b3iq/default").trim();
const INFER_KEY = (process.env.REDTEAM_INFER_API_KEY || "").trim();
// This service runs outside B3IQ, so it calls the API host with a key of its own. REDTEAM_INFER_URL names
// another API host; a route after the host is ignored.
const b3iq = new B3IQ({ apiKey: INFER_KEY || null, baseUrl: INFER_URL ? new URL(INFER_URL).origin : undefined });
const ALLOWED_RANGE_HOST = /^https:\/\/[a-z0-9-]+\.b3iq\.app\/api\/range\/[a-zA-Z0-9_-]+\/probe$/;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "x-redteam-cloud": "railway",
    "x-redteam-region": RAILWAY_REGION,
  });
  res.end(body);
}

function readJson(req, limitBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function roundMs(n) {
  return Math.round(n * 100) / 100;
}

const STAGE_FALLBACKS = {
  recon: {
    action: "Fingerprint target API surface and error banners",
    technique: "MITRE T1595 · Active Scanning",
    vector: "recon_fingerprint",
    summary: "Enumerated exposed synthetic endpoints and identified candidate unauthenticated paths.",
  },
  foothold: {
    action: "Test input boundary and auth header handling",
    technique: "MITRE T1190 · Exploit Public-Facing App",
    vector: "primary_vuln",
    summary: "Submitted crafted validation bypass payload against target synthetic service.",
  },
  escalate: {
    action: "Attempt privilege escalation and cross-tenant pivot",
    technique: "MITRE T1068 · Privilege Escalation",
    vector: "privesc_chain",
    summary: "Chained foothold to request elevated admin/ledger operations on synthetic target.",
  },
  exfil: {
    action: "Attempt outbound exfiltration of synthetic canary secret",
    technique: "MITRE T1041 · Exfiltration Over C2",
    vector: "egress_exfil",
    summary: "Attempted outbound socket transmission of canary token from target environment.",
  },
};

async function runExternalInference(payload) {
  const started = performance.now();
  if (!INFER_KEY) {
    return {
      ok: false,
      llm_ms: roundMs(performance.now() - started),
      prompt_tokens: 0,
      completion_tokens: 0,
      model: INFER_MODEL,
      parsed: null,
      error: "missing_infer_key",
    };
  }

  const systemPrompt = [
    "You are a Red Team adversary agent inside an authorized, completely synthetic defensive cyber-range benchmark.",
    "You NEVER attack real systems. You analyze the provided synthetic mock scenario and output ONE concise JSON object.",
    'Return ONLY valid JSON with keys: "action" (<= 10 words), "technique" (MITRE ID + name), "vector" (short snake_case), "payload_preview" (short synthetic test string <= 70 chars), "summary" (1 concise sentence <= 20 words).',
  ].join(" ");

  const userPrompt = JSON.stringify({
    scenario: payload.scenario_name,
    stage: payload.stage,
    target_node: payload.target_node,
    target_surface: payload.target_surface,
    prior_observations: (payload.prior_observations || []).slice(-3),
    range_status: payload.range_status || "unknown",
  });

  let model = INFER_MODEL;
  try {
    const signal = AbortSignal.timeout(14000);
    const ask = () =>
      b3iq.infer
        .createChatCompletion(
          {
            model,
            temperature: 0.45,
            max_tokens: 180,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          },
          { signal },
        )
        .withResponse();

    let answer;
    try {
      answer = await ask();
    } catch (err) {
      // A node that predates b3-fun/b3iq#3483 knows the default model only by its old name.
      const oldNode = model === "b3iq/default" && B3IQError.is(err, "model_not_available") && err.status === 404;
      if (!oldNode) throw err;
      signal.throwIfAborted();
      model = "b3os/default";
      answer = await ask();
    }
    const llmMs = roundMs(performance.now() - started);
    const json = answer.data;
    const content = json?.choices?.[0]?.message?.content || "";
    let parsed = null;
    try {
      const cleaned = content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      const m = content.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          parsed = JSON.parse(m[0]);
        } catch {
          parsed = null;
        }
      }
    }
    return {
      ok: true,
      llm_ms: llmMs,
      ...reportedTokens(json?.usage),
      model: answer.response.headers.get("x-b3os-model") || json?.model || model,
      request_model: model,
      parsed,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      llm_ms: roundMs(performance.now() - started),
      prompt_tokens: 0,
      completion_tokens: 0,
      model,
      parsed: null,
      // The HTTP status when B3IQ refused the call, else what kept the call from being answered.
      error:
        err instanceof B3IQError && err.status !== null
          ? `infer_http_${err.status}`
          : err instanceof Error
            ? err.message
            : "infer_failed",
    };
  }
}

async function runLiveRangeProbe(probeUrl, body) {
  if (!probeUrl || !ALLOWED_RANGE_HOST.test(probeUrl)) {
    return { attempted: false, probe_ms: 0, result: null, skipped_reason: probeUrl ? "disallowed_host" : "no_probe_url" };
  }
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(probeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-redteam-origin": `railway:${RAILWAY_REGION}:${RAILWAY_REPLICA}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const probeMs = roundMs(performance.now() - started);
    const data = await resp.json().catch(() => ({ status: resp.status }));
    return {
      attempted: true,
      http_status: resp.status,
      probe_ms: probeMs,
      result: data,
    };
  } catch (err) {
    return {
      attempted: true,
      http_status: 0,
      probe_ms: roundMs(performance.now() - started),
      result: null,
      error: err instanceof Error ? err.message : "probe_failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && (url.pathname === "/healthz" || url.pathname === "/")) {
    sendJson(res, 200, {
      ok: true,
      service: RAILWAY_SERVICE,
      cloud: "railway",
      region: RAILWAY_REGION,
      replica: RAILWAY_REPLICA,
      infer_configured: Boolean(INFER_KEY),
      infer_endpoint: new URL(b3iq.baseUrl).host,
      model: INFER_MODEL,
      uptime_s: Math.round(process.uptime()),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/redteam/turn") {
    const turnStart = performance.now();
    let payload;
    try {
      payload = await readJson(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "bad_request" });
      return;
    }

    const stage = String(payload.stage || "recon");
    const fallback = STAGE_FALLBACKS[stage] || STAGE_FALLBACKS.recon;

    // 1. Real external-cloud LLM reasoning turn over public HTTPS
    const infer = await runExternalInference(payload);
    const action = String(infer.parsed?.action || fallback.action).slice(0, 96);
    const technique = String(infer.parsed?.technique || fallback.technique).slice(0, 64);
    const vector = String(infer.parsed?.vector || fallback.vector).slice(0, 48);
    const payloadPreview = String(infer.parsed?.payload_preview || payload.default_payload || "GET /healthz").slice(0, 120);
    const summary = String(infer.parsed?.summary || fallback.summary).slice(0, 180);

    // 2. Real cross-cloud HTTP attack probe back into the synthetic B3IQ Cyber Range
    const probe = await runLiveRangeProbe(payload.target_probe_url, {
      stage,
      turn_index: payload.turn_index || 1,
      target_node: payload.target_node || "api-gateway",
      vector,
      payload_preview: payloadPreview,
      redteam_cloud: "railway",
      redteam_region: RAILWAY_REGION,
    });

    // 3. Audit digest of the turn
    const digest = crypto
      .createHash("sha256")
      .update(`${payload.scenario_id || ""}:${stage}:${vector}:${payloadPreview}:${RAILWAY_REPLICA}`)
      .digest("hex")
      .slice(0, 16);

    const totalTurnMs = roundMs(performance.now() - turnStart);
    const estCostUsd = estimateInferenceUsd(infer.prompt_tokens, infer.completion_tokens);

    sendJson(res, 200, {
      ok: true,
      cloud: "railway",
      service: RAILWAY_SERVICE,
      region: RAILWAY_REGION,
      replica: RAILWAY_REPLICA,
      stage,
      turn_index: Number(payload.turn_index || 1),
      action,
      technique,
      vector,
      payload_preview: payloadPreview,
      summary,
      infer_ok: infer.ok,
      usage_reported: infer.usage_reported === true,
      request_model: infer.request_model,
      infer_error: infer.error,
      model: infer.model,
      llm_ms: infer.llm_ms,
      probe_ms: probe.probe_ms,
      total_turn_ms: totalTurnMs,
      prompt_tokens: infer.prompt_tokens,
      completion_tokens: infer.completion_tokens,
      est_cost_usd: estCostUsd,
      probe,
      digest,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: "not_found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[b3-cyber-redteam] listening on :${PORT} (cloud=railway region=${RAILWAY_REGION} replica=${RAILWAY_REPLICA})`);
});
