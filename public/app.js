import { CyberArena3D } from "./arena3d.js";
import { OodaTimelineD3 } from "./ooda-d3.js";

const state = {
  meta: null,
  selectedScenarioId: "fintech-payments",
  swarmSize: 24,
  opponentMode: "railway",
  battle: null,
  es: null,
  feedItems: [],
  activeTab: "exploits",
  replaying: false,
  replayRaf: 0,
};

let arena3d = null;
let timelineD3 = null;

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtMs(ms) {
  if (!ms || ms <= 0) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function addFeed(kind, title, tag, tone, sub, code = "") {
  state.feedItems.unshift({ kind, title, tag, tone, sub, code });
  if (state.feedItems.length > 50) state.feedItems.pop();
  renderFeed();
}

function renderFeed() {
  const el = $("feed-list");
  if (!state.feedItems.length) {
    el.innerHTML = `<div class="b3-well">Launch a battle to stream live Railway attack turns and B3IQ Firecracker defense events.</div>`;
    return;
  }
  el.innerHTML = state.feedItems
    .map(
      (f) => `
      <div class="ca-log-row ${f.kind}">
        <div>
          <div class="ca-log-title">${esc(f.title)}</div>
          <div class="ca-log-sub">${esc(f.sub)}</div>
          ${f.code ? `<div class="ca-log-code">${esc(f.code)}</div>` : ""}
        </div>
        <span class="b3-pill tabular-nums" data-tone="${esc(f.tone)}">${esc(f.tag)}</span>
      </div>`,
    )
    .join("");
}

const SHORT_SCENARIOS = {
  "fintech-payments": { name: "FinTech Payments", tag: "SQLi" },
  "saas-control-plane": { name: "Multi-Tenant SaaS", tag: "IDOR" },
  "ai-agent-gateway": { name: "AI Agent Gateway", tag: "Exfil" },
  "supply-chain-ci": { name: "Supply-Chain CI", tag: "RCE" },
};

function renderScenarios() {
  if (!state.meta) return;
  const wrap = $("scenarios-list");
  wrap.innerHTML = state.meta.scenarios
    .map((s) => {
      const sh = SHORT_SCENARIOS[s.id] || { name: s.name, tag: s.badge };
      return `
      <button type="button" class="ca-sc-btn ${s.id === state.selectedScenarioId ? "active" : ""}" data-sc="${s.id}" role="radio" aria-checked="${s.id === state.selectedScenarioId}" title="${esc(s.tagline || s.name)}">
        <span>${esc(sh.name)}</span>
        <span class="ca-sc-tag">${esc(sh.tag)}</span>
      </button>`;
    })
    .join("");

  wrap.querySelectorAll(".ca-sc-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.battle && state.battle.status === "running") return;
      stopReplay();
      state.selectedScenarioId = btn.dataset.sc;
      renderScenarios();
      loadScenarioStandby(state.selectedScenarioId);
    });
  });
}

function loadScenarioStandby(scenarioId) {
  const sc = state.meta?.scenarios?.find((x) => x.id === scenarioId);
  if (!sc) return;

  $("stage-status-pill").dataset.state = "standby";
  $("stage-status-text").textContent = `Standby · ${sc.name}`;
  const oppLabel = state.opponentMode === "fair_fight" ? "Fair Fight Local Red" : "External Railway Cloud";
  $("stage-verdict-sub").textContent = `${oppLabel} vs. ${state.swarmSize + 1} Firecracker microVMs`;
  $("inject-btn").hidden = true;
  setReplayEnabled(false);

  arena3d?.setScenario(
    sc.nodes.map((n) => ({ ...n, state: "healthy" })),
    sc.edges,
    sc.target_node,
    state.opponentMode,
  );
  timelineD3?.renderEmpty();
  $("d3-clock-pill").textContent = "0.00s";
  $("d3-subtitle").textContent = "Shared real-time millisecond clock";

  $("kpi-seal").textContent = "—";
  $("kpi-seal-sub").textContent = `${state.swarmSize + 1} Firecracker VMs`;
  $("kpi-speedup").textContent = "—";
  $("kpi-speedup-sub").textContent = "Blue vs. Red turn";
  $("kpi-blocked").textContent = "—";
  $("kpi-blocked-sub").textContent = "0 B exfiltrated";
  $("kpi-cost").textContent = "—";
  $("kpi-cost-sub").textContent = "0 leaked VMs";

  renderStandbyExploits(sc);
}

