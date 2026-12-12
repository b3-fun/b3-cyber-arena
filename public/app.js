const state = {
  meta: null,
  selectedScenarioId: "fintech-payments",
  swarmSize: 24,
  opponentMode: "railway",
  battle: null,
  es: null,
  feedItems: [],
};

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

function addFeed(kind, title, tag, tagCls, sub, code = "") {
  state.feedItems.unshift({ kind, title, tag, tagCls, sub, code });
  if (state.feedItems.length > 40) state.feedItems.pop();
  renderFeed();
}

function renderFeed() {
  const el = $("feed-list");
  if (!state.feedItems.length) {
    el.innerHTML = `<div class="empty-msg">Launch a battle to watch Railway's Red Team race B3IQ's Firecracker Blue Swarm live.</div>`;
    return;
  }
  el.innerHTML = state.feedItems
    .map(
      (f) => `
      <div class="feed-item ${f.kind}">
        <div class="fi-top">
          <span class="fi-title">${esc(f.title)}</span>
          <span class="fi-tag ${f.tagCls}">${esc(f.tag)}</span>
        </div>
        <div class="fi-sub">${esc(f.sub)}</div>
        ${f.code ? `<div class="fi-code">${esc(f.code)}</div>` : ""}
      </div>`,
    )
    .join("");
}

function renderScenarios() {
  if (!state.meta) return;
  const wrap = $("scenarios-list");
  wrap.innerHTML = state.meta.scenarios
    .map(
      (s) => `
      <button class="sc-chip ${s.id === state.selectedScenarioId ? "active" : ""}" data-sc="${s.id}">
        <span class="sc-chip-name">${esc(s.name)}</span>
        <span class="sc-chip-badge">${esc(s.badge)}</span>
      </button>`,
    )
    .join("");

  wrap.querySelectorAll(".sc-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedScenarioId = btn.dataset.sc;
      renderScenarios();
      if (!state.battle || state.battle.status !== "running") {
        const sc = state.meta.scenarios.find((x) => x.id === state.selectedScenarioId);
        if (sc) {
          $("topo-title").textContent = `${sc.name} — Live Cyber Range`;
          $("topo-sub").textContent = sc.tagline;
          renderTopology({
            nodes: sc.nodes.map((n) => ({ ...n, state: "healthy" })),
            edges: sc.edges,
            target_node: sc.target_node,
            red_turns: [],
            blue_agents: [],
            status: "standby",
            opponent_mode: state.opponentMode,
          });
        }
      }
    });
  });
}

