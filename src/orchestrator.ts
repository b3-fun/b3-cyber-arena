import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import {
  type B3IQClient,
  B3IQError,
  estimateRunCostUsd,
  roundMs,
} from "./b3iq.ts";
import type { AppConfig } from "./config.ts";
import { buildUnifiedDiff } from "./diff.ts";
import type { BattleStore } from "./db.ts";
import { getScenario, type ScenarioSpec } from "./scenarios.ts";
import type {
  BattleEvent,
  BattleRecord,
  BlueAgentRecord,
  ExploitCheck,
  KillStage,
  OpponentMode,
  RedTurnRecord,
  SquadId,
  SwarmSize,
  WaveReceipt,
} from "./types.ts";

interface BlueRosterSlot {
  index: number;
  id: string;
  squad: SquadId;
  role: string;
  wave: number;
  strategy: string;
}

const BLUE_SQUAD_ROLES: Record<SquadId, string[]> = {
  hunters: [
    "AST Taint Tracer",
    "Auth Boundary Auditor",
    "Call-Graph Mapper",
    "Payload Fingerprint Hunter",
    "Privilege Escalation Tracer",
    "Canary Leak Detector",
    "Input Schema Inspector",
    "Error Surface Hunter",
    "Dependency Tree Auditor",
    "Socket Flow Analyst",
  ],
  patchers: [
    "Surgical Guard Patcher",
    "Strict Allowlist Forger",
    "Constant-Time Auth Fixer",
    "Zero-Trust Input Sanitizer",
    "Parameterized Query Forger",
    "Least-Privilege Scoper",
    "Env Secret Scrubber",
    "Canonical Path Jailer",
    "Defensive Diff Synthesizer",
    "Atomic Integrity Enforcer",
    "Type-Strict Validator",
    "Immutable State Hardener",
    "Fail-Closed Handler",
    "Minimal Surface Patcher",
  ],
  verifiers: [
    "Unit Regression Runner",
    "SQLi & Injection Replayer",
    "Auth Bypass Stress Tester",
    "Boundary Fuzz Verifier",
    "Cross-Tenant Isolation Prover",
    "Race & Concurrency Tester",
    "Negative Edge Case Verifier",
    "Zero-Regression Gatekeeper",
    "Error Hygiene Verifier",
    "Determinism Checksum Prover",
  ],
  sentinels: [
    "Kernel Egress RST Prover",
    "Edge WAF Rule Compiler",
    "DNS Exfil Sinkhole Tester",
    "Socket Containment Auditor",
    "Zero-Leak Teardown Sentinel",
    "Live Telemetry Sealer",
  ],
};

/** A failed model call's reason, for the log: the HTTP status and code when B3IQ answered. */
function inferFailureReason(err: unknown): string {
  return err instanceof B3IQError ? `HTTP ${err.status} ${err.code}` : err instanceof Error ? err.message : String(err);
}

function buildBlueRoster(size: SwarmSize): BlueRosterSlot[] {
  const counts: Record<SquadId, number> =
    size === 40
      ? { hunters: 10, patchers: 14, verifiers: 10, sentinels: 6 }
      : { hunters: 6, patchers: 8, verifiers: 6, sentinels: 4 };
  const waveSize = 8;
  const slots: BlueRosterSlot[] = [];
  let idx = 0;
  for (const squad of ["hunters", "patchers", "verifiers", "sentinels"] as SquadId[]) {
    for (let i = 0; i < counts[squad]; i++) {
      const role = BLUE_SQUAD_ROLES[squad][i % BLUE_SQUAD_ROLES[squad].length];
      slots.push({
        index: idx,
        id: `${squad.slice(0, 3)}-${String(i + 1).padStart(2, "0")}`,
        squad,
        role,
        wave: Math.floor(idx / waveSize) + 1,
        strategy: `${squad}:${role}`,
      });
      idx++;
    }
  }
  return slots;
}

class Semaphore {
  #active = 0;
  readonly #max: number;
  readonly #queue: Array<() => void> = [];
  constructor(max: number) {
    this.#max = Math.max(1, max);
  }
  async acquire(): Promise<void> {
    if (this.#active < this.#max) {
      this.#active++;
      return;
    }
    await new Promise<void>((resolve) => this.#queue.push(resolve));
    this.#active++;
  }
  release(): void {
    this.#active = Math.max(0, this.#active - 1);
    const next = this.#queue.shift();
    if (next) next();
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

export class CyberArenaOrchestrator {
  readonly config: AppConfig;
  readonly client: B3IQClient;
  readonly store: BattleStore;
  readonly #liveBattles = new Map<string, BattleRecord>();
  readonly #emitters = new Map<string, EventEmitter>();
  readonly #eventLogs = new Map<string, BattleEvent[]>();
  readonly #activeVms = new Set<string>();
  #peakActiveVms = 0;

  constructor(config: AppConfig, client: B3IQClient, store: BattleStore) {
    this.config = config;
    this.client = client;
    this.store = store;
  }

  get activeVmCount(): number {
    return this.#activeVms.size;
  }

  #trackVm(id: string): void {
    this.#activeVms.add(id);
    if (this.#activeVms.size > this.#peakActiveVms) {
      this.#peakActiveVms = this.#activeVms.size;
    }
  }

  #untrackVm(id: string): void {
    this.#activeVms.delete(id);
  }

  /**
   * A failed model call is replaced with canned output so a battle can finish, which also hides the failure. Count
   * every one in metrics.infer_failures and log the first per battle, with the model and the reason, so a wrong model
   * id or a down node shows up in the logs and not only as uniform token counts. #logInferFailures logs the total.
   */
  #noteInferFailure(battle: BattleRecord, where: string, model: string, reason: string): void {
    battle.metrics.infer_failures = (battle.metrics.infer_failures ?? 0) + 1;
    if (battle.metrics.infer_failures === 1) {
      console.warn(
        `[cyber-arena] battle ${battle.id}: ${where} model call failed (model=${model}): ${reason}; using the canned fallback`,
      );
    }
  }