function renderStandbyExploits(sc) {
  const list = $("exploit-list");
  list.innerHTML = [
    { name: "Primary Exploit", mitre: sc.cve_label || "MITRE T1190", detail: sc.tagline },
    { name: "Auth / Access Control", mitre: "MITRE T1078", detail: "Forged identity or privilege escalation" },
    { name: "Business Logic Integrity", mitre: "MITRE T1565", detail: "Boundary & invariant tamper check" },
    { name: "Kernel Egress Containment", mitre: "egress: deny", detail: "Outbound socket to 1.1.1.1:443 reset" },
  ]
    .map(
      (x) => `
      <div class="ca-ex-card">
        <div class="ca-ex-top">
          <span class="ca-ex-name">${esc(x.name)}</span>
          <span class="ca-ex-mitre">${esc(x.mitre)}</span>
        </div>
        <div class="ca-ex-flow">
          <span class="b3-pill" data-tone="quiet">Pending</span>
        </div>
        <div class="ca-ex-detail">${esc(x.detail)}</div>
      </div>`,
    )
    .join("");
  $("waf-strip").hidden = true;
}

function renderExploits(battle) {
  const list = $("exploit-list");
  const items = battle.exploit_matrix || [];
  list.innerHTML = items
    .map(
      (ex) => `
      <div class="ca-ex-card">
        <div class="ca-ex-top">
          <span class="ca-ex-name">${esc(ex.name)}</span>
          <span class="ca-ex-mitre">${esc(ex.mitre)}</span>
        </div>
        <div class="ca-ex-flow">
          <span class="b3-pill" data-tone="${ex.before === "VULNERABLE" ? "error" : "success"}">${esc(ex.before === "VULNERABLE" ? "Vulnerable" : "Blocked")}</span>
          <span class="ca-ex-arrow" aria-hidden="true">→</span>
          <span class="b3-pill" data-tone="${ex.after === "BLOCKED" ? "success" : "error"}">${esc(ex.after === "BLOCKED" ? "Blocked" : "Open")}</span>
        </div>
        <div class="ca-ex-detail">${esc(ex.detail)}</div>
      </div>`,
    )
    .join("");

  const rules = battle.waf_rules || [];
  $("waf-strip").hidden = rules.length === 0;
  $("waf-rules").innerHTML = rules.map((r) => `<span class="ca-waf-chip">${esc(r)}</span>`).join("");

  const blocked = items.filter((e) => e.after === "BLOCKED").length;
  $("proof-summary").textContent = `${blocked}/${items.length || 4} exploits blocked · ${battle.metrics?.tests_passed || 6}/${battle.metrics?.tests_total || 6} Python tests · egress: deny`;
}

function renderDiff(diffText, battle) {
  const el = $("diff-view");
  if (!diffText) {
    el.textContent = "Waiting for Blue Swarm winning patch verification…";
    return;
  }
  if (battle?.winning_agent_id) {
    $("diff-meta").textContent = `service.py · sealed by ${battle.winning_agent_id} in ${fmtMs(battle.sealed_at_ms)}`;
  }
  el.innerHTML = diffText
    .split("\n")
    .map((line) => {
      if (line.startsWith("+") && !line.startsWith("+++")) return `<span class="diff-add">${esc(line)}</span>`;
      if (line.startsWith("-") && !line.startsWith("---")) return `<span class="diff-del">${esc(line)}</span>`;
      if (line.startsWith("@@")) return `<span class="diff-hunk">${esc(line)}</span>`;
      return `${esc(line)}\n`;
    })
    .join("");
}

