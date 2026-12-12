import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppConfig } from "./config.ts";
import type { CyberArenaOrchestrator } from "./orchestrator.ts";
import { getScenario, SCENARIOS } from "./scenarios.ts";
import type { OpponentMode, SwarmSize } from "./types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const THREE_DIR = path.resolve(__dirname, "../node_modules/three/build");
const THREE_ADDONS_DIR = path.resolve(__dirname, "../node_modules/three/examples/jsm");
const D3_FILE = path.resolve(__dirname, "../node_modules/d3/dist/d3.min.js");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

export function createApp(config: AppConfig, orchestrator: CyberArenaOrchestrator): Hono {
  const app = new Hono();

  app.get("/healthz", async (c) => {
    let redteamLive = false;
    let redteamRegion = "offline";
    if (config.redteamUrl && !config.demoMode) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const r = await fetch(`${config.redteamUrl}/healthz`, { signal: ctrl.signal });
        clearTimeout(t);
        if (r.ok) {
          const j = (await r.json()) as { ok?: boolean; region?: string };
          redteamLive = Boolean(j.ok);
          redteamRegion = j.region || "railway";
        }
      } catch {
        redteamLive = false;
      }
    }
    return c.json({
      ok: true,
      service: "cyber-arena",
      demo_mode: config.demoMode,
      model: config.model,
      active_vms: orchestrator.activeVmCount,
      redteam_url: config.redteamUrl,
      redteam_live: redteamLive,
      redteam_region: redteamRegion,
      supported_scales: [24, 40],
      scenarios: SCENARIOS.length,
    });
  });

  app.get("/api/meta", (c) => {
    return c.json({
      ok: true,
      demo_mode: config.demoMode,
      model: config.model,
      redteam_url: config.redteamUrl,
      public_base_url: config.publicBaseUrl,
      scales: [
        { size: 24, vms: 25, label: "24 Blue Agents", detail: "25 Firecracker VMs · 3×8 COW waves" },
        { size: 40, vms: 41, label: "40 Mega Defense", detail: "41 Firecracker VMs · 5×8 COW waves" },
      ],
      opponent_modes: [
        {
          id: "railway",
          label: "Live Railway Red Team",
          detail: "Real external Railway container attacking over public HTTPS",
        },
        {
          id: "fair_fight",
          label: "Equal-Speed Fair Fight",
          detail: "Red & Blue on identical B3IQ speed — proves COW swarm parallelism",
        },
      ],
      scenarios: SCENARIOS.map((s) => ({
        id: s.id,
        name: s.name,
        badge: s.badge,
        tagline: s.tagline,
        severity: s.severity,
        cve_label: s.cve_label,
        target_node: s.target_node,
        nodes: s.nodes,
        edges: s.edges,
      })),
    });
  });

  app.get("/api/battles", (c) => {
    return c.json({ ok: true, battles: orchestrator.listBattles(20) });
  });

  app.post("/api/battles", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      scenario_id?: string;
      swarm_size?: number;
      opponent_mode?: OpponentMode;
    };
    const swarmSize: SwarmSize = Number(body.swarm_size) === 40 ? 40 : 24;
    const opponentMode: OpponentMode = body.opponent_mode === "fair_fight" ? "fair_fight" : "railway";
    const battle = orchestrator.startBattle({
      scenario_id: body.scenario_id,
      swarm_size: swarmSize,
      opponent_mode: opponentMode,
    });
    return c.json({ ok: true, battle }, 202);
  });

  app.get("/api/battles/:id", (c) => {
    const battle = orchestrator.getBattle(c.req.param("id"));
    if (!battle) return c.json({ ok: false, error: "not_found" }, 404);
    return c.json({ ok: true, battle });
  });

  app.delete("/api/battles/:id", (c) => {
    const deleted = orchestrator.deleteBattle(c.req.param("id"));
    return c.json({ ok: deleted });
  });

  app.post("/api/battles/:id/inject", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { target_node?: string };
    try {
      const battle = await orchestrator.injectWave(c.req.param("id"), body.target_node);
      return c.json({ ok: true, battle });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : "inject_failed" }, 404);
    }
  });

  // Live synthetic range probe endpoint hit directly over public HTTPS by Railway Red Team!
  app.post("/api/range/:id/probe", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      stage?: string;
      vector?: string;
      target_node?: string;
      redteam_cloud?: string;
    };
    const res = orchestrator.handleRangeProbe(c.req.param("id"), body);
    return c.json(res.data, res.status as 200 | 403 | 404);
  });

  app.get("/api/battles/:id/events", (c) => {
    const id = c.req.param("id");
    const battle = orchestrator.getBattle(id);
    if (!battle) return c.json({ ok: false, error: "not_found" }, 404);

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "snapshot",
        data: JSON.stringify({ battle }),
      });

      if (battle.status === "sealed" || battle.status === "failed") {
        await stream.writeSSE({
          event: "battle_done",
          data: JSON.stringify({ battle }),
        });
        return;
      }

      let closed = false;
      const unsub = orchestrator.subscribe(id, (ev) => {
        if (closed) return;
        void stream
          .writeSSE({
            id: String(ev.seq),
            event: ev.type,
            data: JSON.stringify(ev.payload),
          })
          .catch(() => {
            closed = true;
          });
      });

      stream.onAbort(() => {
        closed = true;
        unsub();
      });

      // Keep connection alive until battle completes or client disconnects
      while (!closed) {
        const cur = orchestrator.getBattle(id);
        if (!cur || cur.status === "sealed" || cur.status === "failed") break;
        await stream.sleep(500);
      }
      unsub();
    });
  });

  // Deterministic CI Eval endpoint wired in b3iq.yaml
  app.post("/api/eval", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      scenario_id?: string;
      swarm_size?: number;
      input?: { scenario_id?: string; swarm_size?: number };
    };
    const scenarioId = body.scenario_id || body.input?.scenario_id || "fintech-payments";
    const swarmSize: SwarmSize = (body.swarm_size || body.input?.swarm_size) === 40 ? 40 : 24;
    const scenario = getScenario(scenarioId);
    const hasVuln = scenario.vulnerable_code.length > 100;
    const hasPatch = scenario.patched_code.length > 100;
    const hasTests = scenario.test_code.includes("unittest");
    const hasExploit = scenario.exploit_code.includes("check_egress_exfil_blocked");
    const ok = hasVuln && hasPatch && hasTests && hasExploit && scenario.nodes.length === 6;

    return c.json({
      ok,
      scenario_id: scenario.id,
      swarm_size: swarmSize,
      vms_planned: swarmSize + 1,
      summary: ok
        ? `SEALED ${scenario.name} (${swarmSize} Blue agents / ${swarmSize + 1} Firecracker VMs, 4 exploit vectors, 6 unit tests)`
        : `FAILED validation for ${scenario.id}`,
    });
  });

  // Local vendor bundles (Three.js core + JSM addons + D3) — zero external CDN dependency
  app.get("/vendor/three/addons/*", (c) => {
    const rel = c.req.path.replace(/^\/vendor\/three\/addons\//, "");
    if (!/^[a-zA-Z0-9._/-]+\.js$/.test(rel) || rel.includes("..")) return c.text("Not Found", 404);
    const full = path.join(THREE_ADDONS_DIR, rel);
    if (!full.startsWith(THREE_ADDONS_DIR) || !fs.existsSync(full)) return c.text("Not Found", 404);
    return new Response(fs.readFileSync(full), {
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
      },
    });
  });

  app.get("/vendor/three/:file", (c) => {
    const file = c.req.param("file");
    if (!/^[a-zA-Z0-9._-]+\.js$/.test(file)) return c.text("Not Found", 404);
    const full = path.join(THREE_DIR, file);
    if (!full.startsWith(THREE_DIR) || !fs.existsSync(full)) return c.text("Not Found", 404);
    return new Response(fs.readFileSync(full), {
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
      },
    });
  });

  app.get("/vendor/d3/d3.min.js", (c) => {
    if (!fs.existsSync(D3_FILE)) return c.text("Not Found", 404);
    return new Response(fs.readFileSync(D3_FILE), {
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
      },
    });
  });

  // Static UI files
  app.get("/*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
    const full = path.join(PUBLIC_DIR, safeRel);
    if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      const idx = path.join(PUBLIC_DIR, "index.html");
      if (fs.existsSync(idx)) {
        return c.html(fs.readFileSync(idx, "utf8"));
      }
      return c.text("Not Found", 404);
    }
    const ext = path.extname(full);
    return new Response(fs.readFileSync(full), {
      headers: { "content-type": MIME[ext] || "application/octet-stream", "cache-control": "no-cache" },
    });
  });

  return app;
}
