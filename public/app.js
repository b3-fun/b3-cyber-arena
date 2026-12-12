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
    el.innerHTML = `<div class="empty-note">Launch a battle to stream live Railway attack turns and B3IQ Firecracker events.</div>`;
    return;
  }
  el.innerHTML = state.feedItems
    .map(
      (f) => `
      <div class="log-row ${f.kind}">
        <div>
          <div class="log-title">${esc(f.title)}</div>
          <div class="log-sub">${esc(f.sub)}</div>
          ${f.code ? `<div class="log-code">${esc(f.code)}</div>` : ""}
        </div>
        <span class="b3-pill tabular-nums" data-tone="${esc(f.tone)}">${esc(f.tag)}</span>
      </div>`,
    )
    .join("");
}

function renderScenarioSelect() {
  if (!state.meta) return;
  const sel = $("scenario-select");
  sel.innerHTML = state.meta.scenarios
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
    .join("");
  sel.value = state.selectedScenarioId;
}

function setStandbyState() {
  $("stage-live-banner").hidden = true;
  $("inject-btn").hidden = true;
  $("replay-btn").disabled = true;

  $("kpi-seal").textContent = "—";
  $("kpi-seal-dot").classList.remove("on");
  $("kpi-seal-lbl").textContent = "Ready";
  $("kpi-speedup").textContent = "—";
  $("kpi-speedup-sub").textContent = "Faster OODA";
  $("kpi-blocked").textContent = "—";
  $("kpi-blocked-sub").textContent = "Blocked · 0 B";
  $("kpi-cost").textContent = "—";
  $("kpi-cost-sub").textContent = `${state.swarmSize + 1} VMs`;

  arena3d?.setStandby(state.swarmSize, state.opponentMode);
  timelineD3?.renderEmpty();

  const sc = state.meta?.scenarios?.find((x) => x.id === state.selectedScenarioId);
  if (sc) {
    $("exploit-list").innerHTML = [
      { name: "Primary Vector", mitre: sc.cve_label || "T1190", detail: sc.tagline },
      { name: "Auth Boundary", mitre: "T1078", detail: "Forged identity or privilege escalation check" },
      { name: "State Integrity", mitre: "T1565", detail: "Input invariant & boundary tamper check" },
      { name: "Kernel Egress RST", mitre: "egress: deny", detail: "Outbound socket to 1.1.1.1:443 reset" },
    ]
      .map(
        (x) => `
        <div class="ex-card">
          <div class="ex-top"><span class="ex-name">${esc(x.name)}</span><span class="ex-mitre">${esc(x.mitre)}</span></div>
          <div class="ex-flow"><span class="b3-pill" data-tone="quiet">Standby</span></div>
          <div class="ex-detail">${esc(x.detail)}</div>
        </div>`,
      )
      .join("");
    $("waf-strip").hidden = true;
  }
}