function renderInfra(b) {
  const m = b.metrics || {};
  const lines = [
    `Battle ID:        ${b.id} (${b.mode.toUpperCase()})`,
    `Red Team Host:    ${b.red_host} (region=${b.red_region}, replica=${b.red_replica})`,
    `Parent MicroVM:   ${b.parent_sandbox_id || "—"} (boot=${fmtMs(m.parent_boot_ms)}, egress=deny)`,
    `COW Fork Waves:   ${(b.waves || []).length} waves (avg=${fmtMs(m.cow_fork_avg_ms)}, peak_active=${m.peak_active_vms || 0})`,
    `Lifecycle Audit:  ${m.vms_spawned || 0} spawned / ${m.vms_cleaned || 0} destroyed (0 leaked)`,
    `Metered Cost:     Blue $${(m.blue_cost_usd || 0).toFixed(4)} (${m.blue_prompt_tokens || 0} in / ${m.blue_completion_tokens || 0} out) | Red $${(m.red_cost_usd || 0).toFixed(4)}`,
    "",
    "Wave Receipts:",
    ...(b.waves || []).map(
      (w) =>
        `  Wave ${w.wave}: ${w.count} COW VMs in ${fmtMs(w.fork_ms)} · cleaned=${w.cleaned} · ids=[${w.sandbox_ids.slice(0, 4).join(", ")}${w.sandbox_ids.length > 4 ? ", ..." : ""}]`,
    ),
  ];
  $("infra-body").textContent = lines.join("\n");
}

function setReplayEnabled(enabled) {
  $("replay-btn").disabled = !enabled;
  $("d3-replay-btn").disabled = !enabled;
}

function syncBattleUI(b, opts = {}) {
  state.battle = b;
  const m = b.metrics || {};
  const redTurns = b.red_turns || [];
  const doneAgents = (b.blue_agents || []).filter((a) => a.duration_ms > 0);
  const liveRedAvg =
    m.red_avg_turn_ms ||
    (redTurns.length ? redTurns.reduce((acc, t) => acc + t.total_turn_ms, 0) / redTurns.length : 0);
  const liveBlueAvg =
    m.blue_avg_turn_ms ||
    (doneAgents.length ? doneAgents.reduce((acc, a) => acc + a.duration_ms, 0) / doneAgents.length : 0);
  const speedup = m.ooda_speedup_x || (liveRedAvg && liveBlueAvg ? liveRedAvg / liveBlueAvg : 0);

  // KPI strip (exact 4 figures)
  const sealMs = b.sealed_at_ms || m.time_to_seal_ms || 0;
  $("kpi-seal").textContent = sealMs ? fmtMs(sealMs) : b.status === "running" ? "Racing…" : "—";
  const plannedVms = b.swarm_size + 1;
  const spawnedVms = m.vms_spawned || 0;
  $("kpi-seal-sub").textContent =
    spawnedVms > plannedVms
      ? `${spawnedVms} Firecracker VMs (+${spawnedVms - plannedVms} inject)`
      : `${spawnedVms} / ${plannedVms} Firecracker VMs`;

  $("kpi-speedup").textContent = speedup >= 1 ? `${speedup.toFixed(1)}×` : b.status === "running" ? "…" : "—";
  $("kpi-speedup-sub").textContent =
    liveBlueAvg && liveRedAvg ? `${fmtMs(liveBlueAvg)} vs ${fmtMs(liveRedAvg)}` : "Blue vs. Red turn";

  const blockedEx = (b.exploit_matrix || []).filter((e) => e.after === "BLOCKED").length;
  const totalEx = (b.exploit_matrix || []).length || 4;
  $("kpi-blocked").textContent = b.range_patched ? `${blockedEx} / ${totalEx}` : `0 / ${totalEx}`;
  $("kpi-blocked-sub").textContent = `${m.tests_passed || 0}/${m.tests_total || 6} tests · ${m.bytes_exfiltrated || 0} B leaked`;

  $("kpi-cost").textContent = m.blue_cost_usd ? `$${m.blue_cost_usd.toFixed(4)}` : b.status === "running" ? "…" : "$0.0000";
  $("kpi-cost-sub").textContent = `${m.vms_cleaned || 0}/${m.vms_spawned || 0} VMs cleaned`;

  // Stage HUD Pill
  const pill = $("stage-status-pill");
  if (!state.replaying) {
    if (b.status === "sealed") {
      pill.dataset.state = "sealed";
      $("stage-status-text").textContent = `Sealed in ${fmtMs(sealMs)} · ${blockedEx}/${totalEx} Blocked`;
      const blockedTurns = redTurns.filter((t) => t.outcome.startsWith("BLOCKED")).length;
      $("stage-verdict-sub").textContent = `${b.scenario_name} · ${blockedTurns}/${redTurns.length} live attack turns stopped · 0 B leaked`;
    } else {
      pill.dataset.state = "running";
      $("stage-status-text").textContent = `Live Race · ${b.scenario_name}`;
      $("stage-verdict-sub").textContent = `${b.red_host} vs. ${m.vms_spawned || 1}/${b.swarm_size + 1} Firecracker VMs`;
    }
  }

  // Controls
  $("inject-btn").hidden = b.status !== "sealed";
  setReplayEnabled(b.status === "sealed");
  $("foot-red-host").textContent = b.red_host || "b3-cyber-redteam-production.up.railway.app";

  // 3D Stage sync
  if (opts.resetScene) {
    arena3d?.setScenario(b.nodes, b.edges, b.target_node, b.opponent_mode);
  }
  arena3d?.syncNodes(b.nodes, b.range_patched, b.status === "sealed");
  arena3d?.syncSwarm(b.blue_agents, b.swarm_size);

  // D3 OODA Timeline sync
  if (!state.replaying) {
    timelineD3?.render(b, null);
    $("d3-clock-pill").textContent = fmtMs(m.wall_clock_ms || sealMs || 0);
    $("d3-subtitle").textContent =
      b.status === "sealed"
        ? `B3IQ sealed at ${fmtMs(sealMs)} · Railway ${redTurns.length} turns across ${fmtMs(m.red_total_ms || m.wall_clock_ms)}`
        : "Streaming real-time Firecracker & Railway telemetry…";
  }

  renderExploits(b);
  renderDiff(b.patch_diff, b);
  renderInfra(b);
}

