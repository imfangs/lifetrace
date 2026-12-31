// Interactive controller for Lifetrace local HTML viewer.
(function () {
  const C = window.LifetraceCharts;
  const DATA = JSON.parse(document.getElementById("lifetrace-data").textContent);

  const state = {
    day: DATA.default_day,
    hourlyMode: "active", // active | keys
    hourlyView: "chart",  // chart | table
    rightTab: "domains",  // domains | windows | trend
    mainTab: "timeline",  // timeline | snapshots | sources | system
    timelineFilter: "all", // all | focus | away | claude | git | browser | codex | shell
    sourceFilter: "all",
    selectedApp: null,
    hideAuto: true,
    query: "",
    pageLimit: 120,
    drawerItem: null,
  };

  const tooltip = C.createTooltipController();

  function getDayData() {
    return DATA.days[state.day] || Object.values(DATA.days)[0];
  }

  function segSnapshots(seg, dayData) {
    if (!seg) return [];
    if (Array.isArray(seg.snap_ids)) {
      const all = dayData.snapshots || [];
      return seg.snap_ids.map((i) => all[i]).filter(Boolean);
    }
    return seg.snapshots || [];
  }

  function isAutoRecord(rec, summary) {
    const text = (rec && (rec.text || rec.summary)) || summary || "";
    if (rec && rec.subagent) return true;
    if (rec && rec.type === "source.claude.session") return true;
    if (rec && rec.type === "source.codex.session") return true;
    if (text.startsWith("<scheduled-task") || text.startsWith("<side-sessions-event") || text.startsWith("# AGENTS.md instructions")) return true;
    return false;
  }

  function humanSourceName(src) {
    const map = { claude: "Claude", git: "Git", browser: "浏览器", codex: "Codex", shell: "Shell" };
    return map[src] || src;
  }

  function fmtBytes(b) {
    if (!b) return "0 B";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fmtUptime(s) {
    if (!s) return "—";
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  function initTheme() {
    const saved = localStorage.getItem("lifetrace-theme");
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
    updateThemeBtn(theme);
  }

  function updateThemeBtn(theme) {
    const btn = document.getElementById("theme-toggle");
    if (btn) btn.textContent = theme === "dark" ? "浅色" : "深色";
  }

  function toggleTheme() {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("lifetrace-theme", next);
    updateThemeBtn(next);
    renderAll();
  }

  function renderStatusPill() {
    const st = DATA.status || {};
    const pill = document.getElementById("status-pill");
    const ok = Boolean(st.running && st.recording);
    const errs = st.write_errors || 0;
    pill.innerHTML = `<span class="status-dot ${ok ? "" : "off"}"></span><span>${ok ? "录制中" : "未录制"} · PID ${C.escHtml(st.pid || "—")}${errs ? ` · ${errs}错` : ""}</span>`;
  }

  function renderDayNav() {
    const nav = document.getElementById("day-nav");
    const summaries = DATA.day_summaries || [];
    const maxAct = Math.max(3600, ...summaries.map((d) => d.active_s || 0));
    nav.innerHTML = summaries
      .map((d) => {
        const active = d.day === state.day ? "active" : "";
        const pct = Math.min(100, Math.round(((d.active_s || 0) / maxAct) * 100));
        const sub = d.active_s > 0 ? C.fmtDur(d.active_s) : `${d.sources || 0} 源`;
        const shortDate = d.day.slice(5);
        return `<button class="day-chip ${active}" data-day="${C.escHtml(d.day)}">
          <span class="day-chip-date">${C.escHtml(shortDate)}</span>
          <span class="day-chip-meta">${C.escHtml(sub)}</span>
          <span class="day-chip-bar"><span style="width:${pct}%"></span></span>
        </button>`;
      })
      .join("");

    nav.querySelectorAll(".day-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.day = btn.dataset.day;
        state.selectedApp = null;
        state.pageLimit = 120;
        renderAll();
      });
    });
  }

  function renderKPIs(dayData) {
    const stats = dayData.stats || {};
    const totals = stats.totals || {};
    const inputs = dayData.input_totals || {};
    const srcCounts = dayData.source_counts || {};
    const srcTotal = Object.values(srcCounts).reduce((a, b) => a + b, 0);
    const lf = stats.longest_focus;
    const srcBreakdown = Object.entries(srcCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${humanSourceName(k)} ${v}`)
      .join(" · ") || "无外部源";

    document.getElementById("day-title").textContent = `${state.day} 活动详览`;
    document.getElementById("day-subtitle").textContent =
      `本地生成于 ${(DATA.generated_at || "").replace("T", " ")} · 离线零网络 · ${DATA.recorded_days || 0} 天留存（${fmtBytes(DATA.storage_bytes)}）`;

    const cards = [
      {
        label: "有效活跃时长",
        value: C.fmtDur(totals.active_s || 0),
        sub: `追踪 ${C.fmtDur(totals.tracked_s || 0)} · 空闲 ${C.fmtDur(totals.idle_s || 0)}`,
      },
      {
        label: "最长连续专注",
        value: lf ? C.fmtDur(lf.active_s || lf.dur_s) : "—",
        sub: lf
          ? `${lf.app} · 切窗 ${stats.app_switches || 0} · 中断 ${stats.interruptions || 0}`
          : `切窗 ${stats.app_switches || 0} · 深度块 ${stats.deep_focus_blocks || 0}`,
      },
      {
        label: "键盘与指针输入",
        value: C.fmtNum(inputs.keys || 0),
        sub: `点击 ${C.fmtNum(inputs.clicks || 0)} · 滚动 ${C.fmtNum(inputs.scrolls || 0)} · 复制 ${inputs.copies || 0}`,
      },
      {
        label: "多源事件足迹",
        value: C.fmtNum(srcTotal),
        sub: srcBreakdown,
      },
      {
        label: "本地采集明细",
        value: `${totals.segments || 0} 段`,
        sub: `快照 ${(dayData.snapshots || []).length} 条 · 原始事件 ${C.fmtNum(dayData.raw_event_count || 0)}`,
      },
    ];

    document.getElementById("kpi-grid").innerHTML = cards
      .map(
        (c) => `<div class="kpi-card">
        <div class="kpi-label">${C.escHtml(c.label)}</div>
        <div class="kpi-value">${C.escHtml(c.value)}</div>
        <div class="kpi-sub" title="${C.escHtml(c.sub)}">${C.escHtml(c.sub)}</div>
      </div>`
      )
      .join("");
  }

  function renderAppBreakdown(dayData, colorMap) {
    const apps = ((dayData.stats && dayData.stats.by_app) || []).slice(0, 10);
    const el = document.getElementById("apps-list");
    const filterBadge = document.getElementById("app-filter-clear");
    if (filterBadge) {
      filterBadge.style.display = state.selectedApp ? "inline-flex" : "none";
      filterBadge.textContent = `清除筛选：${state.selectedApp || ""}`;
    }

    if (!apps.length) {
      el.innerHTML = `<div class="empty-state">当日无窗口聚焦记录</div>`;
      return;
    }
    const maxS = Math.max(1, ...apps.map((a) => a.active_s || 0));
    el.innerHTML = apps
      .map((a) => {
        const pct = Math.max(2, Math.round(((a.active_s || 0) / maxS) * 100));
        const share = Math.round((a.share || 0) * 100);
        const sel = state.selectedApp === a.app ? "selected" : "";
        return `<div class="bar-row ${sel}" data-app="${C.escHtml(a.app)}">
          <div class="bar-name">
            <span class="legend-dot" style="background:${C.getAppColor(a.app, colorMap)}"></span>
            <span class="bar-name-text" title="${C.escHtml(a.app)}">${C.escHtml(a.app)}</span>
            <span class="bar-name-sub">${a.segments || 0}段</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${C.getAppColor(a.app, colorMap)}"></div></div>
          <div class="bar-stat">${C.fmtDur(a.active_s)} <span style="color:var(--ink-3)">${share}%</span></div>
        </div>`;
      })
      .join("");

    el.querySelectorAll(".bar-row").forEach((row) => {
      row.addEventListener("click", () => toggleAppFilter(row.dataset.app));
    });
  }

  function renderRightCard(dayData, colorMap) {
    const el = document.getElementById("right-breakdown");
    if (state.rightTab === "domains") {
      const domains = ((dayData.stats && dayData.stats.by_domain) || []).slice(0, 10);
      if (!domains.length) {
        el.innerHTML = `<div class="empty-state">当日无浏览器域名统计</div>`;
        return;
      }
      const maxS = Math.max(1, ...domains.map((d) => d.active_s || 0));
      el.innerHTML = domains
        .map((d) => {
          const pct = Math.max(2, Math.round(((d.active_s || 0) / maxS) * 100));
          return `<div class="bar-row" data-q="${C.escHtml(d.host)}">
            <div class="bar-name">
              <span class="bar-name-text mono" style="font-size:12.5px" title="${C.escHtml(d.host)}">${C.escHtml(d.host)}</span>
              <span class="bar-name-sub">${d.segments || 0}段</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:var(--good)"></div></div>
            <div class="bar-stat">${C.fmtDur(d.active_s)}</div>
          </div>`;
        })
        .join("");
      el.querySelectorAll(".bar-row").forEach((row) => {
        row.addEventListener("click", () => setSearch(row.dataset.q));
      });
    } else if (state.rightTab === "windows") {
      const wins = ((dayData.stats && dayData.stats.by_window) || []).slice(0, 10);
      if (!wins.length) {
        el.innerHTML = `<div class="empty-state">当日无窗口标题统计</div>`;
        return;
      }
      const maxS = Math.max(1, ...wins.map((w) => w.active_s || 0));
      el.innerHTML = wins
        .map((w) => {
          const pct = Math.max(2, Math.round(((w.active_s || 0) / maxS) * 100));
          return `<div class="bar-row" data-app="${C.escHtml(w.app)}">
            <div class="bar-name">
              <span class="legend-dot" style="background:${C.getAppColor(w.app, colorMap)}"></span>
              <span class="bar-name-text" title="${C.escHtml(w.title || w.app)}">${C.escHtml(w.title || w.app)}</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${C.getAppColor(w.app, colorMap)}"></div></div>
            <div class="bar-stat">${C.fmtDur(w.active_s)}</div>
          </div>`;
        })
        .join("");
      el.querySelectorAll(".bar-row").forEach((row) => {
        row.addEventListener("click", () => toggleAppFilter(row.dataset.app));
      });
    } else {
      const summaries = (DATA.day_summaries || []).slice().reverse();
      const maxS = Math.max(3600, ...summaries.map((d) => d.active_s || 0));
      el.innerHTML = summaries
        .map((d) => {
          const pct = d.active_s > 0 ? Math.max(3, Math.round((d.active_s / maxS) * 100)) : 0;
          const sel = d.day === state.day ? "selected" : "";
          return `<div class="bar-row ${sel}" data-day="${C.escHtml(d.day)}">
            <div class="bar-name">
              <span class="bar-name-text mono">${C.escHtml(d.day)}</span>
              <span class="bar-name-sub">${d.sources || 0} 源</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:var(--accent)"></div></div>
            <div class="bar-stat">${d.active_s > 0 ? C.fmtDur(d.active_s) : "无录制"}</div>
          </div>`;
        })
        .join("");
      el.querySelectorAll(".bar-row").forEach((row) => {
        row.addEventListener("click", () => {
          state.day = row.dataset.day;
          state.selectedApp = null;
          renderAll();
        });
      });
    }
  }

  function toggleAppFilter(app) {
    state.selectedApp = state.selectedApp === app ? null : app;
    state.pageLimit = 120;
    renderAll();
  }

  function setSearch(q) {
    state.query = q;
    const inp = document.getElementById("global-search");
    if (inp) inp.value = q;
    state.pageLimit = 120;
    renderExplorer(getDayData(), C.buildAppColorMap(getDayData()));
  }

  function matchesQuery(text) {
    if (!state.query.trim()) return true;
    const terms = state.query.trim().toLowerCase().split(/\s+/);
    const hay = (text || "").toLowerCase();
    return terms.every((t) => hay.includes(t));
  }

  function getFilteredTimeline(dayData) {
    const items = (dayData.timeline && dayData.timeline.items) || [];
    const recs = dayData.source_records || {};
    const segs = dayData.segments || {};

    return items.filter((it) => {
      if (state.selectedApp) {
        if (it.kind !== "focus" || it.app !== state.selectedApp) return false;
      }
      if (state.timelineFilter === "focus" && it.kind !== "focus") return false;
      if (state.timelineFilter === "away" && it.kind !== "away") return false;
      if (!["all", "focus", "away"].includes(state.timelineFilter)) {
        if (it.kind !== "source" || it.source !== state.timelineFilter) return false;
      }
      if (it.kind === "source" && state.hideAuto) {
        const full = recs[it.id];
        if (isAutoRecord(full, it.summary)) return false;
      }
      if (state.query.trim()) {
        if (it.kind === "focus") {
          const segTexts = (it.segs || [])
            .map((sid) => {
              const s = segs[sid];
              if (!s) return "";
              return (s.titles || []).map((t) => `${t.title} ${t.url}`).join(" ") +
                " " + segSnapshots(s, dayData).map((sn) => sn.text).join(" ");
            })
            .join(" ");
          return matchesQuery(`${it.app} ${it.title} ${it.bundle} ${segTexts}`);
        }
        if (it.kind === "away") return matchesQuery(`away 离开 ${it.why}`);
        if (it.kind === "source") {
          const full = recs[it.id] || {};
          return matchesQuery(`${it.source} ${it.type} ${it.summary} ${full.text || ""} ${full.title || ""} ${full.url || ""} ${full.subject || ""}`);
        }
      }
      return true;
    });
  }

  function renderExplorer(dayData, colorMap) {
    const filteredTimeline = getFilteredTimeline(dayData);
    const snapshots = (dayData.snapshots || []).filter((sn) => {
      if (state.selectedApp && sn.app !== state.selectedApp) return false;
      return matchesQuery(`${sn.app} ${sn.text} ${sn.why}`);
    });
    const sourceList = Object.values(dayData.source_records || {})
      .filter((rec) => {
        if (state.hideAuto && isAutoRecord(rec)) return false;
        if (state.sourceFilter !== "all" && rec.source !== state.sourceFilter) return false;
        return matchesQuery(`${rec.source} ${rec.type} ${rec.text || ""} ${rec.title || ""} ${rec.url || ""} ${rec.subject || ""} ${rec.command || ""}`);
      })
      .sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));

    document.getElementById("cnt-timeline").textContent = filteredTimeline.length;
    document.getElementById("cnt-snapshots").textContent = snapshots.length;
    document.getElementById("cnt-sources").textContent = sourceList.length;

    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === state.mainTab);
    });

    const filterBar = document.getElementById("explorer-filters");
    const body = document.getElementById("explorer-body");

    if (state.mainTab === "timeline") {
      const srcTypes = Object.keys(dayData.source_counts || {});
      const chips = [
        ["all", "全部"],
        ["focus", "屏幕聚焦"],
        ["away", "离开"],
        ...srcTypes.map((s) => [s, humanSourceName(s)]),
      ];
      filterBar.innerHTML =
        chips
          .map(
            ([k, lbl]) =>
              `<button class="chip ${state.timelineFilter === k ? "active" : ""}" data-f="${C.escHtml(k)}">${C.escHtml(lbl)}</button>`
          )
          .join("") +
        `<label class="chip-toggle"><input type="checkbox" id="toggle-auto" ${state.hideAuto ? "checked" : ""}/>隐藏定时/子代理噪音</label>`;

      filterBar.querySelectorAll(".chip").forEach((ch) => {
        ch.addEventListener("click", () => {
          state.timelineFilter = ch.dataset.f;
          state.pageLimit = 120;
          renderExplorer(dayData, colorMap);
        });
      });
      filterBar.querySelector("#toggle-auto").addEventListener("change", (e) => {
        state.hideAuto = e.target.checked;
        renderExplorer(dayData, colorMap);
      });

      if (!filteredTimeline.length) {
        body.innerHTML = `<div class="empty-state">当前筛选条件下暂无时间线记录</div>`;
        return;
      }

      // Show newest-first for fast inspection of today's progress
      const ordered = filteredTimeline.slice().reverse();
      const visible = ordered.slice(0, state.pageLimit);
      const recs = dayData.source_records || {};
      const segs = dayData.segments || {};

      body.innerHTML =
        `<div class="feed-list">` +
        visible
          .map((it, idx) => {
            if (it.kind === "focus") {
              const tRange = `${(it.start || "").slice(11, 16)}–${(it.end || "").slice(11, 16)}`;
              const snapCnt = (it.segs || []).reduce((acc, sid) => acc + segSnapshots(segs[sid], dayData).length, 0);
              const keysCnt = (it.segs || []).reduce((acc, sid) => acc + ((segs[sid] && segs[sid].totals.keys) || 0), 0);
              const badges = [];
              if (snapCnt) badges.push(`${snapCnt} 快照`);
              if (keysCnt) badges.push(`${C.fmtNum(keysCnt)} 键`);
              return `<div class="feed-item" data-idx="${idx}">
                <div class="feed-time">${C.escHtml(tRange)}</div>
                <div class="feed-marker" style="background:${C.getAppColor(it.app, colorMap)}"></div>
                <div class="feed-body">
                  <div class="feed-head">
                    <span class="feed-app">${C.escHtml(it.app)}</span>
                    ${badges.map((b) => `<span class="feed-badge">${C.escHtml(b)}</span>`).join("")}
                  </div>
                  <div class="feed-title">${C.escHtml(it.title || "（无窗口标题）")}</div>
                </div>
                <div class="feed-right"><div class="feed-dur">${C.fmtDur(it.active_s)}</div><div>共 ${C.fmtDur(it.dur_s)}</div></div>
              </div>`;
            }
            if (it.kind === "away") {
              const tRange = `${(it.start || "").slice(11, 16)}–${(it.end || "").slice(11, 16)}`;
              return `<div class="feed-item" data-idx="${idx}">
                <div class="feed-time">${C.escHtml(tRange)}</div>
                <div class="feed-marker away"></div>
                <div class="feed-body">
                  <div class="feed-head"><span class="feed-app" style="color:var(--ink-2)">离开 / 休眠</span><span class="feed-badge">${C.escHtml(it.why || "away")}</span></div>
                </div>
                <div class="feed-right"><div class="feed-dur" style="color:var(--ink-2)">${C.fmtDur(it.dur_s)}</div></div>
              </div>`;
            }
            const full = recs[it.id] || {};
            const tStr = (it.ts || "").slice(11, 19);
            const title = full.subject || full.title || full.text || it.summary || it.type;
            const extra = full.files_changed != null
              ? `+${full.insertions || 0}/-${full.deletions || 0}`
              : full.browser || (full.visit_duration ? C.fmtDur(full.visit_duration) : "");
            return `<div class="feed-item" data-idx="${idx}">
              <div class="feed-time">${C.escHtml(tStr)}</div>
              <div class="feed-marker circle" style="background:${C.getSourceColor(it.source)}"></div>
              <div class="feed-body">
                <div class="feed-head">
                  <span class="feed-app">${C.escHtml(humanSourceName(it.source))}</span>
                  <span class="feed-badge">${C.escHtml((it.type || "").replace(/^source\.[^.]+\./, ""))}</span>
                </div>
                <div class="feed-title">${C.escHtml(String(title).slice(0, 220))}</div>
              </div>
              <div class="feed-right">${C.escHtml(extra)}</div>
            </div>`;
          })
          .join("") +
        `</div>` +
        (ordered.length > state.pageLimit
          ? `<div class="load-more-wrap"><button class="icon-btn" id="load-more-btn">展开更多（剩余 ${ordered.length - state.pageLimit} 条）</button></div>`
          : "");

      body.querySelectorAll(".feed-item").forEach((row) => {
        row.addEventListener("click", () => openDrawerForTimelineItem(visible[Number(row.dataset.idx)], dayData));
      });
      const more = body.querySelector("#load-more-btn");
      if (more) {
        more.addEventListener("click", () => {
          state.pageLimit += 150;
          renderExplorer(dayData, colorMap);
        });
      }
    } else if (state.mainTab === "snapshots") {
      filterBar.innerHTML = `<span class="card-meta">按最新顺序展示通过 Accessibility 采集的屏幕可读正文快照（点击任意卡片展开全文）</span>`;
      if (!snapshots.length) {
        body.innerHTML = `<div class="empty-state">当日暂无内容快照</div>`;
        return;
      }
      const ordered = snapshots.slice().reverse().slice(0, state.pageLimit);
      body.innerHTML =
        `<div class="snap-grid">` +
        ordered
          .map(
            (sn, idx) => `<div class="snap-card" data-idx="${idx}">
            <div class="snap-head">
              <span><strong style="color:var(--ink)">${C.escHtml(sn.app || "未知应用")}</strong> · ${C.escHtml((sn.ts || "").slice(11, 19))}</span>
              <span>${C.fmtNum(sn.chars)} 字${sn.repeats ? ` · 重复×${sn.repeats}` : ""}</span>
            </div>
            <p class="snap-text">${C.escHtml(sn.text)}</p>
          </div>`
          )
          .join("") +
        `</div>`;
      body.querySelectorAll(".snap-card").forEach((card) => {
        card.addEventListener("click", () => openDrawerForSnapshot(ordered[Number(card.dataset.idx)]));
      });
    } else if (state.mainTab === "sources") {
      const srcTypes = Object.keys(dayData.source_counts || {});
      const chips = [["all", "全部源"], ...srcTypes.map((s) => [s, `${humanSourceName(s)} (${dayData.source_counts[s]})`])];
      filterBar.innerHTML =
        chips
          .map(
            ([k, lbl]) =>
              `<button class="chip ${state.sourceFilter === k ? "active" : ""}" data-sf="${C.escHtml(k)}">${C.escHtml(lbl)}</button>`
          )
          .join("") +
        `<label class="chip-toggle"><input type="checkbox" id="toggle-auto-src" ${state.hideAuto ? "checked" : ""}/>隐藏定时/子代理噪音</label>`;

      filterBar.querySelectorAll(".chip").forEach((ch) => {
        ch.addEventListener("click", () => {
          state.sourceFilter = ch.dataset.sf;
          renderExplorer(dayData, colorMap);
        });
      });
      filterBar.querySelector("#toggle-auto-src").addEventListener("change", (e) => {
        state.hideAuto = e.target.checked;
        renderExplorer(dayData, colorMap);
      });

      if (!sourceList.length) {
        body.innerHTML = `<div class="empty-state">当前筛选条件下无多源记录</div>`;
        return;
      }
      const visible = sourceList.slice(0, state.pageLimit);
      body.innerHTML =
        `<div class="feed-list">` +
        visible
          .map((rec, idx) => {
            const title = rec.subject || rec.title || rec.text || rec.command || rec.url || rec.type;
            const meta = rec.source === "git"
              ? `${(rec.hash || "").slice(0, 7)} · +${rec.insertions || 0}/-${rec.deletions || 0}`
              : rec.source === "browser"
                ? rec.browser || ""
                : (rec.type || "").replace(/^source\.[^.]+\./, "");
            return `<div class="feed-item" data-idx="${idx}">
              <div class="feed-time">${C.escHtml((rec.ts || "").slice(11, 19))}</div>
              <div class="feed-marker circle" style="background:${C.getSourceColor(rec.source)}"></div>
              <div class="feed-body">
                <div class="feed-head">
                  <span class="feed-app">${C.escHtml(humanSourceName(rec.source))}</span>
                  <span class="feed-badge">${C.escHtml(meta)}</span>
                </div>
                <div class="feed-title">${C.escHtml(String(title).slice(0, 240))}</div>
              </div>
              <div class="feed-right">${rec.visit_duration ? C.fmtDur(rec.visit_duration) : ""}</div>
            </div>`;
          })
          .join("") +
        `</div>`;
      body.querySelectorAll(".feed-item").forEach((row) => {
        row.addEventListener("click", () => openDrawerForSourceRecord(visible[Number(row.dataset.idx)]));
      });
    } else {
      filterBar.innerHTML = `<span class="card-meta">录制器运行健康度、权限状态与近 7 日留存明细</span>`;
      const st = DATA.status || {};
      const perm = st.permissions || {};
      const cfg = st.config || {};
      const rows = (DATA.day_summaries || [])
        .map(
          (d) => `<tr>
          <td class="mono">${C.escHtml(d.day)}</td>
          <td class="num">${C.fmtDur(d.active_s)}</td>
          <td class="num">${C.fmtDur(d.tracked_s)}</td>
          <td class="num">${d.segments}</td>
          <td class="num">${C.fmtNum(d.raw_events)}</td>
          <td class="num">${C.fmtNum(d.sources)}</td>
        </tr>`
        )
        .join("");
      body.innerHTML = `
        <div class="detail-kv" style="margin-bottom:16px">
          <div class="kv-box"><div class="kv-k">守护进程 / 级别</div><div class="kv-v">PID ${C.escHtml(st.pid || "—")} · ${C.escHtml(st.level || "—")} · 运行 ${fmtUptime(st.uptime_s)}</div></div>
          <div class="kv-box"><div class="kv-k">资源与错误</div><div class="kv-v">CPU ${(st.cpu_avg_pct || 0).toFixed(2)}% · RSS ${(st.rss_mb || 0).toFixed(1)} MB · ${st.write_errors || 0} 错误</div></div>
          <div class="kv-box"><div class="kv-k">权限状态</div><div class="kv-v">辅助功能 ${perm.accessibility ? "已授权" : "未授权"} · 输入计数 ${perm.input_listen_access ? "已授权" : "未授权"} · 录屏 ${C.escHtml(perm.screen_recording || "never")}</div></div>
          <div class="kv-box"><div class="kv-k">数据目录与策略</div><div class="kv-v">${fmtBytes(DATA.storage_bytes)} · 保留 ${cfg.retention_days || 90} 天 · 空闲 ${cfg.away_after_idle_s || 900}s 转离开</div></div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>日期</th><th class="num">活跃</th><th class="num">追踪</th><th class="num">聚焦段</th><th class="num">原始事件</th><th class="num">外部源</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }
  }

  function openDrawer(title, sub, htmlBody) {
    document.getElementById("drawer-title").textContent = title;
    document.getElementById("drawer-sub").textContent = sub;
    document.getElementById("drawer-body").innerHTML = htmlBody;
    document.getElementById("drawer").classList.add("open");
    document.getElementById("drawer-backdrop").classList.add("open");
  }

  function closeDrawer() {
    document.getElementById("drawer").classList.remove("open");
    document.getElementById("drawer-backdrop").classList.remove("open");
  }

  function openDrawerForTimelineItem(item, dayData) {
    if (item.kind === "source") {
      const full = (dayData.source_records && dayData.source_records[item.id]) || item;
      openDrawerForSourceRecord(full);
      return;
    }
    if (item.kind === "away") {
      openDrawer(
        "离开 / 休眠时段",
        `${(item.start || "").replace("T", " ")} → ${(item.end || "").slice(11, 19)}`,
        `<div class="detail-kv">
          <div class="kv-box"><div class="kv-k">时长</div><div class="kv-v">${C.fmtDur(item.dur_s)}</div></div>
          <div class="kv-box"><div class="kv-k">原因</div><div class="kv-v">${C.escHtml(item.why || "away")}</div></div>
        </div>`
      );
      return;
    }

    const segs = dayData.segments || {};
    const segList = (item.segs || []).map((id) => segs[id]).filter(Boolean);
    const mergedMinutes = segList.flatMap((s) => s.minutes || []);
    const mergedTitles = segList.flatMap((s) => s.titles || []);
    const mergedSnaps = segList.flatMap((s) => segSnapshots(s, dayData));
    const tot = segList.reduce(
      (acc, s) => {
        const t = s.totals || {};
        acc.keys += t.keys || 0;
        acc.clicks += t.clicks || 0;
        acc.scrolls += t.scrolls || 0;
        acc.copies += t.copies || 0;
        acc.pastes += t.pastes || 0;
        return acc;
      },
      { keys: 0, clicks: 0, scrolls: 0, copies: 0, pastes: 0 }
    );

    const sections = [
      `<div class="detail-kv">
        <div class="kv-box"><div class="kv-k">活跃 / 总时长</div><div class="kv-v">${C.fmtDur(item.active_s)} / ${C.fmtDur(item.dur_s)}</div></div>
        <div class="kv-box"><div class="kv-k">键盘与鼠标</div><div class="kv-v">${C.fmtNum(tot.keys)} 键 · ${C.fmtNum(tot.clicks)} 点击 · ${C.fmtNum(tot.scrolls)} 滚动</div></div>
        <div class="kv-box"><div class="kv-k">剪贴板</div><div class="kv-v">复制 ${tot.copies} · 粘贴 ${tot.pastes}</div></div>
        <div class="kv-box"><div class="kv-k">窗口 / Bundle</div><div class="kv-v mono" style="font-size:12px">${C.escHtml(item.bundle || "—")}</div></div>
      </div>`,
    ];

    if (mergedMinutes.length) {
      sections.push(`<div><h4 class="detail-section-title">逐分钟输入节拍（${mergedMinutes.length} 分钟）</h4>${C.renderSegmentMinuteSparkline(mergedMinutes)}</div>`);
    }
    if (mergedTitles.length) {
      sections.push(
        `<div><h4 class="detail-section-title">窗口标题演变（${mergedTitles.length}）</h4>` +
        mergedTitles
          .map(
            (t) => `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:12.5px">
            <span class="mono" style="color:var(--ink-3);margin-right:8px">${C.escHtml((t.ts || "").slice(11, 19))}</span>
            <span>${C.escHtml(t.title || t.url)}</span>
            ${t.url ? `<div class="mono" style="font-size:11px;color:var(--ink-3);word-break:break-all">${C.escHtml(t.url)}</div>` : ""}
          </div>`
          )
          .join("") +
        `</div>`
      );
    }
    if (mergedSnaps.length) {
      sections.push(
        `<div><h4 class="detail-section-title">屏幕正文快照（${mergedSnaps.length}）</h4>` +
        mergedSnaps
          .map(
            (sn) => `<div style="margin-bottom:10px">
            <div style="font-size:11.5px;color:var(--ink-3);margin-bottom:4px" class="mono">${C.escHtml((sn.ts || "").slice(11, 19))} · ${sn.chars}字 · ${C.escHtml(sn.why || "snapshot")}${sn.repeats ? ` · 重复×${sn.repeats}` : ""}</div>
            <pre class="code-block">${C.escHtml(sn.text)}</pre>
          </div>`
          )
          .join("") +
        `</div>`
      );
    }

    openDrawer(
      `${item.app} · ${item.title || "聚焦片段"}`,
      `${(item.start || "").slice(0, 19).replace("T", " ")} → ${(item.end || "").slice(11, 19)} · seg ${(item.segs || []).join(", ")}`,
      sections.join("")
    );
  }

  function openDrawerForSnapshot(sn) {
    openDrawer(
      `${sn.app || "屏幕快照"}`,
      `${(sn.ts || "").replace("T", " ")} · ${sn.chars} 字 · seg ${sn.seg || "—"}`,
      `<pre class="code-block" style="max-height:70vh">${C.escHtml(sn.text)}</pre>`
    );
  }

  function openDrawerForSourceRecord(rec) {
    const title = rec.subject || rec.title || humanSourceName(rec.source || "记录");
    const bodyText = rec.text || rec.command || "";
    const metaPairs = Object.entries(rec)
      .filter(([k]) => !["text", "command", "id"].includes(k))
      .map(([k, v]) => `<div class="kv-box"><div class="kv-k">${C.escHtml(k)}</div><div class="kv-v" style="font-size:12.5px">${C.escHtml(typeof v === "object" ? JSON.stringify(v) : String(v))}</div></div>`)
      .join("");
    openDrawer(
      `${humanSourceName(rec.source || "")} · ${String(title).slice(0, 72)}`,
      `${(rec.ts || "").replace("T", " ")} · ${rec.type || ""}`,
      `${bodyText ? `<div><h4 class="detail-section-title">完整正文</h4><pre class="code-block">${C.escHtml(bodyText)}</pre></div>` : ""}
       <div><h4 class="detail-section-title">字段明细</h4><div class="detail-kv">${metaPairs}</div></div>`
    );
  }

  function renderAll() {
    const dayData = getDayData();
    const colorMap = C.buildAppColorMap(dayData);
    renderStatusPill();
    renderDayNav();
    renderKPIs(dayData);
    C.renderDayRibbon(
      document.getElementById("day-ribbon"),
      document.getElementById("ribbon-legend"),
      dayData,
      colorMap,
      tooltip,
      (block) => openDrawerForTimelineItem(block, dayData),
      toggleAppFilter,
      state.selectedApp
    );
    C.renderHourlyChart(
      document.getElementById("hourly-chart"),
      dayData,
      state.hourlyMode,
      state.hourlyView,
      tooltip
    );
    renderAppBreakdown(dayData, colorMap);
    renderRightCard(dayData, colorMap);
    renderExplorer(dayData, colorMap);
  }

  function bindEvents() {
    document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
    document.getElementById("status-pill").addEventListener("click", () => {
      state.mainTab = "system";
      renderExplorer(getDayData(), C.buildAppColorMap(getDayData()));
      document.getElementById("explorer-card").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    const liveBtn = document.getElementById("live-refresh");
    if (DATA.live_mode && liveBtn) {
      liveBtn.style.display = "inline-flex";
      liveBtn.addEventListener("click", () => window.location.reload());
    }

    document.getElementById("app-filter-clear").addEventListener("click", () => {
      state.selectedApp = null;
      renderAll();
    });

    document.getElementById("global-search").addEventListener("input", (e) => {
      state.query = e.target.value;
      state.pageLimit = 120;
      renderExplorer(getDayData(), C.buildAppColorMap(getDayData()));
    });

    document.querySelectorAll("[data-hourly-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.hourlyMode = btn.dataset.hourlyMode;
        document.querySelectorAll("[data-hourly-mode]").forEach((b) => b.classList.toggle("active", b === btn));
        C.renderHourlyChart(document.getElementById("hourly-chart"), getDayData(), state.hourlyMode, state.hourlyView, tooltip);
      });
    });

    document.querySelectorAll("[data-hourly-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.hourlyView = btn.dataset.hourlyView;
        document.querySelectorAll("[data-hourly-view]").forEach((b) => b.classList.toggle("active", b === btn));
        C.renderHourlyChart(document.getElementById("hourly-chart"), getDayData(), state.hourlyMode, state.hourlyView, tooltip);
      });
    });

    document.querySelectorAll("[data-right-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.rightTab = btn.dataset.rightTab;
        document.querySelectorAll("[data-right-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        renderRightCard(getDayData(), C.buildAppColorMap(getDayData()));
      });
    });

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mainTab = btn.dataset.tab;
        state.pageLimit = 120;
        renderExplorer(getDayData(), C.buildAppColorMap(getDayData()));
      });
    });

    document.getElementById("drawer-close").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeDrawer();
      if ((e.key === "/" || (e.key === "k" && (e.metaKey || e.ctrlKey))) && document.activeElement.tagName !== "INPUT") {
        e.preventDefault();
        document.getElementById("global-search").focus();
      }
      if ((e.key === "[" || e.key === "]") && document.activeElement.tagName !== "INPUT") {
        const days = (DATA.day_summaries || []).map((d) => d.day);
        const cur = days.indexOf(state.day);
        if (cur >= 0) {
          const next = e.key === "[" ? Math.min(days.length - 1, cur + 1) : Math.max(0, cur - 1);
          if (next !== cur) {
            state.day = days[next];
            state.selectedApp = null;
            renderAll();
          }
        }
      }
    });
  }

  initTheme();
  bindEvents();
  renderAll();
})();
