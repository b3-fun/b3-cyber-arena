/**
 * Cyber Arena v2 — Interactive D3.js OODA Race & MicroVM Swimlane
 * Renders exact real-millisecond B3IQ Blue Swarm COW waves + individual Firecracker VMs
 * vs. External Railway Red Team sequential turns on ONE shared time axis.
 */

function fmtSec(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export class OodaTimelineD3 {
  constructor(container, tooltipEl) {
    this.container = container;
    this.tooltip = tooltipEl;
    this.battle = null;
    this.playheadMs = null;
    this.maxMs = 4500;
    this.xScale = null;
    this.svg = null;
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
      ink: dark ? "#eeeef0" : "#27272a",
      muted: dark ? "#a2a6ae" : "#71717a",
      grid: dark ? "rgba(255,255,255,0.08)" : "rgba(12,10,9,0.08)",
      track: dark ? "rgba(255,255,255,0.04)" : "#f4f4f5",
      cobalt: "#306aff",
      cobaltDeep: dark ? "#5693ff" : "#0c3eff",
      cobaltSoft: dark ? "rgba(48,106,255,0.28)" : "rgba(48,106,255,0.16)",
      emerald: "#00c85a",
      emeraldText: dark ? "#4ade80" : "#006f31",
      coral: "#ff354c",
      coralSoft: dark ? "rgba(255,53,76,0.34)" : "rgba(255,53,76,0.22)",
      coralText: dark ? "#ff808e" : "#bd1530",
    };
  }

  renderEmpty() {
    const d3 = window.d3;
    if (!d3) return;
    const width = Math.max(460, this.container.clientWidth || 900);
    const height = 212;
    const tk = this.#tokens();

    this.container.innerHTML = "";
    const svg = d3
      .select(this.container)
      .append("svg")
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height);

    const margin = { top: 26, right: 24, bottom: 28, left: 164 };
    const x = d3.scaleLinear().domain([0, 4000]).range([margin.left, width - margin.right]);

    // Gridlines
    const ticks = x.ticks(6);
    svg
      .selectAll("line.grid")
      .data(ticks)
      .join("line")
      .attr("x1", (d) => x(d))
      .attr("x2", (d) => x(d))
      .attr("y1", margin.top)
      .attr("y2", height - margin.bottom)
      .attr("stroke", tk.grid)
      .attr("stroke-dasharray", "3 3");

    // Two quiet standby swimlane rails
    const lanes = [
      { y: 44, h: 52, title: "B3IQ Blue Swarm", sub: "Co-located 0.7ms bus" },
      { y: 118, h: 48, title: "External Red Cloud", sub: "Public HTTPS WAN" },
    ];
    for (const ln of lanes) {
      svg
        .append("rect")
        .attr("x", margin.left)
        .attr("y", ln.y)
        .attr("width", width - margin.left - margin.right)
        .attr("height", ln.h)
        .attr("rx", 7)
        .attr("fill", tk.track);

      svg
        .append("text")
        .attr("x", 8)
        .attr("y", ln.y + 21)
        .attr("fill", tk.ink)
        .attr("font-family", "var(--b3-font-sans)")
        .attr("font-size", 13)
        .attr("font-weight", 600)
        .text(ln.title);

      svg
        .append("text")
        .attr("x", 8)
        .attr("y", ln.y + 38)
        .attr("fill", tk.muted)
        .attr("font-family", "var(--b3-font-mono)")
        .attr("font-size", 12)
        .text(ln.sub);
    }

    svg
      .append("text")
      .attr("x", margin.left + (width - margin.left - margin.right) / 2)
      .attr("y", 107)
      .attr("text-anchor", "middle")
      .attr("fill", tk.muted)
      .attr("font-family", "var(--b3-font-sans)")
      .attr("font-size", 13)
      .text("Launch a live battle to plot real Firecracker COW waves against Railway attack turns.");

    const axis = d3
      .axisBottom(x)
      .ticks(6)
      .tickSize(0)
      .tickPadding(10)
      .tickFormat((d) => `${(d / 1000).toFixed(1)}s`);

    svg
      .append("g")
      .attr("transform", `translate(0,${height - margin.bottom})`)
      .call(axis)
      .call((g) => g.select(".domain").attr("stroke", tk.grid))
      .call((g) =>
        g
          .selectAll("text")
          .attr("fill", tk.muted)
          .attr("font-family", "var(--b3-font-mono)")
          .attr("font-size", 12),
      );
  }

  #normalizeTimeline(battle) {
    const m = battle.metrics || {};
    const bootMs = Math.max(8, m.parent_boot_ms || 15);
    const sealMs = battle.sealed_at_ms || m.time_to_seal_ms || null;

    // Normalize Red Turns into continuous sequential [start, end] offsets
    let redCursor = 0;
    const redSpans = (battle.red_turns || []).map((t) => {
      const dur = Math.max(80, t.total_turn_ms || 600);
      const start = Number.isFinite(t.started_offset_ms) ? t.started_offset_ms : redCursor;
      const end = Number.isFinite(t.finished_offset_ms) ? Math.max(start + 80, t.finished_offset_ms) : start + dur;
      redCursor = end + 15;
      const probeShare = Math.min(0.45, Math.max(0.08, (t.probe_ms || 80) / Math.max(dur, 1)));
      return { ...t, start, end, dur: end - start, probeShare };
    });

    // Normalize COW Fork Waves
    let blueCursor = bootMs + 45;
    const waveSpans = (battle.waves || []).map((w) => {
      const start = Number.isFinite(w.started_offset_ms) ? w.started_offset_ms : blueCursor;
      const forkEnd = Number.isFinite(w.finished_offset_ms)
        ? Math.max(start + 30, w.finished_offset_ms)
        : start + Math.max(35, w.fork_ms || 80);
      blueCursor = forkEnd + 280;
      return { ...w, start, end: forkEnd };
    });

    // Normalize individual Blue MicroVMs
    const waveStartMap = new Map(waveSpans.map((w) => [w.wave, w.end]));
    const agentSpans = (battle.blue_agents || [])
      .filter((a) => a.status !== "queued")
      .map((a, idx) => {
        const fallbackStart = waveStartMap.get(a.wave) ?? bootMs + 90 + (a.wave - 1) * 320;
        const start = Number.isFinite(a.started_offset_ms) ? a.started_offset_ms : fallbackStart + (idx % 8) * 12;
        const dur = Math.max(35, a.duration_ms || 180);
        const end = Number.isFinite(a.finished_offset_ms) ? Math.max(start + 35, a.finished_offset_ms) : start + dur;
        return { ...a, start, end, dur: end - start };
      });

    const maxRed = redSpans.reduce((acc, r) => Math.max(acc, r.end), 0);
    const maxBlue = Math.max(
      sealMs || 0,
      waveSpans.reduce((acc, w) => Math.max(acc, w.end), 0),
      agentSpans.reduce((acc, a) => Math.max(acc, a.end), 0),
    );
    const maxMs = Math.max(1200, Math.ceil(Math.max(maxRed, maxBlue, m.wall_clock_ms || 0) * 1.07));

    return { bootMs, sealMs, redSpans, waveSpans, agentSpans, maxMs };
  }

  render(battle, playheadMs = null) {
    this.battle = battle;
    this.playheadMs = playheadMs;
    const d3 = window.d3;
    if (!d3 || !battle) return;

    const tk = this.#tokens();
    const data = this.#normalizeTimeline(battle);
    this.maxMs = data.maxMs;

    const width = Math.max(520, this.container.clientWidth || 920);
    const height = 228;
    const margin = { top: 32, right: 24, bottom: 30, left: 168 };
    const innerW = width - margin.left - margin.right;

    const x = d3.scaleLinear().domain([0, data.maxMs]).range([margin.left, width - margin.right]);
    this.xScale = x;

    this.container.innerHTML = "";
    const svg = d3
      .select(this.container)
      .append("svg")
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height);
    this.svg = svg;

    // 1. Vertical time gridlines
    const ticks = x.ticks(Math.min(8, Math.max(4, Math.floor(innerW / 110))));
    svg
      .selectAll("line.grid")
      .data(ticks)
      .join("line")
      .attr("x1", (d) => x(d))
      .attr("x2", (d) => x(d))
      .attr("y1", margin.top)
      .attr("y2", height - margin.bottom)
      .attr("stroke", tk.grid)
      .attr("stroke-dasharray", "3 3");

    // 2. Swimlane tracks & left labels
    const blueY = 44;
    const blueH = 70;
    const redY = 132;
    const redH = 52;

    svg
      .append("rect")
      .attr("x", margin.left)
      .attr("y", blueY)
      .attr("width", innerW)
      .attr("height", blueH)
      .attr("rx", 8)
      .attr("fill", tk.track);

    svg
      .append("rect")
      .attr("x", margin.left)
      .attr("y", redY)
      .attr("width", innerW)
      .attr("height", redH)
      .attr("rx", 8)
      .attr("fill", tk.track);

    // Left lane titles
    svg
      .append("text")
      .attr("x", 6)
      .attr("y", blueY + 24)
      .attr("fill", tk.ink)
      .attr("font-family", "var(--b3-font-sans)")
      .attr("font-size", 13)
      .attr("font-weight", 700)
      .text(`B3IQ Blue (${battle.swarm_size + 1} VMs)`);

    svg
      .append("text")
      .attr("x", 6)
      .attr("y", blueY + 42)
      .attr("fill", tk.cobaltDeep)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 12)
      .text(data.sealMs ? `Sealed ${fmtSec(data.sealMs)}` : "0.7ms local bus");

    const redName = battle.opponent_mode === "fair_fight" ? "Fair Fight Red" : "Railway Red Team";
    svg
      .append("text")
      .attr("x", 6)
      .attr("y", redY + 22)
      .attr("fill", tk.ink)
      .attr("font-family", "var(--b3-font-sans)")
      .attr("font-size", 13)
      .attr("font-weight", 700)
      .text(redName);

    svg
      .append("text")
      .attr("x", 6)
      .attr("y", redY + 40)
      .attr("fill", tk.coralText)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 12)
      .text(battle.metrics?.red_avg_turn_ms ? `Avg ${fmtSec(battle.metrics.red_avg_turn_ms)}/turn` : battle.red_region);

    // 3. Parent Boot micro-bar
    svg
      .append("rect")
      .attr("x", x(0))
      .attr("y", blueY + 10)
      .attr("width", Math.max(6, x(data.bootMs) - x(0)))
      .attr("height", 20)
      .attr("rx", 4)
      .attr("fill", tk.cobaltDeep)
      .style("cursor", "pointer")
      .on("mouseenter", (ev) =>
        this.#showTooltip(ev, "Parent Firecracker VM", `Booted in ${fmtSec(data.bootMs)} · egress: deny`),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // 4. COW Fork Wave bars (top half of Blue lane)
    const waveG = svg.selectAll("g.wave").data(data.waveSpans).join("g").attr("class", "wave");
    waveG
      .append("rect")
      .attr("x", (d) => x(d.start))
      .attr("y", blueY + 10)
      .attr("width", (d) => Math.max(12, x(d.end) - x(d.start)))
      .attr("height", 20)
      .attr("rx", 4)
      .attr("fill", tk.cobalt)
      .attr("opacity", 0.9)
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(
          ev,
          `COW Fork Wave ${d.wave} (${d.count} VMs)`,
          `Forked in ${fmtSec(d.fork_ms)} · cleaned ${d.cleaned}/${d.count}`,
        ),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    waveG
      .append("text")
      .attr("x", (d) => {
        const w = Math.max(12, x(d.end) - x(d.start));
        return w > 38 ? x(d.start) + 6 : x(d.start) + w + 5;
      })
      .attr("y", blueY + 24)
      .attr("fill", (d) => (Math.max(12, x(d.end) - x(d.start)) > 38 ? "#ffffff" : tk.cobaltDeep))
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 11.5)
      .attr("font-weight", 600)
      .attr("pointer-events", "none")
      .text((d) => {
        const w = Math.max(12, x(d.end) - x(d.start));
        return w > 72 ? `W${d.wave} · ${d.count} VMs` : `W${d.wave}`;
      });

    // 5. Individual Firecracker MicroVM Swarm Strip (bottom half of Blue lane: 24 or 40 ticks!)
    const rows = 4;
    const rowH = 5.5;
    const stripTop = blueY + 37;
    svg
      .selectAll("rect.vm-tick")
      .data(data.agentSpans)
      .join("rect")
      .attr("class", "vm-tick")
      .attr("x", (d) => x(d.start))
      .attr("y", (d, i) => stripTop + (i % rows) * (rowH + 1.8))
      .attr("width", (d) => Math.max(4, x(d.end) - x(d.start)))
      .attr("height", rowH)
      .attr("rx", 2.5)
      .attr("fill", (d) =>
        d.status === "winner" ? tk.emerald : d.status === "verified" ? tk.cobalt : tk.cobaltSoft,
      )
      .attr("stroke", (d) => (d.status === "winner" ? "#ffffff" : "none"))
      .attr("stroke-width", (d) => (d.status === "winner" ? 1 : 0))
      .attr("opacity", (d) => (d.status === "winner" ? 1 : 0.85))
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(
          ev,
          `${d.id} · ${d.role}${d.status === "winner" ? " ★ SEALED RANGE" : ""}`,
          `${fmtSec(d.duration_ms)} · ${d.tests_passed}/${d.tests_total} tests · ${d.exploits_blocked}/${d.exploits_total} blocked\n${d.sandbox_id || ""}`,
        ),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // 6. External Red Cloud Sequential Turns (bottom lane)
    const redG = svg.selectAll("g.red-turn").data(data.redSpans).join("g").attr("class", "red-turn");

    // Soft coral base bar (WAN + LLM reasoning)
    redG
      .append("rect")
      .attr("x", (d) => x(d.start))
      .attr("y", redY + 11)
      .attr("width", (d) => Math.max(14, x(d.end) - x(d.start) - 3))
      .attr("height", 30)
      .attr("rx", 6)
      .attr("fill", tk.coralSoft)
      .attr("stroke", (d) => (d.outcome.startsWith("BLOCKED") ? tk.emerald : tk.coral))
      .attr("stroke-width", 1.2)
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(
          ev,
          `Turn ${d.turn_index} · ${d.stage.toUpperCase()} (${d.outcome.replaceAll("_", " ")})`,
          `Total ${fmtSec(d.total_turn_ms)} (LLM ${fmtSec(d.llm_ms)} · WAN ${fmtSec(d.network_rtt_ms)})\n${d.action}`,
        ),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // Saturated impact cap at right edge of each Red Turn (emerald if blocked, coral if foothold)
    redG
      .append("rect")
      .attr("x", (d) => {
        const w = Math.max(14, x(d.end) - x(d.start) - 3);
        const capW = Math.min(w * 0.28, 10);
        return x(d.start) + w - capW;
      })
      .attr("y", redY + 11)
      .attr("width", (d) => {
        const w = Math.max(14, x(d.end) - x(d.start) - 3);
        return Math.min(w * 0.28, 10);
      })
      .attr("height", 30)
      .attr("rx", 3)
      .attr("fill", (d) => (d.outcome.startsWith("BLOCKED") ? tk.emerald : tk.coral))
      .attr("pointer-events", "none");

    // Clean labels inside Red turn bars
    redG
      .append("text")
      .attr("x", (d) => x(d.start) + 8)
      .attr("y", redY + 30)
      .attr("fill", tk.ink)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 12)
      .attr("font-weight", 600)
      .attr("pointer-events", "none")
      .text((d) => {
        const barW = x(d.end) - x(d.start);
        const badge = d.outcome === "BLOCKED_EGRESS_RST" ? "RST" : d.outcome === "BLOCKED_BY_PATCH" ? "BLOCKED" : d.stage.toUpperCase();
        if (barW > 130) return `T${d.turn_index} ${badge} · ${fmtSec(d.total_turn_ms)}`;
        if (barW > 74) return `T${d.turn_index} ${badge}`;
        return `T${d.turn_index}`;
      });

    // 7. THE HERO VERTICAL MILESTONE PIN: "SEALED @ 0.56s" cutting across BOTH lanes!
    if (data.sealMs && data.sealMs > 0) {
      const sx = x(data.sealMs);
      const pinG = svg.append("g").attr("class", "seal-pin");
      pinG
        .append("line")
        .attr("x1", sx)
        .attr("x2", sx)
        .attr("y1", 24)
        .attr("y2", height - margin.bottom + 2)
        .attr("stroke", tk.emerald)
        .attr("stroke-width", 2);

      const labelText = `SEALED · ${fmtSec(data.sealMs)}`;
      const pillW = Math.max(96, labelText.length * 7.4 + 16);
      const pillX = Math.min(width - margin.right - pillW, Math.max(margin.left, sx - pillW / 2));

      pinG
        .append("rect")
        .attr("x", pillX)
        .attr("y", 4)
        .attr("width", pillW)
        .attr("height", 22)
        .attr("rx", 5)
        .attr("fill", tk.emerald);

      pinG
        .append("text")
        .attr("x", pillX + pillW / 2)
        .attr("y", 19)
        .attr("text-anchor", "middle")
        .attr("fill", "#04150b")
        .attr("font-family", "var(--b3-font-mono)")
        .attr("font-size", 11.5)
        .attr("font-weight", 700)
        .text(labelText);
    }

    // 8. Shared Bottom Millisecond Axis
    const axis = d3
      .axisBottom(x)
      .ticks(ticks.length)
      .tickSize(0)
      .tickPadding(10)
      .tickFormat((d) => (d === 0 ? "0s" : `${(d / 1000).toFixed(1)}s`));

    svg
      .append("g")
      .attr("transform", `translate(0,${height - margin.bottom})`)
      .call(axis)
      .call((g) => g.select(".domain").attr("stroke", tk.grid))
      .call((g) =>
        g
          .selectAll("text")
          .attr("fill", tk.muted)
          .attr("font-family", "var(--b3-font-mono)")
          .attr("font-size", 12),
      );

    // 9. Synchronized Live / Replay Playhead
    this.playheadG = svg.append("g").attr("class", "playhead").style("display", "none");
    this.playheadG
      .append("line")
      .attr("y1", margin.top - 4)
      .attr("y2", height - margin.bottom + 2)
      .attr("stroke", tk.cobalt)
      .attr("stroke-width", 2)
      .attr("stroke-dasharray", "4 2");
    this.playheadG
      .append("circle")
      .attr("cy", margin.top - 4)
      .attr("r", 4)
      .attr("fill", tk.cobalt);

    if (playheadMs !== null) {
      this.setPlayhead(playheadMs);
    }
  }

  setPlayhead(ms) {
    this.playheadMs = ms;
    if (!this.playheadG || !this.xScale) return;
    if (ms === null || !Number.isFinite(ms)) {
      this.playheadG.style("display", "none");
      return;
    }
    const clamped = Math.max(0, Math.min(this.maxMs, ms));
    const px = this.xScale(clamped);
    this.playheadG.style("display", null).attr("transform", `translate(${px},0)`);
  }

  #showTooltip(ev, title, body) {
    if (!this.tooltip) return;
    this.tooltip.hidden = false;
    this.tooltip.innerHTML = `<div class="ca-tt-title">${title}</div><div class="ca-tt-sub" style="white-space:pre-line">${body}</div>`;
    this.#moveTooltip(ev);
  }

  #moveTooltip(ev) {
    if (!this.tooltip) return;
    const rect = this.container.getBoundingClientRect();
    const x = Math.min(rect.width - 260, Math.max(8, ev.clientX - rect.left + 12));
    const y = Math.max(6, ev.clientY - rect.top - 64);
    this.tooltip.style.left = `${x}px`;
    this.tooltip.style.top = `${y}px`;
  }

  #hideTooltip() {
    if (this.tooltip) this.tooltip.hidden = true;
  }
}
