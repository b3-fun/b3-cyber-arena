import { CyberArena3D } from "./arena3d.js";
import { OodaTimelineD3 } from "./ooda-d3.js";

const GUIDE_SEEN_KEY = "b3_cyber_arena_guide_v1";

const SHORT_SCENARIOS = {
  "fintech-payments": "FinTech Payments",
  "saas-control-plane": "Multi-Tenant SaaS",
  "ai-agent-gateway": "AI Agent Gateway",
  "supply-chain-ci": "Supply-Chain CI",
};

const SQUAD_META = [
  { id: "patchers", label: "Patch forgers" },
  { id: "hunters", label: "Threat hunters" },
  { id: "verifiers", label: "Exploit verifiers" },
  { id: "sentinels", label: "Kernel sentinels" },
];

const state = {
  meta: null,
  selectedScenarioId: "fintech-payments",
  swarmSize: 24,
  opponentMode: "railway",
  battle: null,
  selectedAgentId: null,
  es: null,
  feedItems: [],
  activeTab: "timeline",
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

function addFeed(title, tag, tone, sub, code = "") {
  state.feedItems.unshift({ title, tag, tone, sub, code });
  if (state.feedItems.length > 60) state.feedItems.pop();
  renderFeed();
}

function renderFeed() {
  $("log-count").textContent = `${state.feedItems.length} events`;
  const el = $("feed-list");
  if (!state.feedItems.length) {
    el.innerHTML = `<li class="ca-red-empty">Launch a battle to stream live Railway attack turns and B3IQ Firecracker microVM events.</li>`;
    return;
  }
  el.innerHTML = state.feedItems
    .map(
      (f) => `
      <li>
        <div style="min-width:0">
          <div class="ca-log-title">${esc(f.title)}</div>
          <div class="ca-log-sub">${esc(f.sub)}</div>
          ${f.code ? `<div class="ca-log-code">${esc(f.code)}</div>` : ""}
        </div>
        <span class="b3-pill tabular-nums" data-tone="${esc(f.tone)}">${esc(f.tag)}</span>
      </li>`,
    )
    .join("");
}

function renderScenarios() {
  if (!state.meta) return;
  const wrap = $("scenarios-list");
  wrap.innerHTML = state.meta.scenarios
    .map((s) => {
      const label = SHORT_SCENARIOS[s.id] || s.name;
      const active = s.id === state.selectedScenarioId;
      return `<button type="button" class="ca-sc-btn ${active ? "active" : ""}" data-sc="${esc(s.id)}" role="radio" aria-checked="${active}" title="${esc(s.tagline || s.name)}">${esc(label)}</button>`;
    })
    .join("");

  wrap.querySelectorAll(".ca-sc-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.battle && state.battle.status === "running") return;
      stopReplay();
      state.selectedScenarioId = btn.dataset.sc;
      renderScenarios();
      setStandbyState();
    });
  });
}