function renderTopology(b) {
  const svg = $("topo-svg");
  if (!b || !b.nodes) return;

  const nodeMap = new Map(b.nodes.map((n) => [n.id, n]));
  const targetNode = nodeMap.get(b.target_node) || b.nodes[2];
  const lastRed = b.red_turns && b.red_turns.length ? b.red_turns[b.red_turns.length - 1] : null;
  const activeAttackNode = lastRed ? nodeMap.get(lastRed.target_node) || targetNode : targetNode;
  const isAttacking = b.status === "running" || (lastRed && !b.range_patched);
  const redLabel = b.opponent_mode === "fair_fight" ? "B3IQ Local Red" : "Railway Red Team";
  const redSub = b.opponent_mode === "fair_fight" ? "Equal-Speed Mode" : "External Cloud WAN";

  // External Red Team origin box on far left
  const redOriginX = 20;
  const redOriginY = 264;

  const edgesSvg = b.edges
    .map((e) => {
      const a = nodeMap.get(e.from);
      const z = nodeMap.get(e.to);
      if (!a || !z) return "";
      const sealed = a.state === "sealed" && z.state === "sealed";
      const stroke = sealed ? "rgba(16,185,129,0.45)" : "rgba(146,152,168,0.28)";
      return `<line x1="${a.x}" y1="${a.y}" x2="${z.x}" y2="${z.y}" stroke="${stroke}" stroke-width="1.8" />`;
    })
    .join("");

  // Attack beam from External Cloud into active target
  const beamBlocked = b.range_patched || (lastRed && lastRed.outcome.startsWith("BLOCKED"));
  const beamColor = beamBlocked ? "#10b981" : "#f43f5e";
  const beamSvg =
    b.status !== "standby" && activeAttackNode
      ? `<path d="M ${redOriginX + 132} ${redOriginY + 26} Q 190 290 ${activeAttackNode.x - 66} ${activeAttackNode.y + 8}"
          fill="none" stroke="${beamColor}" stroke-width="2.4" class="${beamBlocked ? "" : "attack-beam"}"
          stroke-dasharray="${beamBlocked ? "4 5" : "7 7"}" opacity="0.92" />`
      : "";

  // Live Firecracker COW Defense Ring radiating around the target service!
  const agents = b.blue_agents || [];
  let cowRingSvg = "";
  if (agents.length > 0 && targetNode) {
    const rX = 106;
    const rY = 56;
    const ringGlow = b.range_patched ? "rgba(16,185,129,0.22)" : "rgba(48,106,255,0.24)";
    cowRingSvg += `<ellipse cx="${targetNode.x}" cy="${targetNode.y}" rx="${rX}" ry="${rY}" fill="none" stroke="${ringGlow}" stroke-width="1.5" stroke-dasharray="3 4" />`;
    cowRingSvg += agents
      .map((ag, i) => {
        const ang = (i / agents.length) * Math.PI * 2 - Math.PI / 2;
        const cx = targetNode.x + Math.cos(ang) * rX;
        const cy = targetNode.y + Math.sin(ang) * rY;
        const fill =
          ag.status === "winner"
            ? "#34d399"
            : ag.status === "verified"
              ? "#10b981"
              : ag.status === "running"
                ? "#306aff"
                : "rgba(146,152,168,0.28)";
        const rad = ag.status === "winner" ? 5.2 : ag.status === "verified" || ag.status === "running" ? 3.8 : 2.6;
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rad}" fill="${fill}" />`;
      })
      .join("");
  }

  const nodeColor = (st) => {
    if (st === "sealed") return { stroke: "#10b981", badge: "SEALED", badgeFill: "rgba(16,185,129,0.18)", badgeTxt: "#34d399" };
    if (st === "defending") return { stroke: "#306aff", badge: "FORKING", badgeFill: "rgba(48,106,255,0.22)", badgeTxt: "#6ba1ff" };
    if (st === "compromised") return { stroke: "#f43f5e", badge: "FOOTHOLD", badgeFill: "rgba(244,63,94,0.22)", badgeTxt: "#fb7185" };
    if (st === "probed") return { stroke: "#f59e0b", badge: "PROBED", badgeFill: "rgba(245,158,11,0.20)", badgeTxt: "#fbbf24" };
    return { stroke: "#32384a", badge: "ONLINE", badgeFill: "rgba(146,152,168,0.12)", badgeTxt: "#9298a8" };
  };

  const nodesSvg = b.nodes
    .map((n) => {
      const c = nodeColor(n.state);
      const clickable = b.status === "sealed" ? 'style="cursor:pointer" class="topo-node-btn"' : "";
      return `
        <g data-node="${n.id}" ${clickable}>
          <rect x="${n.x - 80}" y="${n.y - 34}" width="160" height="68" rx="11"
            fill="var(--surface)" stroke="${c.stroke}" stroke-width="${n.target ? "2.2" : "1.5"}" />
          <rect x="${n.x - 68}" y="${n.y - 25}" width="58" height="15" rx="4" fill="${c.badgeFill}" />
          <text x="${n.x - 39}" y="${n.y - 14.5}" text-anchor="middle" font-family="Geist Mono,monospace" font-size="8.5" font-weight="600" fill="${c.badgeTxt}">${c.badge}</text>
          <text x="${n.x - 68}" y="${n.y + 5}" font-family="Manrope,sans-serif" font-size="12.5" font-weight="700" fill="var(--text)">${esc(n.label)}</text>
          <text x="${n.x - 68}" y="${n.y + 22}" font-family="Geist Mono,monospace" font-size="10" fill="var(--muted)">${esc(n.sub)}</text>
        </g>`;
    })
    .join("");

  svg.innerHTML = `
    <defs>
      <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="0.9" fill="rgba(146,152,168,0.14)" />
      </pattern>
    </defs>
    <rect width="740" height="400" rx="10" fill="url(#grid)" />

    <!-- B3IQ Isolation Perimeter Box -->
    <rect x="172" y="20" width="548" height="362" rx="14" fill="none" stroke="rgba(48,106,255,0.28)" stroke-width="1.3" stroke-dasharray="5 5" />
    <text x="188" y="40" font-family="Geist Mono,monospace" font-size="10.5" font-weight="600" fill="var(--blue-hi)">B3IQ ISOLATED WORKCELL · FIRECRACKER MICROVMS (egress: deny)</text>

    <!-- External Red Team Origin -->
    <g>
      <rect x="${redOriginX}" y="${redOriginY}" width="134" height="58" rx="10"
        fill="rgba(244,63,94,0.10)" stroke="#f43f5e" stroke-width="1.6" />
      <text x="${redOriginX + 12}" y="${redOriginY + 23}" font-family="Manrope,sans-serif" font-size="12" font-weight="700" fill="#fb7185">${esc(redLabel)}</text>
      <text x="${redOriginX + 12}" y="${redOriginY + 41}" font-family="Geist Mono,monospace" font-size="9.5" fill="var(--muted)">${esc(redSub)}</text>
    </g>

    ${edgesSvg}
    ${beamSvg}
    ${cowRingSvg}
    ${nodesSvg}
  `;

  svg.querySelectorAll(".topo-node-btn").forEach((g) => {
    g.addEventListener("click", () => {
      if (state.battle && state.battle.status === "sealed") {
        void injectZeroDay(g.dataset.node);
      }
    });
  });
}

