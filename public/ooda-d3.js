/**
 * Cyber Arena — Clean B3IQ D3.js OODA Race Chart
 * Plots exact real-millisecond Railway Red Team turns + B3IQ Firecracker microVM ticks
 * on one shared clock, sliced cleanly by the vertical SEALED benchmark line.
 */

function fmtMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export class OodaTimelineD3 {
  constructor(container, tooltipEl, onSelectAgent) {
    this.container = container;
    this.tooltip = tooltipEl;
    this.onSelectAgent = onSelectAgent;
    this.battle = null;
    this.playheadMs = null;
    this.maxMs = 4500;
    this.xScale = null;
    this.playheadG = null;

    this.resizeObserver = new ResizeObserver(() => {
      if (this.battle) this.render(this.battle, this.playheadMs);
      else this.renderEmpty();
    });
    this.resizeObserver.observe(this.container);
    this.renderEmpty();
  }

  #tokens() {
    const dark = document.documentElement.dataset.theme === "dark";
    return {
      dark,
      ink: dark ? "#eeeef0" : "#3f3f46",
      muted: dark ? "#a2a6ae" : "#71717a",
      grid: dark ? "rgba(255,255,255,0.08)" : "rgba(12,10,9,0.08)",
      track: dark ? "rgba(255,255,255,0.05)" : "#f4f4f5",
      cobalt: "#306aff",
      cobaltDeep: dark ? "#5693ff" : "#0c3eff",
      cobaltSoft: dark ? "rgba(48,106,255,0.28)" : "rgba(48,106,255,0.20)",
      emerald: "#00c85a",
      emeraldText: dark ? "#4ade80" : "#006f31",
      coral: "#ff354c",
      coralSoft: dark ? "rgba(255,53,76,0.34)" : "rgba(255,53,76,0.24)",
    };
  }

  renderEmpty() {
    const d3 = window.d3;
    if (!d3) return;
    const width = Math.max(460, this.container.clientWidth || 960);
    const height = 112;
    const tk = this.#tokens();

    this.container.innerHTML = "";
    const svg = d3.select(this.container).append("svg").attr("viewBox", `0 0 ${width} ${height}`);
    const left = 148;
    const right = 20;

    svg.append("text").attr("x", 0).attr("y", 36).attr("fill", tk.ink).attr("font-family", "var(--b3-font-sans)").attr("font-size", 13).attr("font-weight", 600).text("B3IQ Blue Swarm");
    svg.append("text").attr("x", 0).attr("y", 72).attr("fill", tk.ink).attr("font-family", "var(--b3-font-sans)").attr("font-size", 13).attr("font-weight", 600).text("External Red Cloud");

    svg.append("rect").attr("x", left).attr("y", 23).attr("width", width - left - right).attr("height", 18).attr("rx", 5).attr("fill", tk.track);
    svg.append("rect").attr("x", left).attr("y", 59).attr("width", width - left - right).attr("height", 18).attr("rx", 5).attr("fill", tk.track);

    svg
      .append("text")
      .attr("x", left + (width - left - right) / 2)
      .attr("y", 55)
      .attr("text-anchor", "middle")
      .attr("fill", tk.muted)
      .attr("font-family", "var(--b3-font-sans)")
      .attr("font-size", 12.5)
      .text("Launch a battle to plot real Firecracker COW waves against live Railway attack turns.");
  }

  #normalize(battle) {
    const m = battle.metrics || {};
    const bootMs = Math.max(8, m.parent_boot_ms || 15);
    const sealMs = battle.sealed_at_ms || m.time_to_seal_ms || null;

    let redCur = 0;
    const redSpans = (battle.red_turns || []).map((t) => {
      const dur = Math.max(100, t.total_turn_ms || 750);
      const start = Number.isFinite(t.started_offset_ms) ? t.started_offset_ms : redCur;
      const end = Number.isFinite(t.finished_offset_ms) ? Math.max(start + 80, t.finished_offset_ms) : start + dur;
      redCur = end + 15;
      return { ...t, start, end };
    });

    let waveCur = bootMs + 45;
    const waveSpans = (battle.waves || []).map((w) => {
      const start = Number.isFinite(w.started_offset_ms) ? w.started_offset_ms : waveCur;
      const end = Number.isFinite(w.finished_offset_ms) ? Math.max(start + 35, w.finished_offset_ms) : start + Math.max(40, w.fork_ms || 80);
      waveCur = end + 280;
      return { ...w, start, end };
    });

    const waveEndMap = new Map(waveSpans.map((w) => [w.wave, w.end]));
    const agentSpans = (battle.blue_agents || [])
      .filter((a) => a.status !== "queued")
      .map((a, idx) => {
        const fallbackStart = waveEndMap.get(a.wave) ?? bootMs + 90 + (a.wave - 1) * 320;
        const start = Number.isFinite(a.started_offset_ms) ? a.started_offset_ms : fallbackStart + (idx % 8) * 12;
        const end = Number.isFinite(a.finished_offset_ms) ? Math.max(start + 35, a.finished_offset_ms) : start + Math.max(40, a.duration_ms || 200);
        return { ...a, start, end };
      });

    const maxRed = redSpans.reduce((acc, r) => Math.max(acc, r.end), 0);
    const maxBlue = Math.max(
      sealMs || 0,
      waveSpans.reduce((acc, w) => Math.max(acc, w.end), 0),
      agentSpans.reduce((acc, a) => Math.max(acc, a.end), 0),
    );
    const maxMs = Math.max(1200, Math.ceil(Math.max(maxRed, maxBlue, m.wall_clock_ms || 0) * 1.06));
    return { bootMs, sealMs, redSpans, waveSpans, agentSpans, maxMs };
  }

  render(battle, playheadMs = null) {
    this.battle = battle;
    this.playheadMs = playheadMs;
    const d3 = window.d3;
    if (!d3 || !battle) return;

    const tk = this.#tokens();
    const data = this.#normalize(battle);
    this.maxMs = data.maxMs;

    const width = Math.max(480, this.container.clientWidth || 960);
    const height = 148;
    const margin = { top: 26, right: 20, bottom: 26, left: 152 };
    const x = d3.scaleLinear().domain([0, data.maxMs]).range([margin.left, width - margin.right]);
    this.xScale = x;

    this.container.innerHTML = "";
    const svg = d3.select(this.container).append("svg").attr("viewBox", `0 0 ${width} ${height}`);

    // Subtle vertical gridlines
    const ticks = x.ticks(Math.min(8, Math.max(4, Math.floor((width - margin.left) / 110))));
    svg
      .selectAll("line.g")
      .data(ticks)
      .join("line")
      .attr("x1", (d) => x(d))
      .attr("x2", (d) => x(d))
      .attr("y1", margin.top)
      .attr("y2", height - margin.bottom)
      .attr("stroke", tk.grid)
      .attr("stroke-dasharray", "3 3");

    // Lane backgrounds
    svg.append("rect").attr("x", margin.left).attr("y", 30).attr("width", width - margin.left - margin.right).attr("height", 36).attr("rx", 6).attr("fill", tk.track);
    svg.append("rect").attr("x", margin.left).attr("y", 76).attr("width", width - margin.left - margin.right).attr("height", 34).attr("rx", 6).attr("fill", tk.track);

    // Left lane labels
    svg.append("text").attr("x", 0).attr("y", 45).attr("fill", tk.ink).attr("font-family", "var(--b3-font-sans)").attr("font-size", 13).attr("font-weight", 600).text(`B3IQ Blue (${battle.swarm_size + 1} VMs)`);
    svg.append("text").attr("x", 0).attr("y", 61).attr("fill", tk.cobaltDeep).attr("font-family", "var(--b3-font-mono)").attr("font-size", 12).text(data.sealMs ? `Sealed ${fmtMs(data.sealMs)}` : "0.7ms local bus");

    const redTitle = battle.opponent_mode === "fair_fight" ? "Fair Fight Red" : "Railway Red Team";
    svg.append("text").attr("x", 0).attr("y", 91).attr("fill", tk.ink).attr("font-family", "var(--b3-font-sans)").attr("font-size", 13).attr("font-weight", 600).text(redTitle);
    svg.append("text").attr("x", 0).attr("y", 107).attr("fill", tk.muted).attr("font-family", "var(--b3-font-mono)").attr("font-size", 12).text(battle.metrics?.red_avg_turn_ms ? `Avg ${fmtMs(battle.metrics.red_avg_turn_ms)}/turn` : battle.red_region);

    // COW Fork Wave bars
    const wG = svg.selectAll("g.wave").data(data.waveSpans).join("g");
    wG.append("rect")
      .attr("x", (d) => x(d.start))
      .attr("y", 35)
      .attr("width", (d) => Math.max(10, x(d.end) - x(d.start)))
      .attr("height", 11)
      .attr("rx", 3)
      .attr("fill", tk.cobalt)
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) => this.#showTooltip(ev, `COW Wave ${d.wave} (${d.count} VMs)`, `Forked in ${fmtMs(d.fork_ms)} · cleaned ${d.cleaned}/${d.count}`))
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // Individual Firecracker microVM bars right underneath wave bars (clickable to inspect!)
    svg
      .selectAll("rect.vm")
      .data(data.agentSpans)
      .join("rect")
      .attr("x", (d) => x(d.start))
      .attr("y", (d, i) => 50 + (i % 3) * 4.5)
      .attr("width", (d) => Math.max(4, x(d.end) - x(d.start)))
      .attr("height", 3.2)
      .attr("rx", 1.5)
      .attr("fill", (d) => (d.status === "winner" ? tk.emerald : tk.cobaltDeep))
      .attr("opacity", (d) => (d.status === "winner" ? 1 : 0.78))
      .style("cursor", "pointer")
      .on("click", (_, d) => this.onSelectAgent?.(d))
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(ev, `${d.id} · ${d.role}`, `${fmtMs(d.duration_ms)} · ${d.sandbox_id || "pending"} · Click to inspect`),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // Railway Red Team sequential turn bars
    const rG = svg.selectAll("g.red").data(data.redSpans).join("g");
    rG.append("rect")
      .attr("x", (d) => x(d.start))
      .attr("y", 82)
      .attr("width", (d) => Math.max(14, x(d.end) - x(d.start) - 3))
      .attr("height", 22)
      .attr("rx", 5)
      .attr("fill", tk.coralSoft)
      .attr("stroke", (d) => (d.outcome.startsWith("BLOCKED") ? tk.emerald : tk.coral))
      .attr("stroke-width", 1.1)
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(ev, `Turn ${d.turn_index} · ${d.stage.toUpperCase()} (${d.outcome.replaceAll("_", " ")})`, `${fmtMs(d.total_turn_ms)} total · LLM ${fmtMs(d.llm_ms)} · WAN ${fmtMs(d.network_rtt_ms)}`),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    rG.append("text")
      .attr("x", (d) => x(d.start) + 7)
      .attr("y", 97)
      .attr("fill", tk.ink)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 11.5)
      .attr("font-weight", 600)
      .attr("pointer-events", "none")
      .text((d) => {
        const w = x(d.end) - x(d.start);
        const tag = d.outcome === "BLOCKED_EGRESS_RST" ? "RST" : d.outcome === "BLOCKED_BY_PATCH" ? "BLOCKED" : d.stage.toUpperCase();
        if (w > 120) return `T${d.turn_index} ${tag} · ${fmtMs(d.total_turn_ms)}`;
        if (w > 66) return `T${d.turn_index} ${tag}`;
        return `T${d.turn_index}`;
      });

    // Vertical SEALED benchmark pin
    if (data.sealMs && data.sealMs > 0) {
      const sx = x(data.sealMs);
      svg.append("line").attr("x1", sx).attr("x2", sx).attr("y1", 18).attr("y2", height - margin.bottom + 2).attr("stroke", tk.emerald).attr("stroke-width", 1.75);
      const lbl = `SEALED · ${fmtMs(data.sealMs)}`;
      const tx = sx > width - 130 ? sx - 6 : sx + 6;
      const anchor = sx > width - 130 ? "end" : "start";
      svg.append("text").attr("x", tx).attr("y", 14).attr("text-anchor", anchor).attr("fill", tk.emeraldText).attr("font-family", "var(--b3-font-mono)").attr("font-size", 12).attr("font-weight", 600).text(lbl);
    }

    // Bottom axis
    const axis = d3.axisBottom(x).ticks(ticks.length).tickSize(0).tickPadding(8).tickFormat((d) => (d === 0 ? "0s" : `${(d / 1000).toFixed(1)}s`));
    svg
      .append("g")
      .attr("transform", `translate(0,${height - margin.bottom})`)
      .call(axis)
      .call((g) => g.select(".domain").attr("stroke", tk.grid))
      .call((g) => g.selectAll("text").attr("fill", tk.muted).attr("font-family", "var(--b3-font-mono)").attr("font-size", 12));

    // Synchronized Replay playhead
    this.playheadG = svg.append("g").style("display", "none");
    this.playheadG.append("line").attr("y1", 20).attr("y2", height - margin.bottom + 2).attr("stroke", tk.cobalt).attr("stroke-width", 1.75).attr("stroke-dasharray", "4 2");
    this.playheadG.append("circle").attr("cy", 20).attr("r", 3.5).attr("fill", tk.cobalt);

    if (playheadMs !== null) this.setPlayhead(playheadMs);
  }

  setPlayhead(ms) {
    this.playheadMs = ms;
    if (!this.playheadG || !this.xScale) return;
    if (ms === null || !Number.isFinite(ms)) {
      this.playheadG.style("display", "none");
      return;
    }
    this.playheadG.style("display", null).attr("transform", `translate(${this.xScale(Math.max(0, Math.min(this.maxMs, ms)))},0)`);
  }

  #showTooltip(ev, title, body) {
    if (!this.tooltip) return;
    this.tooltip.hidden = false;
    this.tooltip.innerHTML = `<div class="tt-head">${title}</div><div class="tt-meta">${body}</div>`;
    this.#moveTooltip(ev);
  }

  #moveTooltip(ev) {
    if (!this.tooltip) return;
    const rect = this.container.getBoundingClientRect();
    const x = Math.min(rect.width - 250, Math.max(8, ev.clientX - rect.left + 12));
    const y = Math.max(4, ev.clientY - rect.top - 58);
    this.tooltip.style.left = `${x}px`;
    this.tooltip.style.top = `${y}px`;
  }

  #hideTooltip() {
    if (this.tooltip) this.tooltip.hidden = true;
  }
}