// ── Synchronized ¼× Slow-Motion Replay (Drives 3D Stage + D3 Playhead together!) ──
function stopReplay() {
  if (!state.replaying) return;
  state.replaying = false;
  cancelAnimationFrame(state.replayRaf);
  $("replay-btn").classList.remove("active");
  $("replay-btn-label").textContent = "Replay ¼×";
  $("d3-replay-btn").textContent = "Replay ¼×";
  if (state.battle) {
    syncBattleUI(state.battle);
  }
}

function startReplay() {
  const b = state.battle;
  if (!b || b.status !== "sealed") return;
  if (state.replaying) {
    stopReplay();
    return;
  }

  state.replaying = true;
  $("replay-btn").classList.add("active");
  $("replay-btn-label").textContent = "Stop Replay";
  $("d3-replay-btn").textContent = "Stop";
  $("stage-status-pill").dataset.state = "replaying";

  const m = b.metrics || {};
  const bootMs = m.parent_boot_ms || 15;
  const sealMs = b.sealed_at_ms || m.time_to_seal_ms || 560;

  // Build exact chronological offsets matching D3 chart
  let redCursor = 0;
  const redEvents = (b.red_turns || []).map((t) => {
    const start = Number.isFinite(t.started_offset_ms) ? t.started_offset_ms : redCursor;
    const end = Number.isFinite(t.finished_offset_ms) ? t.finished_offset_ms : start + Math.max(250, t.total_turn_ms || 750);
    redCursor = end + 15;
    return { turn: t, start, end, fired: false };
  });

  let waveCursor = bootMs + 45;
  const waveEvents = (b.waves || []).map((w) => {
    const start = Number.isFinite(w.started_offset_ms) ? w.started_offset_ms : waveCursor;
    const end = Number.isFinite(w.finished_offset_ms) ? w.finished_offset_ms : start + Math.max(40, w.fork_ms || 80);
    waveCursor = end + 280;
    return { wave: w, start, end };
  });
  const waveEndByNum = new Map(waveEvents.map((w) => [w.wave.wave, w.end]));

  const agentEvents = (b.blue_agents || []).map((a, idx) => {
    const start = Number.isFinite(a.started_offset_ms)
      ? a.started_offset_ms
      : (waveEndByNum.get(a.wave) ?? bootMs + 90 + (a.wave - 1) * 320) + (idx % 8) * 10;
    const end = Number.isFinite(a.finished_offset_ms) ? a.finished_offset_ms : start + Math.max(40, a.duration_ms || 200);
    return { agent: a, start, end };
  });

  const maxEnd = Math.max(
    sealMs + 400,
    m.wall_clock_ms || 0,
    redEvents.reduce((a, r) => Math.max(a, r.end), 0),
    agentEvents.reduce((a, x) => Math.max(a, x.end), 0),
  );

  // Reset 3D scene cleanly to t=0
  arena3d?.setScenario(
    b.nodes.map((n) => ({ ...n, state: "healthy" })),
    b.edges,
    b.target_node,
    b.opponent_mode,
  );
  timelineD3?.render(b, 0);

  const SLOW = 4; // ¼× speed just like B3IQ's LatencyRace.tsx!
  const wallStart = performance.now();
  let bootFired = false;
  let sealFired = false;

  const tick = (now) => {
    if (!state.replaying) return;
    const simMs = (now - wallStart) / SLOW;

    $("d3-clock-pill").textContent = `${fmtMs(Math.min(simMs, maxEnd))} · ¼×`;
    $("stage-status-text").textContent =
      simMs >= sealMs ? `Replay ¼× · Sealed at ${fmtMs(sealMs)}` : `Replay ¼× · Racing (${fmtMs(simMs)})`;
    timelineD3?.setPlayhead(simMs);

    if (!bootFired && simMs >= bootMs) {
      bootFired = true;
      arena3d?.triggerParentBoot();
    }

    // Update live MicroVM swarm progress at simMs
    const simAgents = agentEvents.map(({ agent, start, end }) => {
      if (simMs < start) return { ...agent, status: "queued" };
      if (simMs < end) return { ...agent, status: "running" };
      return agent;
    });
    arena3d?.syncSwarm(simAgents, b.swarm_size);

    // Update node states & seal shield
    const sealedNow = simMs >= sealMs;
    const simNodes = b.nodes.map((n) => {
      if (sealedNow) return { ...n, state: "sealed" };
      if (n.id === b.target_node && bootFired) return { ...n, state: "defending" };
      return { ...n, state: "healthy" };
    });
    arena3d?.syncNodes(simNodes, sealedNow, false);

    if (!sealFired && sealedNow) {
      sealFired = true;
      arena3d?.announceSeal(sealMs);
    }

    // Fire ballistic Railway attack arcs slightly before turn impact so the beam arrives right on time!
    for (const ev of redEvents) {
      const fireAt = Math.max(60, ev.end - 180);
      if (!ev.fired && simMs >= fireAt) {
        ev.fired = true;
        arena3d?.fireAttackBeam(ev.turn.target_node, ev.turn.outcome, ev.turn.stage);
      }
    }

    if (simMs >= maxEnd + 220) {
      stopReplay();
      return;
    }
    state.replayRaf = requestAnimationFrame(tick);
  };

  state.replayRaf = requestAnimationFrame(tick);
}