function renderVmGrid(agents) {
  const grid = $("vm-grid");
  if (!agents || !agents.length) {
    grid.innerHTML = "";
    return;
  }
  grid.innerHTML = agents
    .map((a) => {
      const tag = a.status === "winner" ? "★ WIN" : a.duration_ms ? `${Math.round(a.duration_ms)}ms` : `W${a.wave}`;
      return `
        <div class="vm-tile ${a.status}" title="${esc(`${a.id} · ${a.role} (${a.squad})\n${a.action}\nVM: ${a.sandbox_id || "queued"}`)}">
          <div class="vm-id">${esc(a.id)}</div>
          <div class="vm-ms">${esc(tag)}</div>
        </div>`;
    })
    .join("");
}

function renderExploits(battle) {
  const list = $("exploit-list");
  list.innerHTML = (battle.exploit_matrix || [])
    .map(
      (ex) => `
      <div class="ex-row">
        <div>
          <div class="ex-name">${esc(ex.name)} <span class="muted mono">${esc(ex.mitre)}</span></div>
          <div class="ex-det">${esc(ex.detail)}</div>
        </div>
        <span class="ex-pill ${ex.before === "VULNERABLE" ? "vuln" : "blk"}">${esc(ex.before)}</span>
        <span class="ex-arr">→</span>
        <span class="ex-pill ${ex.after === "BLOCKED" ? "blk" : "vuln"}">${esc(ex.after)}</span>
      </div>`,
    )
    .join("");

  $("waf-rules").innerHTML = (battle.waf_rules || []).map((r) => `<div>• ${esc(r)}</div>`).join("");
}