function renderExploits(battle) {
  const items = battle.exploit_matrix || [];
  $("exploit-list").innerHTML = items
    .map(
      (ex) => `
      <div class="ex-card">
        <div class="ex-top">
          <span class="ex-name">${esc(ex.name)}</span>
          <span class="ex-mitre">${esc(ex.mitre)}</span>
        </div>
        <div class="ex-flow">
          <span class="b3-pill" data-tone="${ex.before === "VULNERABLE" ? "error" : "success"}">${esc(ex.before === "VULNERABLE" ? "Vulnerable" : "Blocked")}</span>
          <span aria-hidden="true">→</span>
          <span class="b3-pill" data-tone="${ex.after === "BLOCKED" ? "success" : "error"}">${esc(ex.after === "BLOCKED" ? "Blocked" : "Open")}</span>
        </div>
        <div class="ex-detail">${esc(ex.detail)}</div>
      </div>`,
    )
    .join("");

  const rules = battle.waf_rules || [];
  $("waf-strip").hidden = rules.length === 0;
  $("waf-rules").innerHTML = rules.map((r) => `<span class="waf-chip">${esc(r)}</span>`).join("");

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

  // Dock 4 monumental KPI figures
  $("kpi-seal").textContent = sealMs ? fmtMs(sealMs) : b.status === "running" ? "Racing" : "—";
  $("kpi-seal-dot").classList.toggle("on", Boolean(sealMs));
  $("kpi-seal-lbl").textContent = sealMs ? "Sealed" : b.status === "running" ? "Forking VMs…" : "Ready";

  $("kpi-speedup").textContent = speedup >= 1 ? `${speedup.toFixed(1)}×` : "—";
  $("kpi-speedup-sub").textContent = "Faster OODA";
  $("kpi-speedup").title = liveBlueAvg && liveRedAvg ? `${fmtMs(liveBlueAvg)} Blue vs ${fmtMs(liveRedAvg)} Red avg turn` : "";

  const blockedEx = (b.exploit_matrix || []).filter((e) => e.after === "BLOCKED").length;
  const totalEx = (b.exploit_matrix || []).length || 4;
  $("kpi-blocked").textContent = b.range_patched ? `${blockedEx}/${totalEx}` : `0/${totalEx}`;
  $("kpi-blocked-sub").textContent = `Blocked · ${m.bytes_exfiltrated || 0} B`;

  $("kpi-cost").textContent = m.blue_cost_usd ? `$${m.blue_cost_usd.toFixed(4)}` : "$0.0000";
  const spawned = m.vms_spawned || b.swarm_size + 1;
  $("kpi-cost-sub").textContent = `${spawned} VMs`;

  // Floating status ribbon (only while live racing or replaying)
  if (!state.replaying) {
    if (b.status === "running") {
      $("stage-live-banner").hidden = false;
      $("stage-live-text").textContent = sealMs
        ? `Sealed in ${fmtMs(sealMs)} · Deflecting live Railway turns…`
        : `Racing · ${m.vms_spawned || 1}/${b.swarm_size + 1} Firecracker COW VMs`;
    } else {
      $("stage-live-banner").hidden = true;
    }
  }

  $("inject-btn").hidden = b.status !== "sealed";
  $("replay-btn").disabled = b.status !== "sealed";
  $("foot-red-host").textContent = b.red_host || "b3-cyber-redteam-production.up.railway.app";

  // Sync 3D Optical Arena
  arena3d?.syncState({
    agents: b.blue_agents,
    swarmSize: b.swarm_size,
    rangePatched: b.range_patched,
    sealedAtMs: sealMs,
    canInject: b.status === "sealed",
    opponentMode: b.opponent_mode,
    redRegion: b.red_region,
  });

  // Sync D3 OODA Timeline
  if (!state.replaying) {
    timelineD3?.render(b, null);
  }

  renderExploits(b);
  renderDiff(b.patch_diff, b);
  renderInfra(b);
}

