// Pure SVG charts & visual components for Lifetrace local HTML viewer.
(function (global) {
  const PALETTE_LIGHT = [
    "#2563eb", "#d97706", "#0d9488", "#7c3aed",
    "#e11d48", "#4f46e5", "#65a30d", "#64748b",
  ];
  const PALETTE_DARK = [
    "#60a5fa", "#fbbf24", "#2dd4bf", "#a78bfa",
    "#fb7185", "#818cf8", "#a3e635", "#94a3b8",
  ];

  const SOURCE_COLORS = {
    light: { claude: "#2563eb", git: "#0d9488", browser: "#d97706", codex: "#7c3aed", shell: "#64748b" },
    dark:  { claude: "#60a5fa", git: "#2dd4bf", browser: "#fbbf24", codex: "#a78bfa", shell: "#94a3b8" },
  };

  function isDark() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  function buildAppColorMap(dayData) {
    const pal = isDark() ? PALETTE_DARK : PALETTE_LIGHT;
    const map = {};
    const apps = (dayData.stats && dayData.stats.by_app) || [];
    apps.forEach((a, idx) => {
      map[a.app] = pal[Math.min(idx, pal.length - 1)];
    });
    return map;
  }

  function getAppColor(appName, colorMap) {
    if (colorMap[appName]) return colorMap[appName];
    const pal = isDark() ? PALETTE_DARK : PALETTE_LIGHT;
    return pal[pal.length - 1];
  }

  function getSourceColor(src) {
    const set = isDark() ? SOURCE_COLORS.dark : SOURCE_COLORS.light;
    return set[src] || (isDark() ? "#94a3b8" : "#64748b");
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h}h ${rem}m` : `${h}h`;
  }

  function fmtNum(n) {
    return (n || 0).toLocaleString("en-US");
  }

  function parseMinutesOfDay(iso) {
    if (!iso || iso.length < 16) return null;
    const hh = parseInt(iso.slice(11, 13), 10);
    const mm = parseInt(iso.slice(14, 16), 10);
    const ss = iso.length >= 19 ? parseInt(iso.slice(17, 19), 10) : 0;
    if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
    return hh * 60 + mm + (Number.isNaN(ss) ? 0 : ss / 60);
  }

  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function createTooltipController() {
    const el = document.getElementById("chart-tooltip");
    return {
      show(evt, title, sub) {
        el.innerHTML = `<div class="tt-title">${escHtml(title)}</div>${sub ? `<div class="tt-sub">${escHtml(sub)}</div>` : ""}`;
        el.classList.add("show");
        const pad = 14;
        const x = Math.min(window.innerWidth - 316, evt.clientX + pad);
        const y = Math.max(10, evt.clientY - 56);
        el.style.left = `${Math.max(10, x)}px`;
        el.style.top = `${y}px`;
      },
      hide() {
        el.classList.remove("show");
      },
    };
  }

  function renderDayRibbon(container, legendContainer, dayData, colorMap, tooltip, onBlockClick, onAppFilter, selectedApp) {
    const items = (dayData.timeline && dayData.timeline.items) || [];
    const blocks = items.filter((it) => it.kind === "focus" || it.kind === "away");

    const topApps = ((dayData.stats && dayData.stats.by_app) || []).slice(0, 6);
    legendContainer.innerHTML = topApps
      .map((a) => {
        const activeStyle = selectedApp === a.app ? "font-weight:700;text-decoration:underline;" : "";
        return `<span class="legend-item" data-app="${escHtml(a.app)}" style="${activeStyle}"><span class="legend-dot" style="background:${getAppColor(a.app, colorMap)}"></span>${escHtml(a.app)}</span>`;
      })
      .join("");
    legendContainer.querySelectorAll(".legend-item").forEach((el) => {
      el.addEventListener("click", () => onAppFilter(el.dataset.app));
    });

    if (!blocks.length) {
      container.innerHTML = `<div class="empty-state" style="padding:18px 0">当日暂无屏幕聚焦录制片段（仅记录多源事件或未开启录制）</div>`;
      return;
    }

    const W = 1000;
    const H = 26;
    const barY = 2;
    const barH = 22;
    const parts = [
      `<svg class="svg-chart" style="height:26px" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="24小时聚焦时间轴色带">`,
      `<rect x="0" y="${barY}" width="${W}" height="${barH}" rx="6" fill="var(--surface-2)"/>`,
    ];

    blocks.forEach((b, idx) => {
      const m0 = parseMinutesOfDay(b.start);
      const m1 = parseMinutesOfDay(b.end);
      if (m0 == null || m1 == null) return;
      const x = (m0 / 1440) * W;
      const w = Math.max(2, ((Math.max(m1, m0 + 0.3) - m0) / 1440) * W);
      const fill = b.kind === "away" ? "var(--away)" : getAppColor(b.app, colorMap);
      const dim = selectedApp && b.kind === "focus" && b.app !== selectedApp ? 0.18 : 1;
      parts.push(
        `<rect class="ribbon-seg" data-idx="${idx}" x="${x.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" rx="2" fill="${fill}" opacity="${dim}" style="cursor:pointer"/>`
      );
    });

    parts.push(`</svg>`);
    const tickLabels = ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00", "24:00"];
    parts.push(`<div class="ribbon-ticks">${tickLabels.map((t) => `<span>${t}</span>`).join("")}</div>`);
    container.innerHTML = parts.join("");

    container.querySelectorAll(".ribbon-seg").forEach((rect) => {
      const b = blocks[Number(rect.dataset.idx)];
      rect.addEventListener("mousemove", (e) => {
        const range = `${(b.start || "").slice(11, 16)}–${(b.end || "").slice(11, 16)}`;
        if (b.kind === "away") {
          tooltip.show(e, `离开 · ${fmtDur(b.dur_s)}`, `${range} (${b.why || "away"})`);
        } else {
          tooltip.show(e, `${b.app} · 活跃 ${fmtDur(b.active_s)}`, `${range} · ${b.title || "无窗口标题"}`);
        }
      });
      rect.addEventListener("mouseleave", () => tooltip.hide());
      rect.addEventListener("click", () => onBlockClick(b));
    });
  }

  function renderHourlyChart(container, dayData, mode, viewType, tooltip) {
    const activeByHour = (dayData.stats && dayData.stats.active_by_hour) || new Array(24).fill(0);
    const hourlyInputs = dayData.hourly_inputs || Array.from({ length: 24 }, () => ({ keys: 0, clicks: 0, scrolls: 0 }));

    if (viewType === "table") {
      const rows = [];
      for (let h = 0; h < 24; h++) {
        const act = activeByHour[h] || 0;
        const inp = hourlyInputs[h] || { keys: 0, clicks: 0, scrolls: 0 };
        if (act === 0 && inp.keys === 0 && inp.clicks === 0) continue;
        rows.push(
          `<tr><td class="mono">${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00</td>` +
          `<td class="num">${(act / 60).toFixed(1)}m</td>` +
          `<td class="num">${fmtNum(inp.keys)}</td>` +
          `<td class="num">${fmtNum(inp.clicks)}</td>` +
          `<td class="num">${fmtNum(inp.scrolls)}</td></tr>`
        );
      }
      container.innerHTML = rows.length
        ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>时段</th><th class="num">活跃分钟</th><th class="num">击键</th><th class="num">点击</th><th class="num">滚动</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`
        : `<div class="empty-state">当日暂无按小时统计数据</div>`;
      return;
    }

    const values = mode === "keys"
      ? hourlyInputs.map((x) => x.keys || 0)
      : activeByHour.map((s) => (s || 0) / 60);

    const maxVal = mode === "keys"
      ? Math.max(100, ...values)
      : Math.max(15, Math.min(60, Math.ceil(Math.max(...values, 1) / 10) * 10));

    const W = 1000;
    const H = 176;
    const padL = 38;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const slotW = plotW / 24;
    const barW = Math.max(10, slotW - 10);
    const fill = mode === "keys" ? "var(--good)" : "var(--accent)";

    const parts = [`<svg class="svg-chart" viewBox="0 0 ${W} ${H}" aria-label="每小时节律图">`];

    // 3 clean horizontal gridlines
    const ticks = [0, maxVal / 2, maxVal];
    ticks.forEach((tv) => {
      const y = padT + plotH - (tv / maxVal) * plotH;
      const lbl = mode === "keys" ? (tv >= 1000 ? `${(tv / 1000).toFixed(1)}k` : `${Math.round(tv)}`) : `${Math.round(tv)}m`;
      parts.push(`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="${tv === 0 ? "" : "3 3"}"/>`);
      parts.push(`<text x="${padL - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--ink-3)" font-size="10.5" font-family="var(--font-mono)">${lbl}</text>`);
    });

    for (let h = 0; h < 24; h++) {
      const v = values[h];
      const cx = padL + h * slotW + slotW / 2;
      const x = cx - barW / 2;
      const bh = v > 0 ? Math.max(3, (Math.min(v, maxVal) / maxVal) * plotH) : 0;
      const y = padT + plotH - bh;

      // Wide invisible hit area for effortless hover
      parts.push(`<rect class="hr-hit" data-h="${h}" x="${(padL + h * slotW).toFixed(1)}" y="${padT}" width="${slotW.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:pointer"/>`);
      if (bh > 0) {
        parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${fill}" opacity="0.88" pointer-events="none"/>`);
      }
      if (h % 2 === 0) {
        parts.push(`<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--ink-3)" font-size="10.5" font-family="var(--font-mono)">${String(h).padStart(2, "0")}</text>`);
      }
    }

    parts.push(`</svg>`);
    container.innerHTML = parts.join("");

    container.querySelectorAll(".hr-hit").forEach((el) => {
      const h = Number(el.dataset.h);
      el.addEventListener("mousemove", (e) => {
        const actMin = ((activeByHour[h] || 0) / 60).toFixed(1);
        const inp = hourlyInputs[h] || { keys: 0, clicks: 0, scrolls: 0 };
        const title = `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00 · 活跃 ${actMin}m`;
        const sub = `击键 ${fmtNum(inp.keys)} · 点击 ${fmtNum(inp.clicks)} · 滚动 ${fmtNum(inp.scrolls)}`;
        tooltip.show(e, title, sub);
      });
      el.addEventListener("mouseleave", () => tooltip.hide());
    });
  }

  function renderSegmentMinuteSparkline(minutes) {
    if (!minutes || !minutes.length) return "";
    const maxK = Math.max(10, ...minutes.map((m) => (m.k || 0) + (m.c || 0) * 4));
    const W = 480;
    const H = 74;
    const slotW = Math.min(28, (W - 8) / minutes.length);
    const barW = Math.max(4, slotW - 3);
    const bars = minutes
      .map((m, i) => {
        const val = (m.k || 0) + (m.c || 0) * 4;
        const bh = val > 0 ? Math.max(3, (val / maxK) * 48) : 2;
        const x = 4 + i * slotW;
        const y = 54 - bh;
        const lbl = i === 0 || i === minutes.length - 1 || i % Math.max(1, Math.floor(minutes.length / 5)) === 0
          ? `<text x="${(x + barW / 2).toFixed(1)}" y="69" text-anchor="middle" fill="var(--ink-3)" font-size="9.5" font-family="var(--font-mono)">${escHtml(m.t)}</text>`
          : "";
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="var(--accent)" opacity="${val > 0 ? 0.85 : 0.2}"><title>${escHtml(m.t)} · 击键 ${m.k} / 点击 ${m.c} / 滚动 ${m.s}</title></rect>${lbl}`;
      })
      .join("");
    return `<svg class="svg-chart" viewBox="0 0 ${W} ${H}">${bars}</svg>`;
  }

  global.LifetraceCharts = {
    buildAppColorMap,
    getAppColor,
    getSourceColor,
    fmtDur,
    fmtNum,
    escHtml,
    createTooltipController,
    renderDayRibbon,
    renderHourlyChart,
    renderSegmentMinuteSparkline,
  };
})(window);