function renderDiff(diffText) {
  const el = $("diff-view");
  if (!diffText) {
    el.textContent = "Waiting for Blue Swarm winning patch verification...";
    return;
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
  $("infra-summary").textContent = `${m.vms_spawned || 0} VMs spawned · ${m.vms_cleaned || 0} cleaned · ${b.red_region}`;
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
  $("topo-title").textContent = `${b.scenario_name} — Live Cyber Range`;
  $("red-host-tag").textContent = b.red_host;

  // Red stats
  const redTurns = b.red_turns || [];
  const liveRedAvg =
    m.red_avg_turn_ms ||
    (redTurns.length ? redTurns.reduce((a, t) => a + t.total_turn_ms, 0) / redTurns.length : 0);
  $("red-turn-ms").textContent = fmtMs(liveRedAvg);
  const lastRed = redTurns[redTurns.length - 1];
  $("red-stage-txt").textContent = lastRed
    ? lastRed.outcome.startsWith("BLOCKED")
      ? "Blocked"
      : lastRed.stage.toUpperCase()
    : b.status === "running"
      ? "Probing..."
      : "Idle";
  $("red-exfil-txt").textContent = `${m.bytes_exfiltrated || 0} B`;

  // Blue stats
  const doneAgents = (b.blue_agents || []).filter((a) => a.duration_ms > 0);
  const liveBlueAvg =
    m.blue_avg_turn_ms ||
    (doneAgents.length ? doneAgents.reduce((a, x) => a + x.duration_ms, 0) / doneAgents.length : 0);
  $("blue-turn-ms").textContent = fmtMs(liveBlueAvg);
  $("blue-vms-txt").textContent = `${m.vms_spawned || 0} / ${b.swarm_size + 1}`;
  $("blue-cost-txt").textContent = `$${(m.blue_cost_usd || 0).toFixed(4)}`;

  // Verdict + Race bars
  const vCard = $("verdict-card");
  const badge = $("range-badge");
  if (b.status === "sealed") {
    vCard.classList.add("sealed");
    badge.className = "state-badge sealed";
    badge.textContent = "SEALED · 0 B LEAKED";
    const speedStr = m.ooda_speedup_x > 1 ? `${m.ooda_speedup_x.toFixed(1)}× faster OODA` : "Parallel COW Win";
    $("verdict-kicker").textContent = `BLUE SWARM WINS · ${speedStr.toUpperCase()}`;
    $("verdict-big").textContent = `Sealed in ${fmtMs(m.time_to_seal_ms || m.wall_clock_ms)}`;
    $("verdict-sub").textContent = m.verdict_headline;
    $("inject-btn").classList.remove("hidden");
  } else if (b.range_patched) {
    vCard.classList.add("sealed");
    badge.className = "state-badge sealed";
    badge.textContent = "PATCHED · VERIFYING";
    $("verdict-kicker").textContent = "PATCH DEPLOYED LIVE";
    $("verdict-big").textContent = `Range sealed in ${fmtMs(b.sealed_at_ms)}`;
    $("verdict-sub").textContent = "Finishing remaining Firecracker verification waves & blocking Red Team";
  } else if (b.status === "running") {
    vCard.classList.remove("sealed");
    badge.className = "state-badge attack";
    badge.textContent = "UNDER ATTACK";
    $("verdict-kicker").textContent = "LIVE OODA RACE IN PROGRESS";
    $("verdict-big").textContent = "Blue Swarm forking Firecracker VMs...";
    $("verdict-sub").textContent = `Racing live ${b.opponent_mode === "railway" ? "Railway Cloud" : "Equal-Speed"} Red Team`;
    $("inject-btn").classList.add("hidden");
  }

  // Progress bars (compare average turn latency directly!)
  const maxTurn = Math.max(liveRedAvg || 1500, liveBlueAvg || 300, 1);
  $("rb-blue").style.width = `${Math.max(6, Math.round((liveBlueAvg / maxTurn) * 100))}%`;
  $("rb-red").style.width = `${Math.max(8, Math.round((liveRedAvg / maxTurn) * 100))}%`;
  $("rb-blue-val").textContent = fmtMs(liveBlueAvg);
  $("rb-red-val").textContent = fmtMs(liveRedAvg);

  $("squad-meta").textContent = `${doneAgents.length}/${b.swarm_size} verified · egress: deny`;

  renderTopology(b);
  renderVmGrid(b.blue_agents);
  renderExploits(b);
  renderDiff(b.patch_diff);
  renderInfra(b);
}

function connectSSE(battleId) {
  if (state.es) state.es.close();
  const es = new EventSource(`/api/battles/${encodeURIComponent(battleId)}/events`);
  state.es = es;

  es.addEventListener("snapshot", (e) => {
    const { battle } = JSON.parse(e.data);
    syncBattleUI(battle);
  });

  es.addEventListener("parent_booted", (e) => {
    const d = JSON.parse(e.data);
    if (state.battle) {
      state.battle.parent_sandbox_id = d.sandbox_id;
      state.battle.metrics.parent_boot_ms = d.boot_ms;
      state.battle.metrics.vms_spawned = Math.max(1, state.battle.metrics.vms_spawned);
      state.battle.nodes = d.nodes || state.battle.nodes;
      syncBattleUI(state.battle);
    }
    addFeed("blue", "Warm Firecracker parent booted", `${Math.round(d.boot_ms)}ms`, "blue", `Snapshot ${d.sandbox_id} isolated with egress: deny`);
  });

  es.addEventListener("baseline_proved", (e) => {
    const d = JSON.parse(e.data);
    if (state.battle) {
      state.battle.exploit_matrix = d.exploit_matrix;
      syncBattleUI(state.battle);
    }
    addFeed("blue", "Baseline exploits reproduced in kernel", "3 VULN · RST OK", "blue", `Confirmed unpatched vulnerability + kernel egress: deny (${d.egress_reason})`);
  });

  es.addEventListener("red_turn", (e) => {
    const { turn, nodes } = JSON.parse(e.data);
    if (state.battle) {
      if (!state.battle.red_turns.find((t) => t.turn_index === turn.turn_index)) {
        state.battle.red_turns.push(turn);
      }
      state.battle.red_region = turn.region;
      state.battle.red_replica = turn.replica;
      if (nodes) state.battle.nodes = nodes;
      syncBattleUI(state.battle);
    }
    const blocked = turn.outcome.startsWith("BLOCKED");
    addFeed(
      blocked ? "green" : "red",
      `Red Turn ${turn.turn_index} (${turn.stage.toUpperCase()}) · ${turn.cloud === "railway" ? "Railway" : "Local"}`,
      `${turn.outcome} · ${fmtMs(turn.total_turn_ms)}`,
      blocked ? "ok" : "bad",
      `${turn.action} (LLM ${fmtMs(turn.llm_ms)} · WAN RTT ${fmtMs(turn.network_rtt_ms)})`,
      turn.payload_preview,
    );
  });

  es.addEventListener("wave_forked", (e) => {
    const d = JSON.parse(e.data);
    if (state.battle) {
      state.battle.metrics.vms_spawned = d.vms_spawned || state.battle.metrics.vms_spawned + d.count;
      syncBattleUI(state.battle);
    }
    addFeed("blue", `Blue Wave ${d.wave} COW-forked ${d.count} VMs`, `${Math.round(d.fork_ms)}ms`, "blue", `Parallel microVMs cloned from warm snapshot (${d.sandbox_ids[0]}...)`);
  });

  es.addEventListener("blue_agent", (e) => {
    const { agent } = JSON.parse(e.data);
    if (state.battle) {
      state.battle.blue_agents[agent.index] = agent;
      syncBattleUI(state.battle);
    }
  });

  es.addEventListener("range_sealed", (e) => {
    const d = JSON.parse(e.data);
    if (state.battle) {
      state.battle.range_patched = true;
      state.battle.sealed_at_ms = d.time_to_seal_ms;
      state.battle.winning_agent_id = d.winning_agent_id;
      state.battle.patch_diff = d.patch_diff;
      state.battle.exploit_matrix = d.exploit_matrix;
      state.battle.nodes = d.nodes;
      syncBattleUI(state.battle);
    }
    addFeed("green", `RANGE SEALED by ${d.winning_agent_id}`, `${fmtMs(d.time_to_seal_ms)}`, "ok", `Verified 6/6 tests + 4/4 exploits blocked in ${d.sandbox_id} — live target hot-swapped!`);
  });

  es.addEventListener("inject_started", (e) => {
    const d = JSON.parse(e.data);
    addFeed("red", `Zero-Day Injection #${d.inject_index} fired`, d.target_node, "bad", `Dispatching live follow-up attack wave from ${d.red_host}`);
  });

  es.addEventListener("inject_blocked", (e) => {
    const d = JSON.parse(e.data);
    addFeed("green", `Zero-Day #${d.inject_index} Neutralized`, `0 B · ${fmtMs(d.verify_ms)}`, "ok", `Confirmed sealed in Firecracker VM ${d.sandbox_id}`);
  });

  es.addEventListener("battle_done", (e) => {
    const { battle } = JSON.parse(e.data);
    syncBattleUI(battle);
    $("launch-btn").disabled = false;
    void loadHistory();
    es.close();
  });

  es.addEventListener("error", () => {
    $("launch-btn").disabled = false;
  });
}

async function launchBattle() {
  $("launch-btn").disabled = true;
  state.feedItems = [];
  renderFeed();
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
    if (data.ok && data.battle) {
      syncBattleUI(data.battle);
      connectSSE(data.battle.id);
    } else {
      $("launch-btn").disabled = false;
    }
  } catch {
    $("launch-btn").disabled = false;
  }
}