function renderSquads(agents, swarmSize) {
  const wrap = $("squad-list");
  const list = agents || [];
  const counts =
    swarmSize === 40
      ? { patchers: 14, hunters: 10, verifiers: 10, sentinels: 6 }
      : { patchers: 8, hunters: 6, verifiers: 6, sentinels: 4 };

  wrap.innerHTML = SQUAD_META.map((sq) => {
    const members = list.filter((a) => a.squad === sq.id);
    const total = members.length || counts[sq.id];
    const done = members.filter((a) => a.status === "verified" || a.status === "winner").length;
    const avgMs =
      done > 0
        ? Math.round(members.filter((a) => a.duration_ms > 0).reduce((s, a) => s + a.duration_ms, 0) / done)
        : 0;
    const winner = members.find((a) => a.status === "winner");
    const sample = winner || members.find((a) => a.status === "verified") || members.find((a) => a.status === "running");

    const pips = Array.from({ length: total }, (_, idx) => {
      const ag = members[idx];
      const st = ag?.status || "queued";
      const sel = ag && ag.id === state.selectedAgentId ? "selected" : "";
      const tip = ag
        ? `${ag.id} · ${ag.role} (${st})${ag.sandbox_id ? ` · ${ag.sandbox_id}` : ""}${ag.duration_ms ? ` · ${Math.round(ag.duration_ms)}ms` : ""}`
        : `${sq.label} VM #${idx + 1} (queued)`;
      return `<button type="button" class="ca-vm-pip ${sel}" data-agent-id="${esc(ag?.id || "")}" data-state="${st}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
    }).join("");

    const note = winner
      ? `${winner.id} sealed range · ${winner.sandbox_id || "COW VM"}`
      : sample
        ? `${sample.action || sample.role}${sample.sandbox_id ? ` · ${sample.sandbox_id.slice(0, 14)}…` : ""}`
        : "Waiting for parent snapshot fork";

    return `
      <div class="ca-squad-row">
        <div class="ca-squad-top">
          <span class="ca-squad-name">${esc(sq.label)}</span>
          <span class="ca-squad-meta tabular-nums">
            ${avgMs ? `<span>${avgMs}ms</span>` : ""}
            <strong>${done} / ${total}</strong>
          </span>
        </div>
        <div class="ca-pip-row">${pips}</div>
        <div class="ca-squad-note mono">${esc(note)}</div>
      </div>`;
  }).join("");

  wrap.querySelectorAll(".ca-vm-pip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.agentId;
      if (!id || !state.battle) return;
      const ag = (state.battle.blue_agents || []).find((a) => a.id === id);
      if (ag) selectAgent(ag, true);
    });
  });
}

function renderRedTurns(turns, battle) {
  const list = $("red-turn-list");
  const modeLabel = (battle?.opponent_mode || state.opponentMode) === "fair_fight" ? "Fair Fight Red (B3IQ)" : "External Red Team (Railway)";
  $("red-rail-title").textContent = modeLabel;
  $("red-rail-host").textContent = battle?.red_region || (state.opponentMode === "fair_fight" ? "local bus" : "railway");

  if (!turns || !turns.length) {
    list.innerHTML = `<li class="ca-red-empty">Launch a battle to watch ${state.opponentMode === "fair_fight" ? "Fair Fight Red" : "Railway"} fire 4 live HTTPS turns.</li>`;
    return;
  }

  list.innerHTML = turns
    .map((t) => {
      const blocked = t.outcome.startsWith("BLOCKED");
      const badge = t.outcome === "BLOCKED_EGRESS_RST" ? "Egress RST" : blocked ? "Blocked" : t.stage.toUpperCase();
      const tone = blocked ? "success" : "error";
      return `
        <li>
          <div class="ca-red-left">
            <span class="ca-red-stage">T${t.turn_index} · ${esc(t.stage.toUpperCase())}</span>
            <span class="ca-red-action">${esc(t.action)}</span>
          </div>
          <div class="ca-red-right">
            <span class="ca-red-ms tabular-nums">${fmtMs(t.total_turn_ms)}</span>
            <span class="b3-pill" data-tone="${tone}">${esc(badge)}</span>
          </div>
        </li>`;
    })
    .join("");
}

function selectAgent(agent, openTab = false) {
  if (!agent) return;
  state.selectedAgentId = agent.id;
  $("vm-detail-title").textContent = `${agent.id} · ${agent.role} (Wave ${agent.wave})`;
  $("vm-detail-id").textContent = agent.sandbox_id || "queued";
  $("vm-detail-id").dataset.tone = agent.status === "winner" ? "success" : agent.status === "verified" ? "brand" : "quiet";

  const lines = [
    `$ firecracker fork --from ${state.battle?.parent_sandbox_id || "sbx_parent"} --egress=deny`,
    `sandbox_id : ${agent.sandbox_id || "queued"}`,
    `squad      : ${agent.squad} (${agent.role})`,
    `status     : ${agent.status.toUpperCase()}${agent.duration_ms ? ` in ${Math.round(agent.duration_ms)}ms` : ""}`,
    "",
    `$ python3 -m unittest -q test_service.py && python3 exploit_suite.py`,
    `unit_tests : ${agent.tests_passed}/${agent.tests_total} passed`,
    `exploits   : ${agent.exploits_blocked}/${agent.exploits_total} blocked`,
    `egress_rst : ${agent.egress_rst_verified ? "VERIFIED (1.1.1.1:443 ConnectionResetError)" : "pending"}`,
    `model      : ${agent.infer_ok === false ? "Fallback" : agent.infer_model || "—"}`,
    `tokens     : ${agent.usage_reported ? `${agent.prompt_tokens} prompt / ${agent.completion_tokens} completion` : "—"}`,
    `action     : ${agent.action || "Verified containment"}`,
  ];
  $("vm-terminal-out").textContent = lines.join("\n");

  if (state.battle) renderSquads(state.battle.blue_agents, state.battle.swarm_size);
  if (openTab) switchTab("vm");
}

function renderExploits(battle) {
  const tbody = $("exploit-tbody");
  const items = battle?.exploit_matrix || [];
  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="ca-red-empty">Run a live battle to prove baseline vulnerability and patched Firecracker containment.</td></tr>`;
    return;
  }
  tbody.innerHTML = items
    .map(
      (ex) => `
      <tr>
        <td class="ca-ex-name">${esc(ex.name)}</td>
        <td class="mono">${esc(ex.mitre)}</td>
        <td><span class="b3-pill" data-tone="${ex.before === "VULNERABLE" ? "error" : "success"}">${esc(ex.before === "VULNERABLE" ? "Vulnerable" : "Blocked")}</span></td>
        <td><span class="b3-pill" data-tone="${ex.after === "BLOCKED" ? "success" : "error"}">${esc(ex.after === "BLOCKED" ? "Blocked" : "Open")}</span></td>
        <td>${esc(ex.detail)}</td>
      </tr>`,
    )
    .join("");

  const rules = battle.waf_rules || [];
  $("waf-strip").hidden = rules.length === 0;
  $("waf-rules").innerHTML = rules.map((r) => `<span class="ca-waf-chip">${esc(r)}</span>`).join("");
}

function renderDiff(diffText, battle) {
  const el = $("diff-view");
  if (!diffText) {
    el.textContent = "Waiting for winning Firecracker patch verification…";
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

function inferenceSummary(b) {
  const m = b.metrics;
  if (b.mode === "demo" && !m.usage_reported && !m.usage_unreported && !m.infer_failures) {
    return { amount: "—", note: "Simulation" };
  }
  if (m.usage_reported == null) return { amount: "—", note: "Usage unavailable" };

  const missing = [];
  if (m.infer_failures) missing.push(`${m.infer_failures} failed`);
  if (m.usage_unreported) missing.push(`${m.usage_unreported} unreported`);
  const note = missing.join(" · ") || (m.usage_reported ? "Reported tokens only" : "Awaiting usage");
  const usd = m.blue_cost_usd + m.red_cost_usd;
  const amount = usd > 0 && usd < 0.0001 ? "<$0.0001" : `$${usd.toFixed(4)}`;
  return { amount: m.usage_reported ? amount : "—", note, hasReceipts: true };
}

function renderInfra(b, usage) {
  const m = b.metrics || {};
  const calls = [...b.blue_agents, ...b.red_turns];
  const models = new Set(calls.map((c) => c.infer_model).filter(Boolean));
  const requested = new Set(calls.map((c) => c.request_model).filter(Boolean));
  const lines = [
    `Battle ID:        ${b.id} (${b.mode.toUpperCase()})`,
    `Red Team Host:    ${b.red_host} (region=${b.red_region}, replica=${b.red_replica})`,
    `Parent MicroVM:   ${b.parent_sandbox_id || "—"} (boot=${fmtMs(m.parent_boot_ms)}, egress=deny)`,
    `COW Fork Waves:   ${(b.waves || []).length} waves (avg=${fmtMs(m.cow_fork_avg_ms)}, peak_active=${m.peak_active_vms || 0})`,
    `Lifecycle Audit:  ${m.vms_spawned || 0} spawned / ${m.vms_cleaned || 0} destroyed`,
    `Est. inference:   ${usage.amount} · ${usage.note}`,
    ...(usage.hasReceipts ? [
      `Model calls:      ${m.usage_reported} with usage / ${m.usage_unreported} unreported / ${m.infer_failures} failed (fallback)`,
      `Requested:        ${[...requested].join(", ") || "—"}`,
      `Model:            ${[...models].join(", ") || "—"}`,
      ...(m.usage_reported ? [
        `Reported tokens:  Blue ${m.blue_prompt_tokens} in / ${m.blue_completion_tokens} out · Red ${m.red_prompt_tokens} in / ${m.red_completion_tokens} out`,
        "Example rates:    $0.10/M input · $0.30/M output · excludes hosting and VMs",
      ] : []),
    ] : []),
    "",
    "Wave Receipts:",
    ...(b.waves || []).map(
      (w) =>
        `  Wave ${w.wave}: ${w.count} COW VMs in ${fmtMs(w.fork_ms)} · cleaned=${w.cleaned} · ids=[${w.sandbox_ids.slice(0, 4).join(", ")}${w.sandbox_ids.length > 4 ? ", ..." : ""}]`,
    ),
  ];
  $("infra-body").textContent = lines.join("\n");
}

function setStandbyState() {
  const sc = state.meta?.scenarios?.find((x) => x.id === state.selectedScenarioId);
  $("stage-title").textContent = sc?.name || "FinTech Payments API";
  const opp = state.opponentMode === "fair_fight" ? "Fair Fight Red" : "Railway Cloud";
  $("stage-sub").textContent = `Ready · ${state.swarmSize + 1} Firecracker VMs vs. ${opp}`;
  $("stage-phase-pill").textContent = "Standby";
  $("stage-phase-pill").dataset.tone = "quiet";

  $("inject-btn").hidden = true;
  $("replay-btn").disabled = true;

  $("kpi-seal").textContent = "—";
  $("kpi-seal-sub").textContent = `${state.swarmSize + 1} Firecracker VMs`;
  $("kpi-speedup").textContent = "—";
  $("kpi-speedup-sub").textContent = "Blue vs. Red turn";
  $("kpi-blocked").textContent = "—";
  $("kpi-blocked-sub").textContent = "0 B exfiltrated";
  $("kpi-cost").textContent = "—";
  $("kpi-cost-sub").textContent = "Reported tokens only";

  $("rail-vm-pill").textContent = `0 / ${state.swarmSize + 1} VMs`;
  $("rail-vm-pill").dataset.tone = "quiet";

  renderSquads([], state.swarmSize);
  renderRedTurns([], null);
  renderExploits(null);
  arena3d?.setStandby(state.swarmSize, state.opponentMode);
  timelineD3?.renderEmpty();
}

function syncBattleUI(b) {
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
  const sealMs = b.sealed_at_ms || m.time_to_seal_ms || 0;
  const planned = b.swarm_size + 1;
  const spawned = m.vms_spawned || 0;

  // KPI strip
  $("kpi-seal").textContent = sealMs ? fmtMs(sealMs) : b.status === "running" ? "Racing…" : "—";
  $("kpi-seal-sub").textContent = spawned > planned ? `${spawned} VMs (+${spawned - planned} inject)` : `${spawned} / ${planned} Firecracker VMs`;

  $("kpi-speedup").textContent = speedup >= 1 ? `${speedup.toFixed(1)}×` : b.status === "running" ? "…" : "—";
  $("kpi-speedup-sub").textContent = liveBlueAvg && liveRedAvg ? `${fmtMs(liveBlueAvg)} vs ${fmtMs(liveRedAvg)}` : "Blue vs. Red turn";

  const blockedEx = (b.exploit_matrix || []).filter((e) => e.after === "BLOCKED").length;
  const totalEx = (b.exploit_matrix || []).length || 4;
  $("kpi-blocked").textContent = b.range_patched ? `${blockedEx} / ${totalEx}` : `0 / ${totalEx}`;
  $("kpi-blocked-sub").textContent = `${m.tests_passed || 0}/${m.tests_total || 6} tests · ${m.bytes_exfiltrated || 0} B leaked`;

  const usage = inferenceSummary(b);
  $("kpi-cost").textContent = usage.amount;
  $("kpi-cost-sub").textContent = usage.note;

  // Stage header & status pill
  $("stage-title").textContent = b.scenario_name;
  if (!state.replaying) {
    if (b.status === "sealed") {
      const stopped = redTurns.filter((t) => t.outcome.startsWith("BLOCKED")).length;
      $("stage-sub").textContent = `Sealed in ${fmtMs(sealMs)} · ${stopped}/${redTurns.length} live attack turns blocked`;
      $("stage-phase-pill").textContent = `Sealed · ${fmtMs(sealMs)}`;
      $("stage-phase-pill").dataset.tone = "success";
    } else {
      $("stage-sub").textContent = sealMs
        ? `Sealed in ${fmtMs(sealMs)} · Deflecting live Railway attack turns…`
        : `Forking ${b.swarm_size} Firecracker COW VMs in parallel waves…`;
      $("stage-phase-pill").textContent = sealMs ? "Deflecting" : "Forking VMs";
      $("stage-phase-pill").dataset.tone = "brand";
    }
  }

  $("rail-vm-pill").textContent = `${spawned} / ${planned} VMs`;
  $("rail-vm-pill").dataset.tone = b.status === "sealed" ? "success" : "brand";
  $("insp-context").textContent = b.status === "sealed"
    ? `Sealed at ${fmtMs(sealMs)} · ${redTurns.length} Red turns · ${m.vms_cleaned || 0}/${spawned} VMs cleaned`
    : "Streaming real-time Firecracker & Railway telemetry…";

  $("inject-btn").hidden = b.status !== "sealed";
  $("replay-btn").disabled = b.status !== "sealed";
  $("foot-red-host").textContent = b.red_host || "b3-cyber-redteam-production.up.railway.app";

  // Sync Right Rail Squads + Red Turns
  renderSquads(b.blue_agents, b.swarm_size);
  renderRedTurns(redTurns, b);

  // Auto-select winning patcher in VM Terminal once available
  const winner = (b.blue_agents || []).find((a) => a.status === "winner");
  if (winner && (!state.selectedAgentId || state.selectedAgentId === winner.id)) {
    selectAgent(winner, false);
  }

  // Sync 3D Optical Stage
  arena3d?.syncState({
    agents: b.blue_agents,
    swarmSize: b.swarm_size,
    rangePatched: b.range_patched,
    sealedAtMs: sealMs,
    canInject: b.status === "sealed",
    opponentMode: b.opponent_mode,
    redRegion: b.red_region,
  });

  if (!state.replaying) {
    timelineD3?.render(b, null);
  }

  renderExploits(b);
  renderDiff(b.patch_diff, b);
  renderInfra(b, usage);
}

// ── Synchronized ¼× Slow-Motion Replay (Drives 3D Optical Dome + Right Rail + D3 Playhead!) ──
function stopReplay() {
  if (!state.replaying) return;
  state.replaying = false;
  cancelAnimationFrame(state.replayRaf);
  $("replay-btn-label").textContent = "Replay ¼×";
  if (state.battle) syncBattleUI(state.battle);
}

function startReplay() {
  const b = state.battle;
  if (!b || b.status !== "sealed") return;
  if (state.replaying) {
    stopReplay();
    return;
  }

  state.replaying = true;
  $("replay-btn-label").textContent = "Stop";
  $("stage-phase-pill").dataset.tone = "brand";

  const m = b.metrics || {};
  const bootMs = m.parent_boot_ms || 15;
  const sealMs = b.sealed_at_ms || m.time_to_seal_ms || 560;

  let redCur = 0;
  const redEvents = (b.red_turns || []).map((t) => {
    const start = Number.isFinite(t.started_offset_ms) ? t.started_offset_ms : redCur;
    const end = Number.isFinite(t.finished_offset_ms) ? t.finished_offset_ms : start + Math.max(250, t.total_turn_ms || 750);
    redCur = end + 15;
    return { turn: t, start, end, fired: false };
  });

  const agentEvents = (b.blue_agents || []).map((a, idx) => {
    const start = Number.isFinite(a.started_offset_ms) ? a.started_offset_ms : bootMs + 70 + (a.wave - 1) * 320 + (idx % 8) * 10;
    const end = Number.isFinite(a.finished_offset_ms) ? a.finished_offset_ms : start + Math.max(40, a.duration_ms || 200);
    return { agent: a, start, end };
  });

  const maxEnd = Math.max(
    sealMs + 400,
    m.wall_clock_ms || 0,
    redEvents.reduce((acc, r) => Math.max(acc, r.end), 0),
    agentEvents.reduce((acc, a) => Math.max(acc, a.end), 0),
  );

  timelineD3?.render(b, 0);
  const SLOW = 4;
  const wallStart = performance.now();
  let bootFired = false;
  let lastWavePulsed = 0;

  const tick = (now) => {
    if (!state.replaying) return;
    const simMs = (now - wallStart) / SLOW;

    $("stage-phase-pill").textContent = `Replay ¼× · ${fmtMs(Math.min(simMs, maxEnd))}`;
    timelineD3?.setPlayhead(simMs);

    if (!bootFired && simMs >= bootMs) {
      bootFired = true;
      arena3d?.triggerParentBoot();
    }

    const simAgents = agentEvents.map(({ agent, start, end }) => {
      if (simMs < start) return { ...agent, status: "queued" };
      if (simMs < end) {
        if (agent.wave > lastWavePulsed) {
          lastWavePulsed = agent.wave;
          arena3d?.triggerWavePulse();
        }
        return { ...agent, status: "running" };
      }
      return agent;
    });

    const simRed = redEvents.filter((e) => simMs >= e.end).map((e) => e.turn);
    renderSquads(simAgents, b.swarm_size);
    renderRedTurns(simRed, b);

    arena3d?.syncState({
      agents: simAgents,
      swarmSize: b.swarm_size,
      rangePatched: simMs >= sealMs,
      sealedAtMs: simMs >= sealMs ? sealMs : null,
      canInject: false,
      opponentMode: b.opponent_mode,
      redRegion: b.red_region,
    });

    for (const ev of redEvents) {
      const fireAt = Math.max(60, ev.end - 180);
      if (!ev.fired && simMs >= fireAt) {
        ev.fired = true;
        arena3d?.fireAttackBeam(ev.turn.outcome, ev.turn.stage);
      }
    }

    if (simMs >= maxEnd + 240) {
      stopReplay();
      return;
    }
    state.replayRaf = requestAnimationFrame(tick);
  };

  state.replayRaf = requestAnimationFrame(tick);
}

// ── Live API & SSE Streaming ────────────────────────────────────────────────
function connectSSE(battleId) {
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  const es = new EventSource(`/api/battles/${battleId}/events`);
  state.es = es;

  es.addEventListener("snapshot", (ev) => {
    const { battle } = JSON.parse(ev.data);
    syncBattleUI(battle);
  });

  es.addEventListener("parent_booted", (ev) => {
    const d = JSON.parse(ev.data);
    arena3d?.triggerParentBoot();
    addFeed("Parent Firecracker VM booted", fmtMs(d.boot_ms), "brand", "Warm forkable snapshot ready (egress: deny)", d.sandbox_id);
    if (state.battle) {
      state.battle.parent_sandbox_id = d.sandbox_id;
      state.battle.metrics.parent_boot_ms = d.boot_ms;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("baseline_proved", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed("Baseline exploit & egress lock proved", "egress: deny", "brand", `Unpatched service failed exploit suite; outbound socket reset (${d.egress_reason})`);
    if (state.battle) {
      state.battle.exploit_matrix = d.exploit_matrix;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("wave_forked", (ev) => {
    const d = JSON.parse(ev.data);
    arena3d?.triggerWavePulse();
    addFeed(`COW fork wave ${d.wave} (${d.count} VMs)`, fmtMs(d.fork_ms), "brand", `Cloned ${d.count} isolated sandboxes from parent snapshot`, (d.sandbox_ids || []).slice(0, 3).join(", "));
    if (state.battle) {
      state.battle.metrics.vms_spawned = d.vms_spawned || state.battle.metrics.vms_spawned + d.count;
      for (const a of state.battle.blue_agents || []) {
        if (a.wave === d.wave && a.status === "queued") a.status = "running";
      }
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("blue_agent", (ev) => {
    const { agent, metrics } = JSON.parse(ev.data);
    if (!state.battle) return;
    if (metrics) state.battle.metrics = metrics;
    state.battle.blue_agents[agent.index] = agent;
    syncBattleUI(state.battle);
  });

  es.addEventListener("range_sealed", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed(`Range sealed by ${d.winning_agent_id}`, fmtMs(d.time_to_seal_ms), "success", "6/6 Python tests passed · 4/4 exploits blocked · live patch applied", d.sandbox_id);
    if (state.battle) {
      state.battle.range_patched = true;
      state.battle.sealed_at_ms = d.time_to_seal_ms;
      state.battle.winning_agent_id = d.winning_agent_id;
      state.battle.patch_diff = d.patch_diff;
      state.battle.exploit_matrix = d.exploit_matrix;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("red_turn", (ev) => {
    const { turn, metrics } = JSON.parse(ev.data);
    arena3d?.fireAttackBeam(turn.outcome, turn.stage);
    const blocked = turn.outcome.startsWith("BLOCKED");
    addFeed(
      `Red turn ${turn.turn_index} · ${turn.stage.toUpperCase()} (${turn.cloud})`,
      `${turn.outcome.replaceAll("_", " ")} · ${fmtMs(turn.total_turn_ms)}`,
      blocked ? "success" : "error",
      `${turn.action} (LLM ${fmtMs(turn.llm_ms)} · WAN ${fmtMs(turn.network_rtt_ms)})`,
      turn.payload_preview,
    );
    if (state.battle) {
      if (metrics) state.battle.metrics = metrics;
      state.battle.red_turns.push(turn);
      syncBattleUI(state.battle);
    }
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
      addFeed("Battle error", "ERROR", "error", d.message || "Unexpected error");
      setLaunchBusy(false);
    }
  });
}

function setLaunchBusy(busy) {
  const btn = $("launch-btn");
  btn.disabled = busy;
  $("launch-btn-label").textContent = busy ? "Battle live…" : "Launch battle";
}

async function launchBattle() {
  stopReplay();
  setLaunchBusy(true);
  state.feedItems = [];
  state.selectedAgentId = null;
  renderFeed();
  $("inject-btn").hidden = true;
  $("replay-btn").disabled = true;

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
    syncBattleUI(data.battle);
    connectSSE(data.battle.id);
  } catch (err) {
    addFeed("Launch failed", "ERROR", "error", err instanceof Error ? err.message : String(err));
    setLaunchBusy(false);
  }
}

async function injectZeroDay() {
  if (!state.battle || state.battle.status !== "sealed") return;
  const btn = $("inject-btn");
  btn.disabled = true;
  const span = btn.querySelector("span");
  if (span) span.textContent = "Firing…";
  try {
    const resp = await fetch(`/api/battles/${state.battle.id}/inject`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target_node: state.battle.target_node }),
    });
    const data = await resp.json();
    if (data.battle) {
      const latestTurn = data.battle.red_turns[data.battle.red_turns.length - 1];
      if (latestTurn) {
        arena3d?.fireAttackBeam(latestTurn.outcome, latestTurn.stage);
        addFeed(
          `Zero-day #${data.battle.inject_count} deflected`,
          `${latestTurn.outcome.replaceAll("_", " ")} · ${fmtMs(latestTurn.total_turn_ms)}`,
          "success",
          `${latestTurn.action} · verified in fresh Firecracker VM`,
          latestTurn.payload_preview,
        );
      }
      syncBattleUI(data.battle);
    }
  } finally {
    btn.disabled = false;
    if (span) span.textContent = "Inject zero-day";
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

async function loadBattleById(id) {
  stopReplay();
  $("history-menu").open = false;
  const r = await fetch(`/api/battles/${id}`);
  const d = await r.json();
  if (d.battle) {
    state.selectedScenarioId = d.battle.scenario_id;
    renderScenarios();
    state.feedItems = (d.battle.red_turns || [])
      .map((t) => ({
        title: `Red turn ${t.turn_index} · ${t.stage.toUpperCase()} (${t.cloud})`,
        tag: `${t.outcome.replaceAll("_", " ")} · ${fmtMs(t.total_turn_ms)}`,
        tone: t.outcome.startsWith("BLOCKED") ? "success" : "error",
        sub: t.action,
        code: t.payload_preview,
      }))
      .reverse();
    renderFeed();
    syncBattleUI(d.battle);
  }
}

async function refreshHistory() {
  try {
    const r = await fetch("/api/battles");
    const d = await r.json();
    const battles = d.battles || [];
    $("history-count").textContent = String(battles.length);
    const panel = $("history-list");
    if (!battles.length) {
      panel.innerHTML = `<div class="ca-menu-empty">No completed runs yet</div>`;
      return battles;
    }
    panel.innerHTML = battles
      .map((b) => {
        const seal = b.sealed_at_ms ? fmtMs(b.sealed_at_ms) : b.status;
        const name = SHORT_SCENARIOS[b.scenario_id] || b.scenario_name;
        return `<button type="button" class="b3-menu-item ca-run-item" data-run-id="${esc(b.id)}"><span>${esc(name)}</span><span class="ca-run-meta">${b.swarm_size} VMs · ${esc(seal)}</span></button>`;
      })
      .join("");
    panel.querySelectorAll("[data-run-id]").forEach((btn) => {
      btn.addEventListener("click", () => void loadBattleById(btn.dataset.runId));
    });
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
  ["timeline", "exploits", "vm", "diff", "receipts"].forEach((id) => {
    $(`pane-${id}`).hidden = id !== tabId;
  });
  if (tabId === "timeline" && state.battle) {
    timelineD3?.render(state.battle, null);
  }
}

function openGuide() {
  const dlg = $("guide-modal");
  if (!dlg.open) {
    dlg.showModal();
    dlg.focus({ preventScroll: true });
  }
}

function closeGuide(markSeen = true) {
  const dlg = $("guide-modal");
  if (dlg.open) dlg.close();
  if (markSeen) {
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch (_) {}
  }
}

function initControls() {
  $("opponent-seg").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.opponentMode = btn.dataset.opponent;
      $("opponent-seg").querySelectorAll("button").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      arena3d?.setOpponentMode(state.opponentMode);
      if (!state.battle) setStandbyState();
    });
  });

  $("scale-seg").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.swarmSize = Number(btn.dataset.scale);
      $("scale-seg").querySelectorAll("button").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      if (!state.battle) setStandbyState();
    });
  });

  $("launch-btn").addEventListener("click", () => void launchBattle());
  $("inject-btn").addEventListener("click", () => void injectZeroDay());
  $("replay-btn").addEventListener("click", () => startReplay());
  $("guide-btn").addEventListener("click", () => openGuide());
  $("guide-close-btn").addEventListener("click", () => closeGuide(true));
  $("guide-explore-btn").addEventListener("click", () => closeGuide(true));
  $("guide-launch-btn").addEventListener("click", () => {
    closeGuide(true);
    void launchBattle();
  });

  // Dismiss modal on outside backdrop click
  $("guide-modal").addEventListener("click", (e) => {
    if (e.target === $("guide-modal")) closeGuide(true);
  });

  // Close Runs menu on outside click
  document.addEventListener("click", (e) => {
    const menu = $("history-menu");
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });

  $("proof-tabs").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("copy-diff-btn").addEventListener("click", async () => {
    if (!state.battle?.patch_diff) return;
    await navigator.clipboard.writeText(state.battle.patch_diff).catch(() => {});
    $("copy-diff-btn").textContent = "Copied";
    setTimeout(() => ($("copy-diff-btn").textContent = "Copy diff"), 1400);
  });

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

  const tt = $("arena-tooltip");
  arena3d = new CyberArena3D($("arena-canvas"), $("leader-svg"), $("leader-labels"), {
    onHoverDome: (over, px, py, canInject) => {
      if (!over) {
        tt.hidden = true;
        return;
      }
      tt.hidden = false;
      const b = state.battle;
      const name = b?.scenario_name || state.meta?.scenarios?.find((x) => x.id === state.selectedScenarioId)?.name || "B3IQ Workcell";
      const sub = b?.sealed_at_ms
        ? `Sealed in ${fmtMs(b.sealed_at_ms)} · ${b.swarm_size + 1} Firecracker VMs · egress: deny`
        : `${state.swarmSize + 1} isolated Firecracker microVMs · egress: deny`;
      tt.innerHTML = `
        <div class="tt-head">${esc(name)}</div>
        <div class="tt-meta">${esc(sub)}</div>
        ${canInject ? `<div class="tt-cta">Click dome to fire live Railway zero-day</div>` : ""}
      `;
      const wrap = $("stage-wrap");
      tt.style.left = `${Math.min(wrap.clientWidth - 250, Math.max(12, px + 16))}px`;
      tt.style.top = `${Math.min(wrap.clientHeight - 92, Math.max(12, py - 24))}px`;
    },
    onDomeClick: () => {
      void injectZeroDay();
    },
  });

  timelineD3 = new OodaTimelineD3($("ooda-chart"), $("d3-tooltip"), (ag) => selectAgent(ag, true));

  const metaRes = await fetch("/api/meta");
  state.meta = await metaRes.json();
  renderScenarios();
  setStandbyState();

  await refreshHealth();
  const past = await refreshHistory();
  if (past.length > 0 && past[0].status === "sealed") {
    await loadBattleById(past[0].id);
  }

  // Show clean B3IQ walkthrough dialog once on first visit
  let seen = false;
  try {
    seen = localStorage.getItem(GUIDE_SEEN_KEY) === "1";
  } catch (_) {}
  if (!seen) {
    openGuide();
  }
}

void boot();
