/**
 * Cyber Arena v3 — Concept A / B Borderless Hairline D3 OODA Race Strip
 * Top track: External Red Cloud sequential turns sliced by the vertical SEALED pin.
 * Bottom strip: 24 / 40 precision vertical cobalt Firecracker microVM completion ticks.
 */

function fmtMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export class OodaTimelineD3 {
  constructor(container, tooltipEl) {
    this.container = container;
    this.tooltip = tooltipEl;
    this.battle = null;
    this.playheadMs = null;
    this.maxMs = 4200;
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
      track: dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
      muted: dark ? "#8d96a8" : "#646a76",
      cobalt: dark ? "#4d86ff" : "#245eff",
      cobaltSoft: dark ? "rgba(77,134,255,0.28)" : "rgba(36,94,255,0.22)",
      emerald: dark ? "#1ad179" : "#00a854",
      emeraldText: dark ? "#3fe090" : "#007d40",
      coralA: dark ? "#ff5c70" : "#ff6b7c",
      coralB: dark ? "#e52d46" : "#ef3349",
    };
  }

  renderEmpty() {
    const d3 = window.d3;
    if (!d3) return;
    const width = Math.max(300, this.container.clientWidth || 540);
    const height = 68;
    const tk = this.#tokens();

    this.container.innerHTML = "";
    const svg = d3.select(this.container).append("svg").attr("viewBox", `0 0 ${width} ${height}`);

    // Quiet standby top track
    svg
      .append("rect")
      .attr("x", 0)
      .attr("y", 24)
      .attr("width", width)
      .attr("height", 8)
      .attr("rx", 4)
      .attr("fill", tk.track);

    // 40 quiet placeholder precision micro-ticks (Concept A signature!)
    const ticks = d3.range(40);
    const step = width / 40;
    svg
      .selectAll("rect.idle-tick")
      .data(ticks)
      .join("rect")
      .attr("x", (d) => d * step + step * 0.35)
      .attr("y", 42)
      .attr("width", 2)
      .attr("height", 13)
      .attr("rx", 1)
      .attr("fill", tk.cobaltSoft);

    svg
      .append("text")
      .attr("x", 0)
      .attr("y", 14)
      .attr("fill", tk.muted)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 11.5)
      .text("OODA RACE · LAUNCH TO MEASURE LIVE");
  }

  #normalize(battle) {
    const m = battle.metrics || {};
    const bootMs = Math.max(10, m.parent_boot_ms || 15);
    const sealMs = battle.sealed_at_ms || m.time_to_seal_ms || null;

    let redCur = 0;
    const redSpans = (battle.red_turns || []).map((t) => {
      const dur = Math.max(100, t.total_turn_ms || 750);
      const start = Number.isFinite(t.started_offset_ms) ? t.started_offset_ms : redCur;
      const end = Number.isFinite(t.finished_offset_ms) ? Math.max(start + 80, t.finished_offset_ms) : start + dur;
      redCur = end + 15;
      return { ...t, start, end };
    });

    const agents = (battle.blue_agents || []).map((a, idx) => {
      const fallbackEnd = bootMs + 140 + (a.wave - 1) * 340 + (idx % 8) * 32;
      const end = Number.isFinite(a.finished_offset_ms) ? a.finished_offset_ms : fallbackEnd;
      return { ...a, end };
    });

    const maxRed = redSpans.reduce((acc, r) => Math.max(acc, r.end), 0);
    const maxBlue = Math.max(sealMs || 0, agents.reduce((acc, a) => Math.max(acc, a.end), 0));
    const maxMs = Math.max(1200, Math.ceil(Math.max(maxRed, maxBlue, m.wall_clock_ms || 0) * 1.05));
    return { sealMs, redSpans, agents, maxMs };
  }

  render(battle, playheadMs = null) {
    this.battle = battle;
    this.playheadMs = playheadMs;
    const d3 = window.d3;
    if (!d3 || !battle) return;

    const tk = this.#tokens();
    const data = this.#normalize(battle);
    this.maxMs = data.maxMs;

    const width = Math.max(300, this.container.clientWidth || 560);
    const height = 68;
    const x = d3.scaleLinear().domain([0, data.maxMs]).range([2, width - 2]);
    this.xScale = x;

    this.container.innerHTML = "";
    const svg = d3.select(this.container).append("svg").attr("viewBox", `0 0 ${width} ${height}`);

    // Soft coral gradient matching Concept A
    const defs = svg.append("defs");
    const grad = defs.append("linearGradient").attr("id", "ca-red-grad").attr("x1", "0%").attr("x2", "100%");
    grad.append("stop").attr("offset", "0%").attr("stop-color", tk.coralA);
    grad.append("stop").attr("offset", "100%").attr("stop-color", tk.coralB);

    // 1. Background pill rail
    svg
      .append("rect")
      .attr("x", 2)
      .attr("y", 25)
      .attr("width", width - 4)
      .attr("height", 9)
      .attr("rx", 4.5)
      .attr("fill", tk.track);

    // 2. External Red Team sequential turn bars (clean rounded coral segments!)
    svg
      .selectAll("rect.red-seg")
      .data(data.redSpans)
      .join("rect")
      .attr("class", "red-seg")
      .attr("x", (d) => x(d.start))
      .attr("y", 25)
      .attr("width", (d) => Math.max(8, x(d.end) - x(d.start) - 3))
      .attr("height", 9)
      .attr("rx", 4.5)
      .attr("fill", "url(#ca-red-grad)")
      .attr("opacity", (d) => (d.outcome.startsWith("BLOCKED") ? 0.85 : 0.98))
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(
          ev,
          `Railway Turn ${d.turn_index} · ${d.stage.toUpperCase()}`,
          `${d.outcome.replaceAll("_", " ")} · ${fmtMs(d.total_turn_ms)} (LLM ${fmtMs(d.llm_ms)} · WAN ${fmtMs(d.network_rtt_ms)})`,
        ),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // 3. Precision Vertical Cobalt Firecracker MicroVM Completion Ticks (Concept A signature barcode!)
    const totalSlots = Math.max(24, data.agents.length);
    const slotStep = (width - 8) / totalSlots;

    svg
      .selectAll("rect.vm-tick")
      .data(data.agents)
      .join("rect")
      .attr("class", "vm-tick")
      .attr("x", (d, i) => 4 + i * slotStep + slotStep * 0.3)
      .attr("y", (d) => (d.status === "winner" ? 40 : 43))
      .attr("width", (d) => (d.status === "winner" ? 3 : 2))
      .attr("height", (d) => (d.status === "winner" ? 17 : 13))
      .attr("rx", 1)
      .attr("fill", (d) =>
        d.status === "winner"
          ? tk.emerald
          : d.status === "verified" || d.status === "running"
            ? tk.cobalt
            : tk.cobaltSoft,
      )
      .style("cursor", "pointer")
      .on("mouseenter", (ev, d) =>
        this.#showTooltip(
          ev,
          `${d.id} · ${d.role}${d.status === "winner" ? " ★ SEALED" : ""}`,
          `${fmtMs(d.duration_ms)} · ${d.tests_passed}/${d.tests_total} tests · ${d.sandbox_id || "queued"}`,
        ),
      )
      .on("mousemove", (ev) => this.#moveTooltip(ev))
      .on("mouseleave", () => this.#hideTooltip());

    // 4. Razor-Sharp Vertical Emerald SEALED Line + Top Mono Label (Concept A & B!)
    if (data.sealMs && data.sealMs > 0) {
      const sx = Math.max(12, Math.min(width - 12, x(data.sealMs)));
      svg
        .append("line")
        .attr("x1", sx)
        .attr("x2", sx)
        .attr("y1", 16)
        .attr("y2", 62)
        .attr("stroke", tk.emerald)
        .attr("stroke-width", 1.75);

      const lblText = `SEALED · ${fmtMs(data.sealMs)}`;
      const anchor = sx > width - 120 ? "end" : "start";
      const tx = anchor === "end" ? sx - 6 : sx + 6;

      if (tk.dark) {
        // Concept B emerald pill header above vertical seal beam
        const pw = lblText.length * 7.0 + 14;
        const px = anchor === "end" ? sx - pw : sx;
        svg
          .append("rect")
          .attr("x", px)
          .attr("y", 0)
          .attr("width", pw)
          .attr("height", 17)
          .attr("rx", 4)
          .attr("fill", tk.emerald);
        svg
          .append("text")
          .attr("x", px + pw / 2)
          .attr("y", 12)
          .attr("text-anchor", "middle")
          .attr("fill", "#04160c")
          .attr("font-family", "var(--b3-font-mono)")
          .attr("font-size", 11)
          .attr("font-weight", 700)
          .text(lblText);
      } else {
        // Concept A ultra-clean editorial green mono label beside vertical seal hairline
        svg
          .append("text")
          .attr("x", tx)
          .attr("y", 13)
          .attr("text-anchor", anchor)
          .attr("fill", tk.emeraldText)
          .attr("font-family", "var(--b3-font-mono)")
          .attr("font-size", 11.5)
          .attr("font-weight", 600)
          .text(lblText);
      }
    }

    // Subtle right total duration readout
    const wallLabel = fmtMs(battle.metrics?.red_total_ms || battle.metrics?.wall_clock_ms || data.maxMs);
    svg
      .append("text")
      .attr("x", width - 2)
      .attr("y", 13)
      .attr("text-anchor", "end")
      .attr("fill", tk.muted)
      .attr("font-family", "var(--b3-font-mono)")
      .attr("font-size", 11.5)
      .text(`${data.redSpans.length} turns · ${wallLabel}`);

    // 5. Synchronized Playhead (shown during 1/4x Replay!)
    this.playheadG = svg.append("g").style("display", "none");
    this.playheadG
      .append("line")
      .attr("y1", 16)
      .attr("y2", 62)
      .attr("stroke", tk.cobalt)
      .attr("stroke-width", 1.75)
      .attr("stroke-dasharray", "3 2");
    this.playheadG.append("circle").attr("cy", 16).attr("r", 3.5).attr("fill", tk.cobalt);

    if (playheadMs !== null) this.setPlayhead(playheadMs);
  }

  setPlayhead(ms) {
    this.playheadMs = ms;
    if (!this.playheadG || !this.xScale) return;
    if (ms === null || !Number.isFinite(ms)) {
      this.playheadG.style("display", "none");
      return;
    }
    const px = this.xScale(Math.max(0, Math.min(this.maxMs, ms)));
    this.playheadG.style("display", null).attr("transform", `translate(${px},0)`);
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
    const x = Math.min(rect.width - 240, Math.max(4, ev.clientX - rect.left - 40));
    this.tooltip.style.left = `${x}px`;
    this.tooltip.style.top = `-68px`;
  }

  #hideTooltip() {
    if (this.tooltip) this.tooltip.hidden = true;
  }
}