async function injectZeroDay(nodeId) {
  if (!state.battle) return;
  $("inject-btn").disabled = true;
  addFeed("red", `Injecting live Zero-Day wave`, nodeId || state.battle.target_node, "bad", "Firing live external attack turn against sealed range...");
  try {
    const resp = await fetch(`/api/battles/${encodeURIComponent(state.battle.id)}/inject`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target_node: nodeId || state.battle.target_node }),
    });
    const data = await resp.json();
    if (data.ok && data.battle) {
      const latestTurn = data.battle.red_turns[data.battle.red_turns.length - 1];
      if (latestTurn) {
        addFeed("green", `Follow-up attack BLOCKED (${latestTurn.outcome})`, fmtMs(latestTurn.total_turn_ms), "ok", `${latestTurn.action} — neutralized with 0 B leaked`, latestTurn.payload_preview);
      }
      syncBattleUI(data.battle);
    }
  } finally {
    $("inject-btn").disabled = false;
  }
}

async function loadHealth() {
  try {
    const r = await fetch("/healthz");
    const h = await r.json();
    const rt = h.redteam_live ? `Railway Red Live` : h.demo_mode ? "Demo Mode" : "Fair Fight Ready";
    $("health-text").textContent = `${rt} · ${h.active_vms} active VMs`;
  } catch {
    $("health-text").textContent = "Offline";
  }
}