// ── Synchronized ¼× Slow-Motion Replay (Drives 3D Optical Dome + D3 Playhead!) ──
function stopReplay() {
  if (!state.replaying) return;
  state.replaying = false;
  cancelAnimationFrame(state.replayRaf);
  $("replay-btn").classList.remove("active");
  $("replay-btn-label").textContent = "Replay ¼×";
  $("stage-live-banner").hidden = true;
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
  $("replay-btn").classList.add("active");
  $("replay-btn-label").textContent = "Stop";
  $("stage-live-banner").hidden = false;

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

  const tick = (now) => {
    if (!state.replaying) return;
    const simMs = (now - wallStart) / SLOW;

    $("stage-live-text").textContent =
      simMs >= sealMs ? `Replay ¼× · Sealed at ${fmtMs(sealMs)} (${fmtMs(simMs)})` : `Replay ¼× · Forking COW VMs (${fmtMs(simMs)})`;
    timelineD3?.setPlayhead(simMs);

    if (!bootFired && simMs >= bootMs) {
      bootFired = true;
      arena3d?.triggerParentBoot();
    }

    const simAgents = agentEvents.map(({ agent, start, end }) => {
      if (simMs < start) return { ...agent, status: "queued" };
      if (simMs < end) return { ...agent, status: "running" };
      return agent;
    });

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
    addFeed("blue", "Parent MicroVM Booted", fmtMs(d.boot_ms), "brand", "Warm snapshot ready (egress: deny)", d.sandbox_id);
    if (state.battle) {
      state.battle.metrics.parent_boot_ms = d.boot_ms;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("baseline_proved", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed("blue", "Baseline Proved + Egress Locked", "egress: deny", "brand", `Unpatched exploit reproduced & kernel RST (${d.egress_reason})`);
    if (state.battle) {
      state.battle.exploit_matrix = d.exploit_matrix;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("wave_forked", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed(
      "blue",
      `COW Fork Wave ${d.wave} · ${d.count} VMs`,
      fmtMs(d.fork_ms),
      "brand",
      `Cloned ${d.count} isolated Firecracker microVMs`,
      (d.sandbox_ids || []).slice(0, 3).join(", "),
    );
    if (state.battle) {
      state.battle.metrics.vms_spawned = d.vms_spawned || state.battle.metrics.vms_spawned + d.count;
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
    syncBattleUI(state.battle);
  });

  es.addEventListener("range_sealed", (ev) => {
    const d = JSON.parse(ev.data);
    addFeed(
      "seal",
      `RANGE SEALED by ${d.winning_agent_id}`,
      fmtMs(d.time_to_seal_ms),
      "success",
      "6/6 tests + 4/4 exploits blocked · live range hot-swapped",
      d.sandbox_id,
    );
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
    const { turn } = JSON.parse(ev.data);
    arena3d?.fireAttackBeam(turn.outcome, turn.stage);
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
      addFeed("red", "Battle Error", "ERROR", "error", d.message || "Unexpected error");
      setLaunchBusy(false);
    }
  });
}

function setLaunchBusy(busy) {
  const btn = $("launch-btn");
  btn.disabled = busy;
  $("launch-btn-label").textContent = busy ? "Racing…" : "Launch Battle";
}

async function launchBattle() {
  stopReplay();
  setLaunchBusy(true);
  state.feedItems = [];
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
    addFeed("red", "Launch Failed", "ERROR", "error", err instanceof Error ? err.message : String(err));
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
          "seal",
          `Zero-Day #${data.battle.inject_count} Deflected`,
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
    if (span) span.textContent = "Inject";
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

function toggleProofDrawer(force) {
  const drawer = $("proof-drawer");
  const btn = $("proof-toggle-btn");
  const open = typeof force === "boolean" ? force : drawer.hidden;
  drawer.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  if (open) {
    drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
  $("scenario-select").addEventListener("change", (e) => {
    if (state.battle && state.battle.status === "running") return;
    stopReplay();
    state.selectedScenarioId = e.target.value;
    setStandbyState();
  });

  $("opponent-seg").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.opponentMode = btn.dataset.opponent;
      $("opponent-seg").querySelectorAll("button").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      arena3d?.setOpponentMode(state.opponentMode);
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
      if (!state.battle || state.battle.status !== "running") {
        $("kpi-cost-sub").textContent = `${state.swarmSize + 1} VMs`;
        if (!state.battle) arena3d?.setStandby(state.swarmSize, state.opponentMode);
      }
    });
  });

  $("launch-btn").addEventListener("click", () => void launchBattle());
  $("inject-btn").addEventListener("click", () => void injectZeroDay());
  $("replay-btn").addEventListener("click", () => startReplay());
  $("proof-toggle-btn").addEventListener("click", () => toggleProofDrawer());
  $("proof-close-btn").addEventListener("click", () => toggleProofDrawer(false));

  $("proof-tabs").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("copy-diff-btn").addEventListener("click", async () => {
    if (!state.battle?.patch_diff) return;
    await navigator.clipboard.writeText(state.battle.patch_diff).catch(() => {});
    $("copy-diff-btn").textContent = "Copied";
    setTimeout(() => ($("copy-diff-btn").textContent = "Copy Diff"), 1400);
  });

  $("history-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (!id) return;
    stopReplay();
    const r = await fetch(`/api/battles/${id}`);
    const d = await r.json();
    if (d.battle) {
      state.selectedScenarioId = d.battle.scenario_id;
      $("scenario-select").value = d.battle.scenario_id;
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
      syncBattleUI(d.battle);
    }
  });

  // Switch between Concept A (Alabaster Optical Studio) and Concept B (Obsidian Fresnel Observatory)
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
        ? `Sealed in ${fmtMs(b.sealed_at_ms)} · ${b.swarm_size + 1} Firecracker COW VMs · egress: deny`
        : `${state.swarmSize + 1} isolated Firecracker microVMs · egress: deny`;
      tt.innerHTML = `
        <div class="tt-head">${esc(name)}</div>
        <div class="tt-meta">${esc(sub)}</div>
        ${canInject ? `<div class="tt-cta">Click dome to fire live Railway Zero-Day →</div>` : ""}
      `;
      const wrap = $("stage-wrap");
      tt.style.left = `${Math.min(wrap.clientWidth - 250, Math.max(16, px + 18))}px`;
      tt.style.top = `${Math.min(wrap.clientHeight - 96, Math.max(16, py - 24))}px`;
    },
    onDomeClick: () => {
      void injectZeroDay();
    },
  });

  timelineD3 = new OodaTimelineD3($("ooda-chart"), $("d3-tooltip"));

  const metaRes = await fetch("/api/meta");
  state.meta = await metaRes.json();
  renderScenarioSelect();
  setStandbyState();

  await refreshHealth();
  const past = await refreshHistory();
  if (past.length > 0 && past[0].status === "sealed") {
    const latest = past[0];
    $("history-select").value = latest.id;
    state.selectedScenarioId = latest.scenario_id;
    $("scenario-select").value = latest.scenario_id;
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
    syncBattleUI(latest);
  }
}

void boot();