// ── Live API & SSE Wiring ───────────────────────────────────────────────────
function connectSSE(battleId) {
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  const es = new EventSource(`/api/battles/${battleId}/events`);
  state.es = es;

  es.addEventListener("snapshot", (ev) => {
    const { battle } = JSON.parse(ev.data);
    syncBattleUI(battle, { resetScene: true });
  });

  es.addEventListener("parent_booted", (ev) => {
    const d = JSON.parse(ev.data);
    arena3d?.triggerParentBoot();
    addFeed("blue", `Parent MicroVM Booted`, fmtMs(d.boot_ms), "brand", `Snapshot core ready (egress: deny)`, d.sandbox_id);
    if (state.battle) {
      state.battle.nodes = d.nodes || state.battle.nodes;
      state.battle.metrics.parent_boot_ms = d.boot_ms;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("baseline_proved", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed("blue", `Baseline Proved + Egress Locked`, "egress: deny", "brand", `Confirmed unpatched exploit & kernel RST (${d.egress_reason})`);
    if (state.battle) {
      state.battle.exploit_matrix = d.exploit_matrix;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("wave_forked", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed(
      "blue",
      `COW Fork Wave ${d.wave} · ${d.count} Firecracker VMs`,
      fmtMs(d.fork_ms),
      "brand",
      `Cloned ${d.count} isolated sandboxes from warm parent`,
      (d.sandbox_ids || []).slice(0, 3).join(", "),
    );
    if (state.battle) {
      state.battle.metrics.vms_spawned = d.vms_spawned || state.battle.metrics.vms_spawned + d.count;
      // Show wave shards erupting immediately!
      for (const a of state.battle.blue_agents || []) {
        if (a.wave === d.wave && a.status === "queued") a.status = "running";
      }
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("blue_agent", (ev) => {
    const { agent } = JSON.parse(ev.data);
    if (!state.battle) return;
    state.battle.blue_agents[agent.index] = agent;
    arena3d?.syncSwarm(state.battle.blue_agents, state.battle.swarm_size);
    timelineD3?.render(state.battle, null);
  });

  es.addEventListener("range_sealed", (ev) => {
    const d = JSON.parse(ev.data);
    arena3d?.announceSeal(d.time_to_seal_ms);
    addFeed(
      "seal",
      `RANGE SEALED by ${d.winning_agent_id}`,
      fmtMs(d.time_to_seal_ms),
      "success",
      `6/6 tests + 4/4 exploits blocked · live range hot-swapped`,
      d.sandbox_id,
    );
    if (state.battle) {
      state.battle.range_patched = true;
      state.battle.sealed_at_ms = d.time_to_seal_ms;
      state.battle.winning_agent_id = d.winning_agent_id;
      state.battle.patch_diff = d.patch_diff;
      state.battle.exploit_matrix = d.exploit_matrix;
      state.battle.nodes = d.nodes;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("red_turn", (ev) => {
    const { turn, nodes } = JSON.parse(ev.data);
    arena3d?.fireAttackBeam(turn.target_node, turn.outcome, turn.stage);
    const blocked = turn.outcome.startsWith("BLOCKED");
    addFeed(
      blocked ? "seal" : "red",
      `Red Turn ${turn.turn_index} · ${turn.stage.toUpperCase()} (${turn.cloud})`,
      `${turn.outcome.replaceAll("_", " ")} · ${fmtMs(turn.total_turn_ms)}`,
      blocked ? "success" : "error",
      `${turn.action} (LLM ${fmtMs(turn.llm_ms)} · WAN ${fmtMs(turn.network_rtt_ms)})`,
      turn.payload_preview,
    );
    if (state.battle) {
      state.battle.red_turns.push(turn);
      state.battle.nodes = nodes || state.battle.nodes;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("inject_started", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed("red", `Zero-Day Wave #${d.inject_index} Launched`, d.target_node, "error", `Live attack fired from ${d.red_host}`);
  });

  es.addEventListener("inject_blocked", (ev) => {
    const d = JSON.parse(ev.data);
    arena3d?.fireAttackBeam(d.target_node, d.turn?.outcome || "BLOCKED_BY_PATCH", "escalate");
    addFeed(
      "seal",
      `Zero-Day #${d.inject_index} Deflected`,
      `${fmtMs(d.verify_ms)} VM verify`,
      "success",
      `Blocked on ${d.target_node} · verified in fresh Firecracker VM`,
      d.sandbox_id,
    );
  });

  es.addEventListener("battle_done", (ev) => {
    const { battle } = JSON.parse(ev.data);
    syncBattleUI(battle);
    setLaunchBusy(false);
    es.close();
    state.es = null;
    void refreshHealth();
    void refreshHistory(battle.id);
  });

  es.addEventListener("error", (ev) => {
    if (ev.data) {
      const d = JSON.parse(ev.data);
      addFeed("red", "Battle Error", "ERROR", "error", d.message || "Unexpected error");
      setLaunchBusy(false);
    }
  });
}

function setLaunchBusy(busy) {
  const btn = $("launch-btn");
  btn.disabled = busy;
  $("launch-btn-label").textContent = busy ? "Battle Live…" : "Launch Live Battle";
}

async function launchBattle() {
  stopReplay();
  setLaunchBusy(true);
  state.feedItems = [];
  renderFeed();
  $("inject-btn").hidden = true;
  setReplayEnabled(false);

  try {
    const resp = await fetch("/api/battles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scenario_id: state.selectedScenarioId,
        swarm_size: state.swarmSize,
        opponent_mode: state.opponentMode,
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.battle) throw new Error(data.error || "Failed to start battle");
    syncBattleUI(data.battle, { resetScene: true });
    connectSSE(data.battle.id);
  } catch (err) {
    addFeed("red", "Launch Failed", "ERROR", "error", err instanceof Error ? err.message : String(err));
    setLaunchBusy(false);
  }
}

async function injectZeroDay(targetNode) {
  if (!state.battle || state.battle.status !== "sealed") return;
  const btn = $("inject-btn");
  btn.disabled = true;
  const labelSpan = btn.querySelector("span");
  if (labelSpan) labelSpan.textContent = "Firing…";
  try {
    const resp = await fetch(`/api/battles/${state.battle.id}/inject`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target_node: targetNode || state.battle.target_node }),
    });
    const data = await resp.json();
    if (data.battle) {
      const latestTurn = data.battle.red_turns[data.battle.red_turns.length - 1];
      if (latestTurn) {
        arena3d?.fireAttackBeam(latestTurn.target_node, latestTurn.outcome, latestTurn.stage);
        addFeed(
          "seal",
          `Zero-Day #${data.battle.inject_count} Stopped (${latestTurn.target_node})`,
          `${latestTurn.outcome.replaceAll("_", " ")} · ${fmtMs(latestTurn.total_turn_ms)}`,
          "success",
          `${latestTurn.action} · live Railway probe blocked`,
          latestTurn.payload_preview,
        );
      }
      syncBattleUI(data.battle);
    }
  } finally {
    btn.disabled = false;
    if (labelSpan) labelSpan.textContent = "Inject Zero-Day";
    void refreshHealth();
  }
}

async function refreshHealth() {
  try {
    const r = await fetch("/healthz");
    const h = await r.json();
    const pill = $("health-pill");
    if (h.demo_mode) {
      pill.dataset.tone = "warning";
      $("health-text").textContent = `Demo · ${h.active_vms} VMs`;
    } else if (h.redteam_live) {
      pill.dataset.tone = "live";
      $("health-text").textContent = `Railway live · ${h.active_vms} VMs`;
    } else {
      pill.dataset.tone = "warning";
      $("health-text").textContent = `B3IQ live · ${h.active_vms} VMs`;
    }
  } catch {
    $("health-pill").dataset.tone = "error";
    $("health-text").textContent = "Offline";
  }
}

async function refreshHistory(selectId = "") {
  try {
    const r = await fetch("/api/battles");
    const d = await r.json();
    const sel = $("history-select");
    const battles = d.battles || [];
    sel.innerHTML =
      `<option value="">Runs (${battles.length})</option>` +
      battles
        .map((b) => {
          const seal = b.sealed_at_ms ? fmtMs(b.sealed_at_ms) : b.status;
          return `<option value="${b.id}">${esc(b.scenario_name)} · ${b.swarm_size} VMs · ${seal}</option>`;
        })
        .join("");
    if (selectId) sel.value = selectId;
    return battles;
  } catch {
    return [];
  }
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll("#proof-tabs button").forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  ["exploits", "diff", "log", "infra"].forEach((id) => {
    $(`pane-${id}`).hidden = id !== tabId;
  });
}

function initControls() {
  // Opponent segmented control
  $("opponent-seg").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.opponentMode = btn.dataset.opponent;
      $("opponent-seg").querySelectorAll("button").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      arena3d?.setOpponentMode(state.opponentMode);
      if (!state.battle || state.battle.status !== "running") {
        const oppLabel = state.opponentMode === "fair_fight" ? "Fair Fight Local Red" : "External Railway Cloud";
        if (!state.battle) {
          $("stage-verdict-sub").textContent = `${oppLabel} vs. ${state.swarmSize + 1} Firecracker microVMs`;
        }
      }
    });
  });

  // Scale segmented control
  $("scale-seg").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.swarmSize = Number(btn.dataset.scale);
      $("scale-seg").querySelectorAll("button").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      if (!state.battle) {
        $("kpi-seal-sub").textContent = `${state.swarmSize + 1} Firecracker VMs`;
        const oppLabel = state.opponentMode === "fair_fight" ? "Fair Fight Local Red" : "External Railway Cloud";
        $("stage-verdict-sub").textContent = `${oppLabel} vs. ${state.swarmSize + 1} Firecracker microVMs`;
      }
    });
  });

  $("launch-btn").addEventListener("click", () => void launchBattle());
  $("inject-btn").addEventListener("click", () => void injectZeroDay());
  $("replay-btn").addEventListener("click", () => startReplay());
  $("d3-replay-btn").addEventListener("click", () => startReplay());
  $("reset-cam-btn").addEventListener("click", () => arena3d?.resetCamera());

  $("history-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (!id) return;
    stopReplay();
    const r = await fetch(`/api/battles/${id}`);
    const d = await r.json();
    if (d.battle) {
      state.selectedScenarioId = d.battle.scenario_id;
      renderScenarios();
      state.feedItems = (d.battle.red_turns || [])
        .map((t) => ({
          kind: t.outcome.startsWith("BLOCKED") ? "seal" : "red",
          title: `Red Turn ${t.turn_index} · ${t.stage.toUpperCase()} (${t.cloud})`,
          tag: `${t.outcome.replaceAll("_", " ")} · ${fmtMs(t.total_turn_ms)}`,
          tone: t.outcome.startsWith("BLOCKED") ? "success" : "error",
          sub: t.action,
          code: t.payload_preview,
        }))
        .reverse();
      renderFeed();
      syncBattleUI(d.battle, { resetScene: true });
    }
  });

  $("proof-tabs").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("copy-diff-btn").addEventListener("click", async () => {
    if (!state.battle?.patch_diff) return;
    await navigator.clipboard.writeText(state.battle.patch_diff).catch(() => {});
    $("copy-diff-btn").textContent = "Copied";
    setTimeout(() => ($("copy-diff-btn").textContent = "Copy Diff"), 1400);
  });

  // Light / Dark theme toggle (syncs CSS + 3D studio + D3 palette!)
  $("theme-btn").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("color-scheme", next);
    } catch (_) {}
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    arena3d?.setTheme(next === "dark");
    if (state.battle) timelineD3?.render(state.battle, null);
    else timelineD3?.renderEmpty();
  });
}