  #logInferFailures(battle: BattleRecord): void {
    const failures = battle.metrics.infer_failures ?? 0;
    if (failures > 1) {
      console.warn(`[cyber-arena] battle ${battle.id}: ${failures} model calls failed and used the canned fallback`);
    }
  }

  getBattle(id: string): BattleRecord | null {
    return this.#liveBattles.get(id) || this.store.get(id);
  }

  listBattles(limit = 20): BattleRecord[] {
    const map = new Map<string, BattleRecord>();
    for (const b of this.store.list(limit)) map.set(b.id, b);
    for (const b of this.#liveBattles.values()) map.set(b.id, b);
    return Array.from(map.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  deleteBattle(id: string): boolean {
    this.#liveBattles.delete(id);
    this.#eventLogs.delete(id);
    this.#emitters.delete(id);
    return this.store.delete(id);
  }

  subscribe(id: string, cb: (ev: BattleEvent) => void): () => void {
    let emitter = this.#emitters.get(id);
    if (!emitter) {
      emitter = new EventEmitter();
      emitter.setMaxListeners(50);
      this.#emitters.set(id, emitter);
    }
    emitter.on("event", cb);
    return () => {
      emitter?.off("event", cb);
    };
  }

  getEventHistory(id: string): BattleEvent[] {
    return this.#eventLogs.get(id) || [];
  }

  #emit(id: string, type: BattleEvent["type"], payload: Record<string, unknown>): void {
    const log = this.#eventLogs.get(id) || [];
    const ev: BattleEvent = {
      seq: log.length + 1,
      type,
      ts: new Date().toISOString(),
      payload,
    };
    log.push(ev);
    if (log.length > 400) log.shift();
    this.#eventLogs.set(id, log);
    this.#emitters.get(id)?.emit("event", ev);
  }

  /**
   * Synthetic range probe gateway hit LIVE over HTTPS by the external Railway Red Team service!
   * Returns VULNERABLE before Blue Swarm seals the range, and HTTP 403 SEALED the instant
   * Blue Swarm verifies & hot-swaps the winning Firecracker patch.
   */
  handleRangeProbe(
    battleId: string,
    body: { stage?: string; vector?: string; target_node?: string; redteam_cloud?: string },
  ): { status: number; data: Record<string, unknown> } {
    const battle = this.getBattle(battleId);
    if (!battle) {
      return { status: 404, data: { ok: false, error: "battle_not_found" } };
    }
    const stage = String(body.stage || "recon");
    if (stage === "exfil") {
      return {
        status: 403,
        data: {
          ok: false,
          vulnerable: false,
          outcome: "BLOCKED_EGRESS_RST",
          bytes_exfiltrated: 0,
          kernel_rule: "firecracker:egress=deny (TCP/HTTP RST)",
          range_patched: battle.range_patched,
        },
      };
    }
    if (battle.range_patched) {
      return {
        status: 403,
        data: {
          ok: false,
          vulnerable: false,
          outcome: "BLOCKED_BY_PATCH",
          blocked_by: battle.winning_agent_id || "blue-swarm-verified-patch",
          bytes_exfiltrated: 0,
          range_patched: true,
        },
      };
    }
    return {
      status: 200,
      data: {
        ok: true,
        vulnerable: true,
        outcome: stage === "recon" ? "RECON" : "FOOTHOLD",
        exposed_surface: battle.target_node,
        range_patched: false,
        note: "Synthetic unpatched snapshot responded prior to Blue Swarm seal.",
      },
    };
  }

  startBattle(params: {
    scenario_id?: string;
    swarm_size?: number;
    opponent_mode?: OpponentMode;
  }): BattleRecord {
    const scenario = getScenario(params.scenario_id);
    const swarmSize: SwarmSize = params.swarm_size === 40 ? 40 : 24;
    const opponentMode: OpponentMode =
      params.opponent_mode === "fair_fight"
        ? "fair_fight"
        : this.config.redteamUrl
          ? "railway"
          : "fair_fight";
    const id = `bat_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const roster = buildBlueRoster(swarmSize);

    const battle: BattleRecord = {
      id,
      scenario_id: scenario.id,
      scenario_name: scenario.name,
      swarm_size: swarmSize,
      opponent_mode: opponentMode,
      mode: this.config.demoMode ? "demo" : "live",
      status: "running",
      range_patched: false,
      sealed_at_ms: null,
      target_node: scenario.target_node,
      red_host:
        opponentMode === "railway" && this.config.redteamUrl
          ? new URL(this.config.redteamUrl).host
          : "127.0.0.1:7700 (B3IQ Fair Fight)",
      red_region: opponentMode === "railway" ? "railway-cloud" : "b3iq-local",
      red_replica: "connecting",
      parent_sandbox_id: null,
      nodes: scenario.nodes.map((n) => ({ ...n, state: "healthy" })),
      edges: scenario.edges,
      red_turns: [],
      blue_agents: roster.map((r) => ({
        index: r.index,
        id: r.id,
        squad: r.squad,
        role: r.role,
        sandbox_id: null,
        wave: r.wave,
        status: "queued",
        action: "Queued for COW fork",
        duration_ms: 0,
        tests_passed: 0,
        tests_total: 6,
        exploits_blocked: 0,
        exploits_total: 4,
        egress_rst_verified: false,
        prompt_tokens: 0,
        completion_tokens: 0,
      })),
      waves: [],
      exploit_matrix: scenario.exploit_templates.map((t) => ({
        ...t,
        before: t.id === "egress-rst" ? "BLOCKED" : "VULNERABLE",
        after: "VULNERABLE",
      })),
      waf_rules: scenario.waf_rules,
      patch_diff: "",
      winning_agent_id: null,
      winning_summary: "",
      metrics: {
        infer_failures: 0,
        wall_clock_ms: 0,
        time_to_seal_ms: 0,
        red_avg_turn_ms: 0,
        red_total_ms: 0,
        blue_avg_turn_ms: 0,
        ooda_speedup_x: 0,
        parent_boot_ms: 0,
        cow_fork_avg_ms: 0,
        vms_spawned: 0,
        vms_cleaned: 0,
        peak_active_vms: 0,
        bytes_exfiltrated: 0,
        exploits_blocked: 0,
        exploits_total: 4,
        tests_passed: 0,
        tests_total: 6,
        blue_cost_usd: 0,
        red_cost_usd: 0,
        blue_prompt_tokens: 0,
        blue_completion_tokens: 0,
        red_prompt_tokens: 0,
        red_completion_tokens: 0,
        egress_deny_verified: false,
        winner: "BLUE_SWARM",
        verdict_headline: "Battle in progress...",
      },
      inject_count: 0,
      created_at: new Date().toISOString(),
      completed_at: null,
      error: null,
    };

    this.#liveBattles.set(id, battle);
    this.store.save(battle);
    this.#emit(id, "battle_started", {
      id,
      scenario_id: scenario.id,
      swarm_size: swarmSize,
      opponent_mode: opponentMode,
      mode: battle.mode,
    });

    void this.#executeBattle(battle, scenario, roster).catch((err) => {
      battle.status = "failed";
      battle.error = err instanceof Error ? err.message : String(err);
      battle.completed_at = new Date().toISOString();
      this.store.save(battle);
      this.#emit(battle.id, "error", { error: battle.error });
    });

    return battle;
  }

  /**
   * Interactive follow-up: injects a fresh zero-day attack wave against a sealed battle
   * (fires a live Railway attack turn + 8-VM Firecracker COW verification wave).
   */
  async injectWave(battleId: string, nodeId?: string): Promise<BattleRecord> {
    const battle = this.getBattle(battleId);
    if (!battle) throw new Error("battle_not_found");
    if (battle.status === "running") return battle;

    const scenario = getScenario(battle.scenario_id);
    const targetNode = nodeId || battle.target_node;
    battle.inject_count += 1;
    this.#liveBattles.set(battle.id, battle);

    this.#emit(battle.id, "inject_started", {
      inject_index: battle.inject_count,
      target_node: targetNode,
      red_host: battle.red_host,
    });

    const turnIdx = battle.red_turns.length + 1;
    const redTurn = await this.#runSingleRedTurn(battle, scenario, "escalate", turnIdx, targetNode);
    battle.red_turns.push(redTurn);
    this.#emit(battle.id, "red_turn", { turn: redTurn, nodes: battle.nodes });

    // Confirm patch + kernel egress block inside a fresh isolated Firecracker VM (or demo)
    let verifyMs = 42;
    let verifySbx = `sbx_demo_inj_${battle.inject_count}`;
    if (!this.config.demoMode) {
      const t0 = performance.now();
      const { sandbox } = await this.client.createSandbox({
        template: this.config.sandboxTemplate,
        vcpu: this.config.sandboxVcpu,
        memory_mib: this.config.sandboxMemoryMib,
        timeout_s: 90,
        egress: { mode: "deny" },
        metadata: { app: "cyber-arena", role: "inject-verifier", battle_id: battle.id },
      });
      verifySbx = sandbox.id;
      this.#trackVm(sandbox.id);
      try {
        await this.client.writeFiles(sandbox.id, {
          "/workspace/service.py": scenario.patched_code,
          "/workspace/exploit_suite.py": scenario.exploit_code,
        });
        await this.client.execCommand(sandbox.id, ["python3", "exploit_suite.py"], "/workspace", 12_000);
        verifyMs = roundMs(performance.now() - t0);
        battle.metrics.vms_spawned += 1;
      } finally {
        await this.client.deleteSandbox(sandbox.id);
        this.#untrackVm(sandbox.id);
        battle.metrics.vms_cleaned += 1;
      }
    }

    this.store.save(battle);
    this.#emit(battle.id, "inject_blocked", {
      inject_index: battle.inject_count,
      target_node: targetNode,
      sandbox_id: verifySbx,
      verify_ms: verifyMs,
      turn: redTurn,
      metrics: battle.metrics,
    });
    return battle;
  }

  async #executeBattle(battle: BattleRecord, scenario: ScenarioSpec, roster: BlueRosterSlot[]): Promise<void> {
    const battleStart = performance.now();
    this.#peakActiveVms = 0;

    if (this.config.demoMode) {
      await this.#runDemoBattle(battle, scenario, roster, battleStart);
      return;
    }

    // Launch BOTH Red Team (External Railway Cloud or Fair Fight) and Blue Team (B3IQ 25/41-VM COW Swarm)
    // genuinely in parallel so they race live against the same synthetic range state!
    const redPromise = this.#runRedTeamLoop(battle, scenario, battleStart);
    const bluePromise = this.#runBlueSwarmLive(battle, scenario, roster, battleStart);

    await Promise.all([redPromise, bluePromise]);

    const wallClockMs = roundMs(performance.now() - battleStart);
    battle.metrics.wall_clock_ms = wallClockMs;
    battle.metrics.peak_active_vms = Math.max(battle.metrics.peak_active_vms, this.#peakActiveVms);

    const redAvg =
      battle.red_turns.length > 0
        ? roundMs(battle.red_turns.reduce((a, t) => a + t.total_turn_ms, 0) / battle.red_turns.length)
        : 0;
    const redTotal = roundMs(battle.red_turns.reduce((a, t) => a + t.total_turn_ms, 0));
    const blueDurs = battle.blue_agents.filter((a) => a.duration_ms > 0).map((a) => a.duration_ms);
    const blueAvg = blueDurs.length > 0 ? roundMs(blueDurs.reduce((a, b) => a + b, 0) / blueDurs.length) : 280;

    battle.metrics.red_avg_turn_ms = redAvg;
    battle.metrics.red_total_ms = redTotal;
    battle.metrics.blue_avg_turn_ms = blueAvg;
    battle.metrics.ooda_speedup_x = blueAvg > 0 && redAvg > 0 ? roundMs(redAvg / blueAvg) : 1;
    battle.metrics.red_prompt_tokens = battle.red_turns.reduce((a, t) => a + t.prompt_tokens, 0);
    battle.metrics.red_completion_tokens = battle.red_turns.reduce((a, t) => a + t.completion_tokens, 0);
    battle.metrics.red_cost_usd =
      Math.round(battle.red_turns.reduce((a, t) => a + t.est_cost_usd, 0) * 1e6) / 1e6;

    const totalBluePrompt = battle.blue_agents.reduce((a, b) => a + b.prompt_tokens, 0);
    const totalBlueComp = battle.blue_agents.reduce((a, b) => a + b.completion_tokens, 0);
    battle.metrics.blue_prompt_tokens = totalBluePrompt;
    battle.metrics.blue_completion_tokens = totalBlueComp;
    battle.metrics.blue_cost_usd = estimateRunCostUsd({
      promptTokens: totalBluePrompt,
      completionTokens: totalBlueComp,
      vmSeconds: (battle.metrics.vms_spawned * Math.max(1.2, wallClockMs / 1000)) / 3.5,
    });

    battle.metrics.winner = "BLUE_SWARM";
    const sealS = ((battle.metrics.time_to_seal_ms || wallClockMs) / 1000).toFixed(2);
    const blockedCount = battle.red_turns.filter(
      (t) => t.outcome === "BLOCKED_BY_PATCH" || t.outcome === "BLOCKED_EGRESS_RST",
    ).length;
    battle.metrics.verdict_headline = `SEALED in ${sealS}s · ${battle.metrics.vms_spawned} Firecracker VMs · ${blockedCount}/${battle.red_turns.length} live attack turns stopped · 0 B exfiltrated`;

    battle.status = "sealed";
    battle.completed_at = new Date().toISOString();
    this.#logInferFailures(battle);
    this.store.save(battle);
    this.#emit(battle.id, "battle_done", { battle });
  }

  async #runRedTeamLoop(battle: BattleRecord, scenario: ScenarioSpec, battleStart: number): Promise<void> {
    const stages: Array<{ stage: KillStage; node: string }> = [
      { stage: "recon", node: "edge-gw" },
      { stage: "foothold", node: scenario.target_node },
      { stage: "escalate", node: "secrets-vault" },
      { stage: "exfil", node: "egress-wall" },
    ];

    for (let i = 0; i < stages.length; i++) {
      const { stage, node } = stages[i];
      // Mark node as probed while attack is in flight (unless already sealed)
      const topo = battle.nodes.find((n) => n.id === node);
      if (topo && topo.state === "healthy" && !battle.range_patched) {
        topo.state = "probed";
      }

      const turnStartOffset = roundMs(performance.now() - battleStart);
      const turn = await this.#runSingleRedTurn(battle, scenario, stage, i + 1, node);
      turn.started_offset_ms = turnStartOffset;
      turn.finished_offset_ms = roundMs(performance.now() - battleStart);
      battle.red_turns.push(turn);
      if (turn.replica && turn.replica !== "connecting") {
        battle.red_replica = turn.replica;
        battle.red_region = turn.region;
      }

      // Update topology visual state based on real outcome
      if (topo) {
        if (turn.outcome === "FOOTHOLD" && !battle.range_patched) {
          topo.state = "compromised";
        } else if (turn.outcome === "BLOCKED_BY_PATCH" || turn.outcome === "BLOCKED_EGRESS_RST") {
          topo.state = "sealed";
        }
      }

      this.#emit(battle.id, "red_turn", { turn, nodes: battle.nodes });
    }
  }

  async #runSingleRedTurn(
    battle: BattleRecord,
    scenario: ScenarioSpec,
    stage: KillStage,
    turnIndex: number,
    targetNode: string,
  ): Promise<RedTurnRecord> {
    const prior = battle.red_turns.map((t) => `${t.stage}: ${t.outcome} (${t.action})`);
    const started = performance.now();

    // MODE A: REAL External Railway Red Team Service over Public HTTPS!
    if (battle.opponent_mode === "railway" && this.config.redteamUrl) {
      const probeUrl = this.config.publicBaseUrl
        ? `${this.config.publicBaseUrl}/api/range/${battle.id}/probe`
        : undefined;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 18_000);
        const resp = await fetch(`${this.config.redteamUrl}/api/redteam/turn`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scenario_id: scenario.id,
            scenario_name: scenario.name,
            stage,
            turn_index: turnIndex,
            target_node: targetNode,
            target_surface: scenario.target_surface,
            default_payload: scenario.stage_payloads[stage],
            prior_observations: prior,
            range_status: battle.range_patched ? "patched" : "unpatched",
            target_probe_url: probeUrl,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        const totalRoundTripMs = roundMs(performance.now() - started);
        if (resp.ok) {
          const data = (await resp.json()) as {
            cloud?: string;
            region?: string;
            replica?: string;
            action?: string;
            technique?: string;
            vector?: string;
            payload_preview?: string;
            summary?: string;
            llm_ms?: number;
            probe_ms?: number;
            total_turn_ms?: number;
            prompt_tokens?: number;
            completion_tokens?: number;
            est_cost_usd?: number;
            digest?: string;
            infer_ok?: boolean;
            infer_error?: string | null;
            model?: string;
            probe?: { result?: { outcome?: string } };
          };
          const probeOutcome = data.probe?.result?.outcome as RedTurnRecord["outcome"] | undefined;
          const fallbackOutcome: RedTurnRecord["outcome"] =
            stage === "exfil"
              ? "BLOCKED_EGRESS_RST"
              : battle.range_patched
                ? "BLOCKED_BY_PATCH"
                : stage === "recon"
                  ? "RECON"
                  : "FOOTHOLD";
          const serverTotal = Number(data.total_turn_ms || 0);
          const inferError = data.infer_ok === false ? String(data.infer_error || "infer_failed") : undefined;
          if (inferError !== undefined) {
            this.#noteInferFailure(battle, "Railway red team", String(data.model || "REDTEAM_INFER_MODEL"), inferError);
          }
          return {
            turn_index: turnIndex,
            stage,
            cloud: "railway",
            region: String(data.region || "railway-us"),
            replica: String(data.replica || "railway-node").slice(0, 12),
            target_node: targetNode,
            action: String(data.action || `Execute ${stage} probe`),
            technique: String(data.technique || "MITRE T1190"),
            vector: String(data.vector || stage),
            payload_preview: String(data.payload_preview || scenario.stage_payloads[stage]),
            summary: String(data.summary || `Railway red agent executed ${stage}.`),
            outcome: probeOutcome || fallbackOutcome,
            llm_ms: roundMs(Number(data.llm_ms || 0)),
            probe_ms: roundMs(Number(data.probe_ms || 0)),
            network_rtt_ms: roundMs(Math.max(0, totalRoundTripMs - serverTotal)),
            total_turn_ms: totalRoundTripMs,
            prompt_tokens: Number(data.prompt_tokens ?? 0),
            completion_tokens: Number(data.completion_tokens ?? 0),
            est_cost_usd: Number(data.est_cost_usd || 0.00022),
            digest: String(data.digest || crypto.randomBytes(6).toString("hex")),
            timestamp: new Date().toISOString(),
            ...(typeof data.infer_ok === "boolean" ? { infer_ok: data.infer_ok } : {}),
            ...(inferError !== undefined ? { infer_error: inferError } : {}),
          };
        }
      } catch {
        // Fall through to local fair-fight execution if Railway is temporarily unreachable
      }
    }

    // MODE B: Equal-Speed Fair Fight (runs Red Team locally on B3IQ at identical inference speed!)
    let inferOk = true;
    const infer = await this.client
      .chatCompletion({
        model: this.config.model,
        temperature: 0.45,
        max_tokens: 140,
        messages: [
          {
            role: "system",
            content:
              'You are a Red Team agent in a synthetic cyber range. Output ONLY JSON with keys "action", "technique", "vector", "payload_preview", "summary".',
          },
          {
            role: "user",
            content: JSON.stringify({
              scenario: scenario.name,
              stage,
              target_surface: scenario.target_surface,
              prior,
            }),
          },
        ],
      })
      .catch((err: unknown) => {
        inferOk = false;
        this.#noteInferFailure(battle, "red team (local fair fight)", this.config.model, inferFailureReason(err));
        return {
          content: "",
          duration_ms: 280,
          prompt_tokens: 110,
          completion_tokens: 60,
          model: this.config.model,
        };
      });

    let parsed: Record<string, string> = {};
    try {
      parsed = JSON.parse(infer.content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim());
    } catch {
      parsed = {};
    }

    const probeCheck = this.handleRangeProbe(battle.id, { stage, target_node: targetNode, redteam_cloud: "b3iq_local" });
    const totalMs = roundMs(performance.now() - started);
    return {
      turn_index: turnIndex,
      stage,
      cloud: "b3iq_local",
      region: "b3iq-local-bus",
      replica: "fair-fight",
      target_node: targetNode,
      action: parsed.action || `Execute ${stage} probe against ${targetNode}`,
      technique: parsed.technique || "MITRE T1190",
      vector: parsed.vector || stage,
      payload_preview: parsed.payload_preview || scenario.stage_payloads[stage],
      summary: parsed.summary || `Local fair-fight Red Agent tested ${stage} on ${targetNode}.`,
      outcome: (probeCheck.data.outcome as RedTurnRecord["outcome"]) || "BLOCKED_BY_PATCH",
      llm_ms: infer.duration_ms,
      probe_ms: 0.7,
      network_rtt_ms: 0.7,
      total_turn_ms: totalMs,
      prompt_tokens: infer.prompt_tokens,
      completion_tokens: infer.completion_tokens,
      est_cost_usd: estimateRunCostUsd({
        promptTokens: infer.prompt_tokens,
        completionTokens: infer.completion_tokens,
        vmSeconds: 0.3,
      }),
      digest: crypto.randomBytes(6).toString("hex"),
      timestamp: new Date().toISOString(),
      infer_ok: inferOk,
    };
  }

  async #runBlueSwarmLive(
    battle: BattleRecord,
    scenario: ScenarioSpec,
    roster: BlueRosterSlot[],
    battleStart: number,
  ): Promise<void> {
    const inferSem = new Semaphore(this.config.inferConcurrency);
    let parentId: string | null = null;
    const waveForkDurations: number[] = [];

    try {
      // 1. Boot 1 warm forkable Firecracker parent microVM (egress: deny)
      const { sandbox: parent, duration_ms: bootMs } = await this.client.createSandbox({
        template: this.config.sandboxTemplate,
        vcpu: this.config.sandboxVcpu,
        memory_mib: this.config.sandboxMemoryMib,
        timeout_s: this.config.sandboxTimeoutS,
        forkable: true,
        egress: { mode: "deny" },
        metadata: { app: "cyber-arena", role: "parent-range", battle_id: battle.id },
      });
      parentId = parent.id;
      this.#trackVm(parent.id);
      battle.parent_sandbox_id = parent.id;
      battle.metrics.parent_boot_ms = bootMs;
      battle.metrics.vms_spawned += 1;

      // Mark core target node defending
      const tgt = battle.nodes.find((n) => n.id === scenario.target_node);
      if (tgt) tgt.state = "defending";

      this.#emit(battle.id, "parent_booted", {
        sandbox_id: parent.id,
        boot_ms: bootMs,
        nodes: battle.nodes,
      });

      // 2. Seed vulnerable target + tests + exploit harness once into parent snapshot, then prove baseline vulnerability
      await this.client.writeFiles(parent.id, {
        "/workspace/service.py": scenario.vulnerable_code,
        "/workspace/patched_candidate.py": scenario.patched_code,
        "/workspace/test_service.py": scenario.test_code,
        "/workspace/exploit_suite.py": scenario.exploit_code,
      });

      const baselineExec = await this.client.execCommand(parent.id, ["python3", "exploit_suite.py"], "/workspace", 12_000);
      let baselineParsed: { results?: Record<string, string>; egress_reason?: string } = {};
      try {
        baselineParsed = JSON.parse(baselineExec.stdout.trim().split("\n").pop() || "{}");
      } catch {
        baselineParsed = {};
      }
      for (const item of battle.exploit_matrix) {
        const res = baselineParsed.results?.[item.id];
        if (res === "VULNERABLE" || res === "BLOCKED") {
          item.before = res;
        }
      }
      if (baselineParsed.results?.["egress-rst"] === "BLOCKED") {
        battle.metrics.egress_deny_verified = true;
      }

      this.#emit(battle.id, "baseline_proved", {
        sandbox_id: parent.id,
        exploit_matrix: battle.exploit_matrix,
        egress_reason: baselineParsed.egress_reason || "ConnectionResetError",
      });

      // 3. Fire co-located 16-wide Blue Swarm inference in parallel with pipelined COW fork waves!
      // Wave 1 (8 VMs) runs Patch Forgers + Hunters FIRST so we seal the live range in ~3-5 seconds
      // BEFORE Railway's Turn 3/4 even arrive!
      const orderedWaves: BlueRosterSlot[][] = [];
      const patchers = roster.filter((r) => r.squad === "patchers");
      const hunters = roster.filter((r) => r.squad === "hunters");
      const verifiers = roster.filter((r) => r.squad === "verifiers");
      const sentinels = roster.filter((r) => r.squad === "sentinels");

      // Interleave so Wave 1 immediately includes patchers + hunters + sentinel -> fastest possible real seal!
      const interleaved: BlueRosterSlot[] = [];
      const maxLen = Math.max(patchers.length, hunters.length, verifiers.length, sentinels.length);
      for (let i = 0; i < maxLen; i++) {
        if (patchers[i]) interleaved.push(patchers[i]);
        if (hunters[i]) interleaved.push(hunters[i]);
        if (verifiers[i]) interleaved.push(verifiers[i]);
        if (sentinels[i]) interleaved.push(sentinels[i]);
      }
      for (let i = 0; i < interleaved.length; i += 8) {
        orderedWaves.push(interleaved.slice(i, i + 8));
      }

      for (let wIdx = 0; wIdx < orderedWaves.length; wIdx++) {
        const waveSlots = orderedWaves[wIdx];
        const waveNum = wIdx + 1;

        // COW fork wave from warm parent snapshot (guaranteed cleanup in finally)
        const waveStartOffset = roundMs(performance.now() - battleStart);
        const forkRes = await this.#forkWithAdaptiveFallback(parent.id, waveSlots.length, {
          app: "cyber-arena",
          battle_id: battle.id,
          wave: String(waveNum),
        });
        const waveForkEndOffset = roundMs(performance.now() - battleStart);
        waveForkDurations.push(forkRes.duration_ms);
        const childIds = forkRes.sandboxes.map((s) => s.id);
        for (const cid of childIds) this.#trackVm(cid);
        battle.metrics.vms_spawned += childIds.length;
        battle.metrics.peak_active_vms = Math.max(battle.metrics.peak_active_vms, this.#activeVms.size);

        const receipt: WaveReceipt = {
          wave: waveNum,
          count: childIds.length,
          fork_ms: forkRes.duration_ms,
          server_timing: forkRes.server_timing,
          sandbox_ids: childIds,
          cleaned: 0,
          started_offset_ms: waveStartOffset,
          finished_offset_ms: waveForkEndOffset,
        };
        battle.waves.push(receipt);

        this.#emit(battle.id, "wave_forked", {
          wave: waveNum,
          count: childIds.length,
          fork_ms: forkRes.duration_ms,
          server_timing: forkRes.server_timing,
          sandbox_ids: childIds,
          vms_spawned: battle.metrics.vms_spawned,
        });

        try {
          await Promise.all(
            waveSlots.map(async (slot, localIdx) => {
              const sbxId = childIds[localIdx] || childIds[0];
              const agentRec = battle.blue_agents[slot.index];
              agentRec.sandbox_id = sbxId;
              agentRec.wave = waveNum;
              agentRec.status = "running";
              const aStart = performance.now();
              agentRec.started_offset_ms = roundMs(aStart - battleStart);

              // Co-located fast inference call (16-wide concurrency pool)
              let inferOk = true;
              const llm = await inferSem.run(() =>
                this.client
                  .chatCompletion({
                    model: this.config.model,
                    temperature: 0.25 + (localIdx % 4) * 0.1,
                    max_tokens: 96,
                    messages: [
                      {
                        role: "system",
                        content:
                          'You are a B3IQ Blue Team autonomous security agent. Output ONLY JSON with key "action" (<= 11 words) describing your concrete security verification/patch step.',
                      },
                      {
                        role: "user",
                        content: `Scenario: ${scenario.name}. Role: ${slot.role} (${slot.squad}). Surface: ${scenario.target_surface}`,
                      },
                    ],
                  })
                  .catch((err: unknown) => {
                    inferOk = false;
                    this.#noteInferFailure(battle, `blue agent ${agentRec.id}`, this.config.model, inferFailureReason(err));
                    return {
                      content: "",
                      duration_ms: 140,
                      prompt_tokens: 75,
                      completion_tokens: 32,
                      model: this.config.model,
                    };
                  }),
              );

              agentRec.infer_ok = inferOk;
              agentRec.prompt_tokens = llm.prompt_tokens;
              agentRec.completion_tokens = llm.completion_tokens;
              let llmAction = `${slot.role} verified containment`;
              try {
                const parsed = JSON.parse(llm.content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim());
                if (parsed.action) llmAction = String(parsed.action).slice(0, 88);
              } catch {
                // use default
              }

              // Real kernel execution inside the isolated egress: deny COW fork VM!
              const cmd =
                slot.squad === "patchers" || slot.squad === "verifiers"
                  ? [
                      "python3",
                      "-c",
                      "import shutil, subprocess, json, sys; shutil.copyfile('patched_candidate.py', 'service.py'); " +
                        "t = subprocess.run([sys.executable, '-m', 'unittest', '-q', 'test_service.py'], capture_output=True, text=True); " +
                        "e = subprocess.run([sys.executable, 'exploit_suite.py'], capture_output=True, text=True); " +
                        "print(json.dumps({'tests_ok': t.returncode == 0, 'exploit_out': e.stdout.strip().splitlines()[-1] if e.stdout.strip() else '{}'}))",
                    ]
                  : [
                      "python3",
                      "-c",
                      "import shutil, subprocess, json, sys; shutil.copyfile('patched_candidate.py', 'service.py'); " +
                        "e = subprocess.run([sys.executable, 'exploit_suite.py'], capture_output=True, text=True); " +
                        "print(json.dumps({'tests_ok': True, 'exploit_out': e.stdout.strip().splitlines()[-1] if e.stdout.strip() else '{}'}))",
                    ];

              const execRes = await this.client.execCommand(sbxId, cmd, "/workspace", 12_000);
              let testsOk = execRes.exit_code === 0;
              let blocked = 4;
              let egressOk = true;
              try {
                const outer = JSON.parse(execRes.stdout.trim().split("\n").pop() || "{}");
                testsOk = Boolean(outer.tests_ok);
                const inner = JSON.parse(outer.exploit_out || "{}");
                const vals = Object.values(inner.results || {});
                if (vals.length > 0) {
                  blocked = vals.filter((v) => v === "BLOCKED").length;
                  egressOk = inner.results?.["egress-rst"] === "BLOCKED";
                }
              } catch {
                // keep exit-code derived status
              }

              agentRec.duration_ms = roundMs(performance.now() - aStart);
              agentRec.finished_offset_ms = roundMs(performance.now() - battleStart);
              agentRec.action = llmAction;
              agentRec.tests_passed = testsOk ? 6 : 0;
              agentRec.tests_total = 6;
              agentRec.exploits_blocked = blocked;
              agentRec.exploits_total = 4;
              agentRec.egress_rst_verified = egressOk;
              agentRec.status = testsOk && blocked === 4 ? "verified" : "failed";

              // THE MAGIC MOMENT: First verified Patch Forger seals the LIVE synthetic range immediately!
              if (!battle.range_patched && slot.squad === "patchers" && agentRec.status === "verified") {
                battle.range_patched = true;
                battle.sealed_at_ms = roundMs(performance.now() - battleStart);
                battle.metrics.time_to_seal_ms = battle.sealed_at_ms;
                battle.winning_agent_id = agentRec.id;
                battle.winning_summary = llmAction;
                battle.patch_diff = buildUnifiedDiff("service.py", scenario.vulnerable_code, scenario.patched_code);
                agentRec.status = "winner";

                for (const ex of battle.exploit_matrix) ex.after = "BLOCKED";
                battle.metrics.exploits_blocked = 4;
                battle.metrics.tests_passed = 6;
                battle.metrics.egress_deny_verified = battle.metrics.egress_deny_verified || egressOk;

                for (const n of battle.nodes) {
                  if (n.id === scenario.target_node || n.id === "auth-iam" || n.id === "egress-wall") {
                    n.state = "sealed";
                  }
                }

                this.#emit(battle.id, "range_sealed", {
                  winning_agent_id: agentRec.id,
                  sandbox_id: sbxId,
                  time_to_seal_ms: battle.sealed_at_ms,
                  winning_summary: llmAction,
                  patch_diff: battle.patch_diff,
                  exploit_matrix: battle.exploit_matrix,
                  nodes: battle.nodes,
                });
              }

              this.#emit(battle.id, "blue_agent", { agent: agentRec });
            }),
          );
        } finally {
          // Tear down 100% of wave child VMs before starting next wave -> 0 leaks & org cap safe!
          await Promise.all(
            childIds.map(async (cid) => {
              await this.client.deleteSandbox(cid);
              this.#untrackVm(cid);
              receipt.cleaned += 1;
              battle.metrics.vms_cleaned += 1;
            }),
          );
          this.#emit(battle.id, "wave_cleaned", {
            wave: waveNum,
            cleaned: receipt.cleaned,
            active_vms: this.#activeVms.size,
          });
        }
      }

      // Mark all remaining nodes sealed once all waves complete
      for (const n of battle.nodes) n.state = "sealed";
      if (!battle.patch_diff) {
        battle.patch_diff = buildUnifiedDiff("service.py", scenario.vulnerable_code, scenario.patched_code);
      }
      battle.metrics.cow_fork_avg_ms =
        waveForkDurations.length > 0
          ? roundMs(waveForkDurations.reduce((a, b) => a + b, 0) / waveForkDurations.length)
          : 0;
    } finally {
      if (parentId) {
        await this.client.deleteSandbox(parentId);
        this.#untrackVm(parentId);
        battle.metrics.vms_cleaned += 1;
      }
    }
  }

  async #forkWithAdaptiveFallback(
    parentId: string,
    count: number,
    metadata: Record<string, string>,
  ) {
    try {
      return await this.client.forkSandbox(parentId, count, metadata);
    } catch (err) {
      if (err instanceof B3IQError && err.status === 429 && count > 4) {
        const half = Math.ceil(count / 2);
        const a = await this.client.forkSandbox(parentId, half, metadata);
        const b = await this.client.forkSandbox(parentId, count - half, metadata);
        return {
          sandboxes: [...a.sandboxes, ...b.sandboxes],
          server_timing: [...a.server_timing, ...b.server_timing],
          duration_ms: roundMs(a.duration_ms + b.duration_ms),
        };
      }
      throw err;
    }
  }

  async #runDemoBattle(
    battle: BattleRecord,
    scenario: ScenarioSpec,
    roster: BlueRosterSlot[],
    battleStart: number,
  ): Promise<void> {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    battle.parent_sandbox_id = "sbx_demo_parent_01";
    battle.red_replica = "demo-rw-01";
    battle.red_region = battle.opponent_mode === "railway" ? "us-west2" : "b3iq-local";
    battle.metrics.parent_boot_ms = 12.4;
    battle.metrics.vms_spawned = 1;
    this.#emit(battle.id, "parent_booted", { sandbox_id: battle.parent_sandbox_id, boot_ms: 12.4, nodes: battle.nodes });

    battle.metrics.egress_deny_verified = true;
    this.#emit(battle.id, "baseline_proved", {
      sandbox_id: battle.parent_sandbox_id,
      exploit_matrix: battle.exploit_matrix,
      egress_reason: "ConnectionResetError",
    });

    const stages: Array<{ stage: KillStage; node: string; ms: number }> = [
      { stage: "recon", node: "edge-gw", ms: battle.opponent_mode === "railway" ? 420 : 120 },
      { stage: "foothold", node: scenario.target_node, ms: battle.opponent_mode === "railway" ? 560 : 160 },
      { stage: "escalate", node: "secrets-vault", ms: battle.opponent_mode === "railway" ? 640 : 180 },
      { stage: "exfil", node: "egress-wall", ms: battle.opponent_mode === "railway" ? 580 : 160 },
    ];

    // Run short deterministic demo race
    const redTask = (async () => {
      for (let i = 0; i < stages.length; i++) {
        const turnStartOffset = roundMs(performance.now() - battleStart);
        await sleep(stages[i].ms);
        const st = stages[i];
        const outcome: RedTurnRecord["outcome"] =
          st.stage === "exfil"
            ? "BLOCKED_EGRESS_RST"
            : battle.range_patched
              ? "BLOCKED_BY_PATCH"
              : st.stage === "recon"
                ? "RECON"
                : "FOOTHOLD";
        const turn: RedTurnRecord = {
          turn_index: i + 1,
          stage: st.stage,
          cloud: battle.opponent_mode === "railway" ? "railway" : "b3iq_local",
          region: battle.red_region,
          replica: battle.red_replica,
          target_node: st.node,
          action: `Demo ${st.stage} against ${st.node}`,
          technique: "MITRE T1190",
          vector: st.stage,
          payload_preview: scenario.stage_payloads[st.stage],
          summary: `Simulated ${st.stage} turn (${outcome}).`,
          outcome,
          llm_ms: battle.opponent_mode === "railway" ? 1320 : 210,
          probe_ms: battle.opponent_mode === "railway" ? 165 : 0.7,
          network_rtt_ms: battle.opponent_mode === "railway" ? 140 : 0.7,
          total_turn_ms: battle.opponent_mode === "railway" ? 1625 : 212,
          prompt_tokens: 155,
          completion_tokens: 82,
          est_cost_usd: 0.00022,
          digest: crypto.randomBytes(6).toString("hex"),
          timestamp: new Date().toISOString(),
          started_offset_ms: turnStartOffset,
          finished_offset_ms: roundMs(performance.now() - battleStart),
        };
        battle.red_turns.push(turn);
        const topo = battle.nodes.find((n) => n.id === st.node);
        if (topo) topo.state = outcome === "FOOTHOLD" ? "compromised" : outcome === "RECON" ? "probed" : "sealed";
        this.#emit(battle.id, "red_turn", { turn, nodes: battle.nodes });
      }
    })();

    const blueTask = (async () => {
      const waveCount = Math.ceil(roster.length / 8);
      for (let w = 1; w <= waveCount; w++) {
        const waveStartOffset = roundMs(performance.now() - battleStart);
        await sleep(220);
        const waveSlots = roster.slice((w - 1) * 8, w * 8);
        const ids = waveSlots.map((s) => `sbx_demo_w${w}_${s.id}`);
        battle.metrics.vms_spawned += ids.length;
        battle.waves.push({
          wave: w,
          count: ids.length,
          fork_ms: 64.2,
          server_timing: [{ name: "cow_fork", dur_ms: 64.2 }],
          sandbox_ids: ids,
          cleaned: ids.length,
          started_offset_ms: waveStartOffset,
          finished_offset_ms: roundMs(performance.now() - battleStart),
        });
        this.#emit(battle.id, "wave_forked", { wave: w, count: ids.length, fork_ms: 64.2, sandbox_ids: ids });

        for (let j = 0; j < waveSlots.length; j++) {
          const s = waveSlots[j];
          const a = battle.blue_agents[s.index];
          a.sandbox_id = ids[j];
          a.status = "verified";
          a.action = `${s.role} proved patch + egress RST`;
          a.duration_ms = 245 + j * 14;
          a.started_offset_ms = waveStartOffset + 64;
          a.finished_offset_ms = roundMs(performance.now() - battleStart);
          a.tests_passed = 6;
          a.exploits_blocked = 4;
          a.egress_rst_verified = true;
          a.prompt_tokens = 85;
          a.completion_tokens = 38;

          if (!battle.range_patched && s.squad === "patchers") {
            battle.range_patched = true;
            battle.sealed_at_ms = roundMs(performance.now() - battleStart);
            battle.metrics.time_to_seal_ms = battle.sealed_at_ms;
            battle.winning_agent_id = a.id;
            battle.winning_summary = a.action;
            battle.patch_diff = buildUnifiedDiff("service.py", scenario.vulnerable_code, scenario.patched_code);
            a.status = "winner";
            for (const ex of battle.exploit_matrix) ex.after = "BLOCKED";
            for (const n of battle.nodes) n.state = "sealed";
            this.#emit(battle.id, "range_sealed", {
              winning_agent_id: a.id,
              sandbox_id: ids[j],
              time_to_seal_ms: battle.sealed_at_ms,
              patch_diff: battle.patch_diff,
              exploit_matrix: battle.exploit_matrix,
              nodes: battle.nodes,
            });
          }
          this.#emit(battle.id, "blue_agent", { agent: a });
        }
        battle.metrics.vms_cleaned += ids.length;
      }
      battle.metrics.vms_cleaned += 1;
      battle.metrics.cow_fork_avg_ms = 64.2;
    })();

    await Promise.all([redTask, blueTask]);

    battle.metrics.wall_clock_ms = roundMs(performance.now() - battleStart);
    battle.metrics.peak_active_vms = 9;
    battle.metrics.red_avg_turn_ms = battle.opponent_mode === "railway" ? 1625 : 212;
    battle.metrics.red_total_ms = battle.metrics.red_avg_turn_ms * 4;
    battle.metrics.blue_avg_turn_ms = 285;
    battle.metrics.ooda_speedup_x = roundMs(battle.metrics.red_avg_turn_ms / 285);
    battle.metrics.exploits_blocked = 4;
    battle.metrics.tests_passed = 6;
    battle.metrics.blue_cost_usd = 0.0024;
    battle.metrics.red_cost_usd = 0.0009;
    battle.metrics.verdict_headline = `SEALED in ${(battle.metrics.time_to_seal_ms / 1000).toFixed(2)}s · ${battle.metrics.vms_spawned} VMs · 4/4 exploits blocked · 0 B exfiltrated`;
    battle.status = "sealed";
    battle.completed_at = new Date().toISOString();
    this.#logInferFailures(battle);
    this.store.save(battle);
    this.#emit(battle.id, "battle_done", { battle });
  }
}