async function loadHistory() {
  try {
    const r = await fetch("/api/battles");
    const d = await r.json();
    const sel = $("history-select");
    const cur = sel.value;
    sel.innerHTML = `<option value="">History (${(d.battles || []).length})</option>` +
      (d.battles || [])
        .map((b) => `<option value="${b.id}">${esc(b.scenario_name)} · ${b.swarm_size} VMs (${b.status})</option>`)
        .join("");
    if (cur) sel.value = cur;
    return d.battles || [];
  } catch {
    return [];
  }
}

async function init() {
  const metaResp = await fetch("/api/meta");
  state.meta = await metaResp.json();
  renderScenarios();
  await loadHealth();

  const battles = await loadHistory();
  if (battles.length > 0) {
    const latest = battles[0];
    state.selectedScenarioId = latest.scenario_id;
    renderScenarios();
    syncBattleUI(latest);
    state.feedItems = (latest.red_turns || []).map((t) => ({
      kind: t.outcome.startsWith("BLOCKED") ? "green" : "red",
      title: `Red Turn ${t.turn_index} (${t.stage.toUpperCase()}) · ${t.cloud === "railway" ? "Railway" : "Local"}`,
      tag: `${t.outcome} · ${fmtMs(t.total_turn_ms)}`,
      tagCls: t.outcome.startsWith("BLOCKED") ? "ok" : "bad",
      sub: `${t.action} (LLM ${fmtMs(t.llm_ms)})`,
      code: t.payload_preview,
    })).reverse();
    if (latest.winning_agent_id) {
      state.feedItems.unshift({
        kind: "green",
        title: `RANGE SEALED by ${latest.winning_agent_id}`,
        tag: fmtMs(latest.sealed_at_ms),
        tagCls: "ok",
        sub: latest.metrics.verdict_headline,
        code: "",
      });
    }
    renderFeed();
  } else {
    const sc = state.meta.scenarios[0];
    renderTopology({
      nodes: sc.nodes.map((n) => ({ ...n, state: "healthy" })),
      edges: sc.edges,
      target_node: sc.target_node,
      red_turns: [],
      blue_agents: [],
      status: "standby",
      opponent_mode: state.opponentMode,
    });
  }

  $("opponent-seg").querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.opponentMode = btn.dataset.opponent;
      $("opponent-seg").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  $("scale-seg").querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.swarmSize = Number(btn.dataset.scale);
      $("scale-seg").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  $("launch-btn").addEventListener("click", () => void launchBattle());
  $("inject-btn").addEventListener("click", () => void injectZeroDay());
  $("history-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (!id) return;
    const r = await fetch(`/api/battles/${encodeURIComponent(id)}`);
    const d = await r.json();
    if (d.ok && d.battle) syncBattleUI(d.battle);
  });

  $("copy-diff-btn").addEventListener("click", async () => {
    if (!state.battle?.patch_diff) return;
    await navigator.clipboard.writeText(state.battle.patch_diff).catch(() => {});
    $("copy-diff-btn").textContent = "Copied";
    setTimeout(() => { $("copy-diff-btn").textContent = "Copy Diff"; }, 1400);
  });

  $("theme-btn").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    $("theme-btn").textContent = next === "dark" ? "☀" : "☾";
  });

  setInterval(() => void loadHealth(), 15000);
}

void init();