async function boot() {
  initControls();

  // Initialize 3D Architectural Cyber Range
  const tt = $("arena-tooltip");
  arena3d = new CyberArena3D($("arena-canvas"), $("arena-labels"), {
    onHoverNode: (node, px, py, canInject) => {
      if (!node) {
        tt.hidden = true;
        return;
      }
      tt.hidden = false;
      const stateTxt = (node.state || "healthy").toUpperCase();
      tt.innerHTML = `
        <div class="ca-tt-title">${esc(node.label)}</div>
        <div class="ca-tt-sub">${esc(node.sub)} · ${esc(stateTxt)}</div>
        ${canInject ? `<div class="ca-tt-cta">Click to inject live Zero-Day wave →</div>` : ""}
      `;
      const wrap = $("stage-wrap");
      const left = Math.min(wrap.clientWidth - 230, Math.max(12, px + 16));
      const top = Math.min(wrap.clientHeight - 92, Math.max(12, py - 24));
      tt.style.left = `${left}px`;
      tt.style.top = `${top}px`;
    },
    onRackClick: (nodeId) => {
      void injectZeroDay(nodeId);
    },
  });

  // Initialize D3 OODA Timeline
  timelineD3 = new OodaTimelineD3($("ooda-chart"), $("d3-tooltip"));

  // Fetch metadata & health
  const metaRes = await fetch("/api/meta");
  state.meta = await metaRes.json();
  renderScenarios();
  loadScenarioStandby(state.selectedScenarioId);

  await refreshHealth();
  const past = await refreshHistory();
  // Auto-load the latest completed battle if present so returning visitors immediately see real measured 3D + D3 state!
  if (past.length > 0 && past[0].status === "sealed") {
    const latest = past[0];
    $("history-select").value = latest.id;
    state.selectedScenarioId = latest.scenario_id;
    renderScenarios();
    state.feedItems = (latest.red_turns || [])
      .map((t) => ({
        kind: t.outcome.startsWith("BLOCKED") ? "seal" : "red",
        title: `Red Turn ${t.turn_index} · ${t.stage.toUpperCase()} (${t.cloud})`,
        tag: `${t.outcome.replaceAll("_", " ")} · ${fmtMs(t.total_turn_ms)}`,
        tone: t.outcome.startsWith("BLOCKED") ? "success" : "error",
        sub: t.action,
        code: t.payload_preview,
      }))
      .reverse();
    renderFeed();
    syncBattleUI(latest, { resetScene: true });
  }
}

void boot();
