"use strict";
(() => {
  window.AdminModuleRegistry.define("analytics", ctx => {
    const App = ctx.App;
    const vi = ctx.vi;
    const words = ctx.words;
    const root = ctx.root;
    const panel = ctx.panel;
    const node = ctx.node;
    const button = ctx.button;
    const input = ctx.input;
    const select = ctx.select;
    const cell = ctx.cell;
    const table = ctx.table;
    const field = ctx.field;
    let generation = 0,
      detailGeneration = 0,
      detailInfinite = null;
    const reads = new Set();
    const request = async (path, options = {}) => {
      if (options.method && options.method !== "GET") return ctx.request(path, options);
      const controller = new AbortController(),
        current = generation;
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      reads.add(controller);
      try {
        const value = await ctx.request(path, { ...options, signal: controller.signal });
        if (current !== generation) throw new DOMException("View disposed", "AbortError");
        return value;
      } finally {
        reads.delete(controller);
        options.signal?.removeEventListener("abort", abort);
      }
    };
    const cancelReads = () => {
      generation++;
      detailGeneration++;
      detailInfinite?.destroy();
      detailInfinite = null;
      for (const c of reads) c.abort();
      reads.clear();
    };
    const note = ctx.note;
    const perform = ctx.perform;
    const heading = ctx.heading;
    const empty = ctx.empty;
    const formatted = ctx.formatted;
    const valueText = ctx.valueText;
    const parseValue = ctx.parseValue;
    const durationText = ctx.durationText;
    const hasGrant = ctx.hasGrant;
    const show = ctx.show;
    const loadScript = ctx.loadScript;
    const loadScripts = ctx.loadScripts;
    const TABLE_PAGE_SIZE = ctx.TABLE_PAGE_SIZE;
    const at = (key, vars) => App.t(["analytics_v2", key].join("."), vars);
    const accountName = u => (u ? u.name || u.username || u.email || String(u._id || "") : at("guest"));
    const sourceText = source => {
      const kinds = ["affiliate", "google", "facebook", "zalo", "direct", "other", "unknown"];
      const kind = kinds.includes(source?.kind) ? source.kind : "unknown";
      const extra =
        kind === "affiliate"
          ? source.affiliateName || source.affiliateUserId
          : kind === "other"
            ? source.host || source.campaignSource
            : "";
      return at(kind) + (extra ? " · " + extra : "");
    };
    let analyticsDataCleanup = null;
    let analyticsOnlineHandler = null;
    let analyticsConnectHandler = null;
    let analyticsDisconnectHandler = null;
    let analyticsChart = null;
    let chartThemeObserver = null;
    const destroyAnalyticsChart = () => {
      chartThemeObserver?.disconnect();
      chartThemeObserver = null;
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
      }
      analyticsChart = null;
    };
    let auditCleanup = null;
    let healthCleanup = null;
    let tasksCleanup = null;
    let updatesCleanup = null;
    let sshCleanup = null;
    const stopSystemLogsLive = () => {};
    async function analyticsDashboard(days = 7) {
      cancelReads();
      analyticsDataCleanup?.();
      analyticsDataCleanup = null;
      stopSystemLogsLive();
      window.__layoutEditorCleanup?.();
      auditCleanup?.();
      auditCleanup = null;
      window.__adminOperationsCleanup?.();
      window.__adminOperationsCleanup = null;
      healthCleanup?.();
      healthCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (analyticsOnlineHandler) {
        window.removeEventListener("analytics:online", analyticsOnlineHandler);
        analyticsOnlineHandler = null;
      }
      if (analyticsConnectHandler) {
        window.App?.socket?.off("connect", analyticsConnectHandler);
        analyticsConnectHandler = null;
      }
      if (analyticsDisconnectHandler) {
        window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        analyticsDisconnectHandler = null;
      }
      destroyAnalyticsChart();

      let header = panel.querySelector("[data-analytics-header]");
      if (!header) panel.replaceChildren();
      panel.setAttribute("aria-busy", "true");
      const current = generation;
      const [data, tracking] = await Promise.all([
        request("/api/admin/analytics/dashboard?days=" + days),
        request("/api/admin/analytics/tracking")
      ]).finally(() => {
        if (current === generation) panel.removeAttribute("aria-busy");
      });
      if (!ctx.isActive("analytics") || current !== generation) return;

      if (!header) {
        header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
        header.dataset.analyticsHeader = "1";
        const title = node("h2", App.t("frontend.analytics.traffic_analytics"), "fs-2 fw-bold mb-0");
        const ranges = node("div", "", "d-flex flex-wrap gap-1 bg-light rounded p-1");
        ranges.setAttribute("role", "group");
        ranges.setAttribute("aria-label", App.t("frontend.analytics.date_range"));
        for (const [period, label] of [
          [1, App.t("frontend.analytics.today")],
          [7, "7 " + App.t("frontend.core_platform.days")],
          [15, "15 " + App.t("frontend.core_platform.days")],
          [30, "30 " + App.t("frontend.core_platform.days")]
        ]) {
          const range = button(
            label,
            () => {
              analyticsDashboard(period).catch(error => {
                if (error.name !== "AbortError") note(error.message, true);
              });
            },
            "btn btn-sm px-4"
          );
          range.dataset.analyticsPeriod = period;
          ranges.append(range);
        }
        header.append(title, ranges);
        panel.append(header);
      }
      for (const child of [...panel.children]) if (child !== header) child.remove();
      for (const range of header.querySelectorAll("[data-analytics-period]")) {
        const selected = Number(range.dataset.analyticsPeriod) === days;
        range.classList.toggle("btn-primary", selected);
        range.classList.toggle("btn-light", !selected);
        range.setAttribute("aria-pressed", String(selected));
      }
      const controls = node("div", "", "d-flex flex-wrap align-items-center gap-3");
      controls.dataset.analyticsTracking = "1";
      const analyticsConnection = node(
        "span",
        "",
        "bullet bullet-dot h-10px w-10px " + (window.App?.socket?.connected ? "bg-success" : "bg-danger")
      );
      analyticsConnection.setAttribute(
        "aria-label",
        window.App?.socket?.connected ? App.t("activity.realtime") : App.t("activity.offline")
      );
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const trackingSwitch = input(tracking.enabled, "checkbox");
      trackingSwitch.className = "form-check-input";
      trackingSwitch.setAttribute("role", "switch");
      trackingSwitch.setAttribute("aria-label", App.t("frontend.analytics.enable_traffic_analytics"));
      const switchLabel = node("span", App.t("frontend.analytics.collect_analytics"), "form-check-label fw-semibold");
      switchWrap.append(trackingSwitch, switchLabel);
      trackingSwitch.addEventListener("change", async () => {
        if (!ctx.isActive("analytics")) return;
        trackingSwitch.disabled = true;
        try {
          await request("/api/admin/analytics/tracking", { method: "PUT", body: { enabled: trackingSwitch.checked } });
          note(
            trackingSwitch.checked
              ? App.t("frontend.analytics.analytics_enabled")
              : App.t("frontend.analytics.analytics_disabled")
          );
          if (ctx.isActive("analytics")) await analyticsDashboard(days);
        } catch (error) {
          trackingSwitch.checked = !trackingSwitch.checked;
          note(error.message || words.failed, true);
        } finally {
          trackingSwitch.disabled = false;
        }
      });
      controls.append(analyticsConnection, switchWrap);
      header.querySelector("[data-analytics-tracking]")?.remove();
      header.append(controls);

      const statValues = [];
      const stats = node("div", "", "row g-4 mb-6");
      const cards = [
        [App.t("frontend.analytics.online_now"), data.online?.visitors || 0, "success", "ki-people"],
        [App.t("frontend.analytics.visitors"), data.stats?.visitors || 0, "primary", "ki-user"],
        [App.t("frontend.analytics.sessions"), data.stats?.sessions || 0, "info", "ki-category"],
        [App.t("frontend.analytics.page_views"), data.stats?.pageViews || 0, "warning", "ki-eye"],
        [App.t("frontend.analytics.avg_time"), durationText(data.stats?.averageDurationMs), "dark", "ki-time"]
      ];
      for (const [label, value, colorName, iconName] of cards) {
        const col = node("div", "", "col-6 col-xl");
        const card = node("div", "", "card card-flush border border-gray-200 h-100 shadow-sm");
        const body = node("div", "", "card-body p-5");
        const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-4");
        const symbol = node("span", "", "symbol symbol-40px");
        const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
        const icon = node("i", "", "ki-solid " + iconName + " fs-2 text-" + colorName);
        icon.setAttribute("aria-hidden", "true");
        symbolLabel.append(icon);
        symbol.append(symbolLabel);
        top.append(node("div", label, "text-muted fw-semibold fs-7"), symbol);
        const number = node("div", value, "fs-2x fw-bold text-gray-900");
        statValues.push(number);
        body.append(top, number);
        card.append(body);
        col.append(card);
        stats.append(col);
      }
      panel.append(stats);

      const chartCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const chartHead = node("div", "", "card-header border-0 pt-5");
      const chartTitle = node("div", "", "card-title flex-column align-items-start");
      chartTitle.append(
        node("h3", App.t("frontend.analytics.daily_traffic"), "fw-bold mb-1"),
        node(
          "span",
          App.t("frontend.analytics.cards_above_are_range_totals_the_chart_shows_each_day_and_is_not_"),
          "text-muted fs-8"
        )
      );
      chartHead.append(chartTitle);
      const chartBody = node("div", "", "card-body pt-2");
      const chartHost = node("div", "", "min-h-250px");
      chartBody.append(chartHost);
      chartCard.append(chartHead, chartBody);
      panel.append(chartCard);

      if (window.ApexCharts && Array.isArray(data.daily) && data.daily.length) {
        analyticsChart = new window.ApexCharts(chartHost, {
          chart: {
            type: "area",
            height: 280,
            toolbar: { show: false },
            animations: { enabled: !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches }
          },
          theme: { mode: document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light" },
          dataLabels: { enabled: false },
          stroke: { curve: "smooth", width: 2 },
          series: [
            { name: App.t("frontend.analytics.page_views_2"), data: data.daily.map(item => item.pageViews) },
            { name: App.t("frontend.analytics.visitors"), data: data.daily.map(item => item.visitors) }
          ],
          xaxis: { categories: data.daily.map(item => item.date) },
          legend: { position: "top" }
        });
        analyticsChart.render();
        const chart = analyticsChart;
        let mode = document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light";
        chartThemeObserver = new MutationObserver(() => {
          const next = document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light";
          if (next === mode || analyticsChart !== chart || !chartHost.isConnected) return;
          mode = next;
          Promise.resolve(chart.updateOptions({ theme: { mode } }, false, false, false)).catch(() => {});
        });
        chartThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
      } else {
        const fallback = node("div", "", "d-flex flex-wrap gap-2");
        for (const item of data.daily || []) {
          fallback.append(
            node("span", item.date + ": " + item.pageViews + " / " + item.visitors, "badge badge-light-primary")
          );
        }
        chartHost.append(fallback);
      }

      const row = node("div", "", "row g-6 mb-6");
      const pagesCol = node("div", "", "col-xl-8");
      const pagesCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const pagesHead = node("div", "", "card-header border-0 pt-5");
      pagesHead.append(node("h3", App.t("frontend.analytics.top_pages"), "card-title fw-bold"));
      const pagesBody = node("div", "", "card-body pt-2 p-0");
      const pagesWrap = node("div", "", "table-responsive");
      const pagesTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const ph = node("thead"),
        phr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        "#",
        App.t("frontend.analytics.url"),
        App.t("frontend.analytics.views"),
        App.t("frontend.analytics.visitors_2"),
        App.t("frontend.analytics.avg_time_2")
      ].forEach(x => phr.append(node("th", x)));
      ph.append(phr);
      pagesTable.append(ph);
      const pb = node("tbody");
      pagesTable.append(pb);
      pagesWrap.append(pagesTable);
      pagesBody.append(pagesWrap);
      pagesCard.append(pagesHead, pagesBody);
      pagesCol.append(pagesCard);
      row.append(pagesCol);

      const breakdownCol = node("div", "", "col-xl-4");
      const breakdownCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const breakdownBody = node("div", "", "card-body p-5");
      breakdownBody.append(node("h3", App.t("frontend.analytics.devices_browsers"), "fw-bold mb-5"));
      const addBreakdown = (caption, items) => {
        const values = (items || []).slice(0, 6);
        const total = values.reduce((sum, item) => sum + Number(item.count || 0), 0) || 1;
        breakdownBody.append(node("div", caption, "text-muted fw-semibold fs-7 text-uppercase mb-3"));
        const wrap = node("div", "", "d-flex flex-column gap-3 mb-5");
        for (const item of values) {
          const line = node("div");
          const top = node("div", "", "d-flex justify-content-between gap-3 fs-7 mb-1");
          top.append(
            node(
              "span",
              item._id === "Other" || !item._id ? App.t("frontend.analytics.other") : item._id,
              "fw-semibold text-gray-800 text-break"
            ),
            node("span", item.count, "text-muted")
          );
          const progress = node("div", "", "progress h-5px");
          const bar = node("div", "", "progress-bar bg-primary");
          bar.style.width = Math.max(4, Math.round((Number(item.count || 0) / total) * 100)) + "%";
          progress.append(bar);
          line.append(top, progress);
          wrap.append(line);
        }
        breakdownBody.append(wrap);
      };
      addBreakdown(App.t("frontend.analytics.browsers"), data.browsers);
      addBreakdown(App.t("frontend.analytics.devices"), data.devices);
      addBreakdown(App.t("frontend.analytics.operating_systems"), data.operatingSystems);
      breakdownCard.append(breakdownBody);
      breakdownCol.append(breakdownCard);
      row.append(breakdownCol);
      panel.append(row);
      const ranked = items => (items || []).map((item, index) => ({ ...item, rank: index + 1 }));
      const onlineOnView = () => ctx.isActive("analytics");
      const pagesPager = App.ui.snapshotTable({
        tableId: "admin.analytics-top-pages",
        target: pb,
        items: ranked(data.topPages),
        isActive: onlineOnView,
        searchText: item => item.path || "/",
        append: (items, { target }) => {
          for (const item of items) {
            const tr = node("tr");
            cell(tr, node("span", item.rank, "badge badge-light-secondary"));
            cell(tr, node("span", item.path || "/", "fw-semibold text-gray-900 text-break"));
            cell(tr, item.pageViews);
            cell(tr, item.uniqueVisitors);
            cell(tr, durationText(item.averageDurationMs));
            target.append(tr);
          }
        }
      });

      const sourceCard = node("div", "", "card card-body mb-6");
      sourceCard.dataset.analyticsSources = "1";
      sourceCard.append(node("h3", at("source_title"), "fs-4"), node("p", at("source_hint"), "text-muted fs-7"));
      const sourceBody = node("div", "", "row g-3");
      sourceCard.append(sourceBody);
      panel.append(sourceCard);
      async function refreshSources() {
        const result = await request("/api/admin/analytics/sources?days=" + days);
        if (!ctx.isActive("analytics")) return;
        sourceBody.replaceChildren();
        for (const [kind, count] of Object.entries(result.sources)) {
          const cell = node("div", "", "col-6 col-md-3");
          cell.append(node("div", at(kind), "text-muted fs-7"), node("strong", count, "fs-4"));
          sourceBody.append(cell);
        }
        const refs = (result.details || []).filter(x => x.source.kind === "affiliate");
        for (const item of refs)
          sourceBody.append(node("p", sourceText(item.source) + " · " + item.count, "text-break fs-7 mb-0"));
      }
      await refreshSources();
      if (!ctx.isActive("analytics") || current !== generation) return;
      const onlineCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const onlineHead = node("div", "", "card-header border-0 pt-5");
      const onlineTitle = node("h3", "", "card-title fw-bold");
      const onlineCount = node("span", "", "badge badge-light-success ms-3");
      onlineTitle.append(document.createTextNode(App.t("frontend.analytics.currently_online")), onlineCount);
      onlineHead.append(onlineTitle);
      const onlineBodyWrap = node("div", "", "card-body pt-0 p-0");
      const onlineTableWrap = node("div", "", "table-responsive");
      const onlineTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const oh = node("thead"),
        ohr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        App.t("frontend.analytics.visitor_ip"),
        "URL",
        at("source"),
        App.t("frontend.analytics.device"),
        App.t("pages.activity")
      ].forEach(x => ohr.append(node("th", x)));
      oh.append(ohr);
      onlineTable.append(oh);
      const onlineBody = node("tbody");
      onlineTable.append(onlineBody);
      onlineTableWrap.append(onlineTable);
      onlineBodyWrap.append(onlineTableWrap);
      onlineCard.append(onlineHead, onlineBodyWrap);
      panel.append(onlineCard);

      const onlinePager = App.ui.snapshotTable({
        tableId: "admin.analytics-online",
        target: onlineBody,
        isActive: onlineOnView,
        searchText: item =>
          [accountName(item.user), item.visitorId, item.ip, item.path, sourceText(item.source)].join(" "),
        append: (items, { target }) => {
          for (const item of items) {
            const tr = node("tr");
            const who = node("div");
            who.append(
              node("div", accountName(item.user), "fw-semibold fs-7 text-gray-900"),
              node("div", item.visitorId || "—", "text-muted fs-8 text-break"),
              node("div", item.ip || "—", "text-muted fs-8")
            );
            cell(tr, who);
            cell(tr, item.path || "/");
            cell(tr, sourceText(item.source));
            const device = node("div");
            device.append(
              node("div", item.client?.platform || "—", "fw-semibold"),
              node(
                "div",
                [item.client?.viewportWidth, item.client?.viewportHeight].every(Boolean)
                  ? item.client.viewportWidth + "×" + item.client.viewportHeight
                  : "",
                "text-muted fs-8"
              )
            );
            cell(tr, device);
            cell(tr, formatted(item.lastActivity));
            target.append(tr);
          }
        }
      });
      const renderOnline = snapshot => {
        onlineCount.textContent = String(snapshot?.visitors || 0);
        if (statValues[0]) statValues[0].textContent = String(snapshot?.visitors || 0);
        void onlinePager.setItems(snapshot?.items || []);
      };
      renderOnline(data.online);
      const setAnalyticsConnection = connected => {
        analyticsConnection.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
        analyticsConnection.setAttribute(
          "aria-label",
          connected ? App.t("activity.realtime") : App.t("activity.offline")
        );
      };
      analyticsOnlineHandler = event => {
        if (!ctx.isActive("analytics")) return;
        setAnalyticsConnection(true);
        renderOnline(event.detail);
      };
      analyticsConnectHandler = () => setAnalyticsConnection(true);
      analyticsDisconnectHandler = () => setAnalyticsConnection(false);
      window.addEventListener("analytics:online", analyticsOnlineHandler);
      window.App?.socket?.on("connect", analyticsConnectHandler);
      window.App?.socket?.on("disconnect", analyticsDisconnectHandler);

      const visitorCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const visitorHead = node("div", "", "card-header border-0 pt-5");
      const visitorTitle = node("div", "", "card-title");
      visitorTitle.append(node("h3", App.t("frontend.analytics.visitors_3"), "fw-bold mb-0"));
      const visitorSearchWrap = node("div", "", "card-toolbar w-100 w-md-300px");
      const visitorSearch = input("", "search");
      visitorSearch.className = "form-control form-control-sm form-control-solid";
      visitorSearch.dataset.analyticsSearch = "1";
      visitorSearch.placeholder = App.t("frontend.analytics.search_ip_visitor_id_browser");
      visitorSearchWrap.append(visitorSearch);
      visitorHead.append(visitorTitle, visitorSearchWrap);
      const visitorBodyWrap = node("div", "", "card-body pt-0 p-0");
      const visitorTableWrap = node("div", "", "table-responsive");
      const visitorTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const vh = node("thead"),
        vhr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        App.t("frontend.analytics.ip_visitor"),
        at("accounts"),
        at("source"),
        App.t("frontend.analytics.browser"),
        App.t("frontend.analytics.device"),
        App.t("frontend.core_platform.last_seen"),
        words.actions
      ].forEach(x => vhr.append(node("th", x)));
      vh.append(vhr);
      visitorTable.append(vh);
      const visitorBody = node("tbody");
      visitorBody.dataset.analyticsVisitors = "1";
      visitorTable.append(visitorBody);
      visitorTableWrap.append(visitorTable);
      visitorBodyWrap.append(visitorTableWrap);
      visitorCard.append(visitorHead, visitorBodyWrap);
      panel.append(visitorCard);

      const detailHost = node("div", "", "mb-6");
      panel.append(detailHost);

      let visitorInfinite = null;
      async function showVisitorDetail(visitor) {
        const current = ++detailGeneration;
        detailInfinite?.destroy();
        detailInfinite = null;
        detailHost.replaceChildren();

        const historyUrl = visitor.ip
          ? "/api/admin/analytics/ips/" + encodeURIComponent(visitor.ip) + "/visits"
          : "/api/admin/analytics/visitors/" + encodeURIComponent(visitor.visitorId) + "/visits";
        const visits = [];
        if (!ctx.isActive("analytics") || current !== detailGeneration) return;

        const detail = node("div", "", "card border border-primary border-dashed");
        const dh = node("div", "", "card-header border-0 pt-5");
        const dt = node("div", "", "card-title flex-column align-items-start");
        dt.append(
          node("h3", App.t("frontend.analytics.ip_visitor_details"), "fw-bold mb-1"),
          node("span", visitor.ip || "—", "text-muted font-monospace fs-7")
        );
        dh.append(
          dt,
          button(
            words.cancel,
            () => {
              detailGeneration++;
              detailInfinite?.destroy();
              detailInfinite = null;
              detailHost.replaceChildren();
            },
            "btn btn-sm btn-light"
          )
        );
        const db = node("div", "", "card-body pt-2");

        const accounts = [
          ...(visitor.users || []).map(accountName),
          ...new Set(
            (visits || [])
              .flatMap(item => {
                const user = item.userId;
                if (!user) return [];
                return [user.email || user.username || user.name || String(user._id || "")];
              })
              .filter(Boolean)
          )
        ];

        const visitorIds =
          Array.isArray(visitor.visitorIds) && visitor.visitorIds.length
            ? visitor.visitorIds
            : [visitor.visitorId].filter(Boolean);

        const meta = node("div", "", "row g-4 mb-6");
        const pairs = [
          ["IP", visitor.ip],
          [at("current_account"), accountName(visitor.currentUser)],
          [at("source"), sourceText(visitor.lastSource)],
          [at("sources_seen"), [...new Set((visitor.sources || []).map(sourceText))].join(", ") || at("unknown")],
          [App.t("frontend.analytics.visitor_ids"), visitor.visitorCount || visitorIds.length || 1],
          [
            App.t("frontend.analytics.known_accounts"),
            accounts.length ? [...new Set(accounts)].join(", ") : at("guest")
          ],
          [
            App.t("frontend.analytics.latest_browser"),
            (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : "")
          ],
          ["OS", (visitor.os || "Other") + (visitor.osVersion ? " " + visitor.osVersion : "")],
          [App.t("frontend.analytics.latest_device"), visitor.device],
          [App.t("language"), visitor.language],
          [App.t("frontend.analytics.last_url"), visitor.lastPath],
          [App.t("frontend.analytics.first_seen"), formatted(visitor.firstSeen)],
          [App.t("frontend.core_platform.last_seen"), formatted(visitor.lastSeen)]
        ];
        for (const [key, value] of pairs) {
          const col = node("div", "", "col-md-6 col-xl-4");
          col.append(
            node("div", key, "text-muted fs-8 text-uppercase"),
            node("div", value || "—", "fw-semibold text-break")
          );
          meta.append(col);
        }
        db.append(meta);

        const idsLabel = node(
          "div",
          App.t("frontend.analytics.visitor_ids_on_this_ip"),
          "text-muted fs-8 text-uppercase mb-2"
        );
        const idsWrap = node("div", "", "d-flex flex-wrap gap-2 mb-5");
        for (const id of visitorIds) {
          const badge = node("span", id, "badge badge-light-primary font-monospace");
          badge.title = id;
          idsWrap.append(badge);
        }
        db.append(idsLabel, idsWrap);

        db.append(
          node("div", App.t("frontend.analytics.latest_user_agent"), "text-muted fs-8 text-uppercase mb-1"),
          node("div", visitor.userAgent || "—", "font-monospace fs-8 text-break mb-5")
        );
        db.append(
          node("div", App.t("frontend.analytics.latest_client_information"), "text-muted fs-8 text-uppercase mb-1")
        );
        const clientPre = node("pre", JSON.stringify(visitor.client || {}, null, 2), "bg-light p-4 rounded fs-8 mb-6");
        clientPre.style.whiteSpace = "pre-wrap";
        db.append(clientPre);

        db.append(node("h4", App.t("frontend.analytics.ip_visit_history"), "fw-bold mb-4"));
        const vw = node("div", "", "table-responsive");
        const vt = node("table", "", "table table-sm table-row-dashed align-middle");
        const vth = node("thead"),
          vthr = node("tr", "", "text-muted fs-7 text-uppercase");
        [
          words.time,
          App.t("frontend.analytics.visitor_id"),
          "URL",
          App.t("frontend.analytics.duration"),
          "HTTP",
          at("account"),
          at("source"),
          words.actions
        ].forEach(x => vthr.append(node("th", x)));
        vth.append(vthr);
        vt.append(vth);
        const vtb = node("tbody");

        const appendVisits = (visits, { target }) => {
          for (const visit of visits) {
            const tr = node("tr");
            cell(tr, formatted(visit.createdAt));
            const visitId = node("span", String(visit.visitorId || "—"), "badge badge-light-secondary font-monospace");
            visitId.title = String(visit.visitorId || "");
            cell(tr, visitId);
            cell(tr, visit.path || "/");
            cell(tr, durationText(visit.durationMs));
            cell(tr, visit.statusCode || "—");
            cell(tr, accountName(visit.userId));
            cell(tr, sourceText(visit.source));
            cell(
              tr,
              button(
                App.t("frontend.core_platform.view"),
                event => {
                  const tr = event.currentTarget.closest("tr");
                  const existing = tr.nextElementSibling?.dataset?.visitDetail === String(visit._id);
                  if (existing) {
                    tr.nextElementSibling.remove();
                    return;
                  }
                  const detailRow = node("tr");
                  detailRow.dataset.visitDetail = String(visit._id);
                  const detailCell = node("td");
                  detailCell.colSpan = 8;
                  const payload = {
                    visitorId: visit.visitorId,
                    sessionId: visit.sessionId,
                    user: visit.userId || null,
                    ip: visit.ip,
                    host: visit.host,
                    protocol: visit.protocol,
                    path: visit.path,
                    pageTitle: visit.pageTitle,
                    referer: visit.referer,
                    source: visit.source,
                    statusCode: visit.statusCode,
                    browser: visit.browser,
                    browserVersion: visit.browserVersion,
                    os: visit.os,
                    osVersion: visit.osVersion,
                    device: visit.device,
                    language: visit.language,
                    isBot: visit.isBot,
                    userAgent: visit.userAgent,
                    headers: visit.headers,
                    client: visit.client,
                    createdAt: visit.createdAt,
                    lastActivityAt: visit.lastActivityAt,
                    endedAt: visit.endedAt,
                    durationMs: visit.durationMs
                  };
                  const pre = node("pre", JSON.stringify(payload, null, 2), "bg-light p-4 rounded fs-8 mb-0");
                  pre.style.whiteSpace = "pre-wrap";
                  detailCell.append(pre);
                  detailRow.append(detailCell);
                  tr.after(detailRow);
                },
                "btn btn-sm btn-light-info"
              )
            );
            target.append(tr);
          }
        };
        vt.dataset.analyticsVisits = "1";
        vt.append(vtb);
        vw.append(vt);
        db.append(vw);
        detail.append(dh, db);
        detailHost.append(detail);
        detailInfinite = App.ui.dataTable({
          tableId: "admin.analytics-visits",
          search: true,
          target: vtb,
          mode: "page",
          isActive: () => ctx.isActive("analytics") && current === detailGeneration && detail.isConnected,
          fetchPage: ({ page, limit, query, signal }) =>
            request(historyUrl + "?" + new URLSearchParams({ page, limit, q: query.q || "" }), { signal }),
          beforeRender: () => vtb.querySelectorAll("[data-visit-detail]").forEach(row => row.remove()),
          append: appendVisits
        });
        await detailInfinite.ready;
        if (current !== detailGeneration || !detail.isConnected) return;
        detail.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      function renderVisitors(items, { target }) {
        for (const visitor of items || []) {
          const tr = node("tr");
          const identity = node("div", "", "d-flex flex-column gap-1");
          identity.append(node("div", visitor.ip || "—", "fw-bold text-gray-900 font-monospace text-nowrap"));
          const badges = node("div", "", "d-flex flex-wrap gap-2");
          badges.append(
            node(
              "span",
              (visitor.visitorCount || visitor.visitorIds?.length || 1) +
                " " +
                App.t("frontend.analytics.visitor_ids_2"),
              "badge badge-light-primary"
            )
          );
          if (visitor.isBot) badges.append(node("span", App.t("frontend.analytics.bot"), "badge badge-light-warning"));
          identity.append(badges);
          cell(tr, identity);
          const accounts = node("div");
          accounts.append(node("div", accountName(visitor.currentUser), "fw-semibold"));
          for (const user of visitor.users || [])
            accounts.append(node("div", accountName(user), "text-muted fs-8 text-break"));
          cell(tr, accounts);
          cell(tr, sourceText(visitor.lastSource));
          cell(tr, (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : ""));
          cell(tr, (visitor.device || "Other") + " · " + (visitor.os || "Other"));
          cell(tr, formatted(visitor.lastSeen));
          cell(
            tr,
            button(
              App.t("login_security.details"),
              () => showVisitorDetail(visitor).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
          target.append(tr);
        }
      }

      visitorInfinite = App.ui.dataTable({
        tableId: "admin.analytics-visitors",
        target: visitorBody,
        mode: "page",
        isActive: () => ctx.isActive("analytics") && visitorCard.isConnected,
        fetchPage: ({ page, limit, query, signal }) =>
          request(
            "/api/admin/analytics/visitors?days=" +
              days +
              "&page=" +
              page +
              "&limit=" +
              limit +
              "&q=" +
              encodeURIComponent(query.search || ""),
            { signal }
          ),
        append: renderVisitors,
        onError: error => {
          if (ctx.isActive("analytics") && error?.name !== "AbortError") note(error.message, true);
        }
      });
      let searchTimer = null;
      visitorSearch.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(
          () =>
            visitorInfinite?.reload({ search: visitorSearch.value.trim() }).catch(error => note(error.message, true)),
          300
        );
      });
      let liveTimer = null,
        loading = false,
        dirty = false,
        disposed = false;
      const refreshLive = async () => {
        if (disposed || !ctx.isActive("analytics")) return;
        dirty = true;
        if (loading) return;
        loading = true;
        try {
          do {
            dirty = false;
            await visitorInfinite?.reload({ search: visitorSearch.value.trim() });
            await refreshSources();
            const fresh = await request("/api/admin/analytics/dashboard?days=" + days);
            if (disposed || !ctx.isActive("analytics")) return;
            const values = [
              fresh.online?.visitors || 0,
              fresh.stats.visitors,
              fresh.stats.sessions,
              fresh.stats.pageViews,
              durationText(fresh.stats.averageDurationMs)
            ];
            values.forEach((v, i) => {
              if (statValues[i]) statValues[i].textContent = String(v);
            });
            renderOnline(fresh.online);
            await pagesPager.setItems(ranked(fresh.topPages));
            breakdownBody.replaceChildren(node("h3", App.t("frontend.analytics.devices_browsers"), "fw-bold mb-5"));
            addBreakdown(App.t("frontend.analytics.browsers"), fresh.browsers);
            addBreakdown(App.t("frontend.analytics.devices"), fresh.devices);
            addBreakdown(App.t("frontend.analytics.operating_systems"), fresh.operatingSystems);
            if (analyticsChart)
              analyticsChart.updateSeries([
                { name: App.t("frontend.analytics.page_views_2"), data: fresh.daily.map(x => x.pageViews) },
                { name: App.t("frontend.analytics.visitors"), data: fresh.daily.map(x => x.visitors) }
              ]);
          } while (dirty && !disposed);
        } catch (e) {
          if (!disposed) note(e.message, true);
        } finally {
          loading = false;
        }
      };
      const changed = () => {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(refreshLive, 200);
      };
      window.App?.socket?.on("analytics:changed", changed);
      window.App?.socket?.on("connect", changed);
      analyticsDataCleanup = () => {
        disposed = true;
        onlinePager.destroy();
        pagesPager.destroy();
        visitorInfinite?.destroy();
        visitorInfinite = null;
        clearTimeout(liveTimer);
        clearTimeout(searchTimer);
        window.App?.socket?.off("analytics:changed", changed);
        window.App?.socket?.off("connect", changed);
      };
      await visitorInfinite.ready;
    }

    return {
      views: { analytics: analyticsDashboard },
      cleanup() {
        cancelReads();
        panel.removeAttribute("aria-busy");
        analyticsDataCleanup?.();
        analyticsDataCleanup = null;
        if (analyticsOnlineHandler) window.removeEventListener("analytics:online", analyticsOnlineHandler);
        if (analyticsConnectHandler) window.App?.socket?.off("connect", analyticsConnectHandler);
        if (analyticsDisconnectHandler) window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        destroyAnalyticsChart();
        analyticsOnlineHandler = null;
        analyticsConnectHandler = null;
        analyticsDisconnectHandler = null;
      }
    };
  });
})();
