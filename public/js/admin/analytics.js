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
    const request = ctx.request;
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
    let analyticsOnlineHandler = null;
    let analyticsConnectHandler = null;
    let analyticsDisconnectHandler = null;
    let analyticsChart = null;
    let auditCleanup = null;
    let healthCleanup = null;
    let tasksCleanup = null;
    let updatesCleanup = null;
    let sshCleanup = null;
    const stopSystemLogsLive = () => {};
    async function analyticsDashboard(days = 7) {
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
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
        analyticsChart = null;
      }

      panel.replaceChildren();
      const [data, tracking] = await Promise.all([
        request("/api/admin/analytics/dashboard?days=" + days),
        request("/api/admin/analytics/tracking")
      ]);
      if (!ctx.isActive("analytics")) return;

      const header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
      const title = node("div");
      title.append(node("h2", vi ? "Thống kê truy cập" : "Traffic analytics", "fs-2 fw-bold mb-0"));
      const ranges = node("div", "", "d-flex flex-wrap gap-1 bg-light rounded p-1");
      for (const item of [
        [1, vi ? "Hôm nay" : "Today"],
        [7, "7 " + (vi ? "ngày" : "days")],
        [15, "15 " + (vi ? "ngày" : "days")],
        [30, "30 " + (vi ? "ngày" : "days")]
      ]) {
        ranges.append(
          button(
            item[1],
            () => analyticsDashboard(item[0]).catch(error => note(error.message, true)),
            "btn btn-sm px-4 " + (days === item[0] ? "btn-primary" : "btn-light")
          )
        );
      }
      const controls = node("div", "", "d-flex flex-wrap align-items-center gap-3");
      const analyticsConnection = node(
        "span",
        "",
        "bullet bullet-dot h-10px w-10px " + (window.App?.socket?.connected ? "bg-success" : "bg-danger")
      );
      analyticsConnection.setAttribute(
        "aria-label",
        window.App?.socket?.connected ? (vi ? "Đã kết nối" : "Connected") : vi ? "Mất kết nối" : "Disconnected"
      );
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const trackingSwitch = input(tracking.enabled, "checkbox");
      trackingSwitch.className = "form-check-input";
      trackingSwitch.setAttribute("role", "switch");
      trackingSwitch.setAttribute("aria-label", vi ? "Bật thống kê truy cập" : "Enable traffic analytics");
      const switchLabel = node("span", vi ? "Thu thập thống kê" : "Collect analytics", "form-check-label fw-semibold");
      switchWrap.append(trackingSwitch, switchLabel);
      trackingSwitch.addEventListener("change", async () => {
        trackingSwitch.disabled = true;
        try {
          await request("/api/admin/analytics/tracking", { method: "PUT", body: { enabled: trackingSwitch.checked } });
          note(
            trackingSwitch.checked
              ? vi
                ? "Đã bật thống kê."
                : "Analytics enabled."
              : vi
                ? "Đã tắt thống kê."
                : "Analytics disabled."
          );
          await analyticsDashboard(days);
        } catch (error) {
          trackingSwitch.checked = !trackingSwitch.checked;
          note(error.message || words.failed, true);
        } finally {
          trackingSwitch.disabled = false;
        }
      });
      controls.append(analyticsConnection, switchWrap, ranges);
      header.append(title, controls);
      panel.append(header);

      const stats = node("div", "", "row g-4 mb-6");
      const cards = [
        [vi ? "Đang online" : "Online now", data.online?.visitors || 0, "success", "people"],
        [vi ? "Người truy cập" : "Visitors", data.stats?.visitors || 0, "primary", "profile-user"],
        [vi ? "Phiên truy cập" : "Sessions", data.stats?.sessions || 0, "info", "abstract-26"],
        [vi ? "Lượt xem trang" : "Page views", data.stats?.pageViews || 0, "warning", "eye"],
        [vi ? "Ở lại trung bình" : "Avg. time", durationText(data.stats?.averageDurationMs), "dark", "time"]
      ];
      for (const [label, value, colorName, iconName] of cards) {
        const col = node("div", "", "col-6 col-xl");
        const card = node("div", "", "card card-flush border border-gray-200 h-100 shadow-sm");
        const body = node("div", "", "card-body p-5");
        const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-4");
        const symbol = node("span", "", "symbol symbol-40px");
        const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
        symbolLabel.append(node("i", "", "ki-duotone ki-" + iconName + " fs-2 text-" + colorName));
        symbol.append(symbolLabel);
        top.append(node("div", label, "text-muted fw-semibold fs-7"), symbol);
        body.append(top, node("div", value, "fs-2x fw-bold text-gray-900"));
        card.append(body);
        col.append(card);
        stats.append(col);
      }
      panel.append(stats);

      const chartCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const chartHead = node("div", "", "card-header border-0 pt-5");
      const chartTitle = node("div", "", "card-title flex-column align-items-start");
      chartTitle.append(
        node("h3", vi ? "Lưu lượng truy cập theo ngày" : "Daily traffic", "fw-bold mb-1"),
        node(
          "span",
          vi
            ? "Các thẻ phía trên là tổng của khoảng thời gian; biểu đồ thể hiện từng ngày và không giới hạn ở 800."
            : "Cards above are range totals; the chart shows each day and is not capped at 800.",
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
          chart: { type: "area", height: 280, toolbar: { show: false } },
          dataLabels: { enabled: false },
          stroke: { curve: "smooth", width: 2 },
          series: [
            { name: vi ? "Lượt xem" : "Page views", data: data.daily.map(item => item.pageViews) },
            { name: vi ? "Người truy cập" : "Visitors", data: data.daily.map(item => item.visitors) }
          ],
          xaxis: { categories: data.daily.map(item => item.date) },
          legend: { position: "top" }
        });
        analyticsChart.render();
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
      pagesHead.append(node("h3", vi ? "URL được truy cập nhiều nhất" : "Top pages", "card-title fw-bold"));
      const pagesBody = node("div", "", "card-body pt-2 p-0");
      const pagesWrap = node("div", "", "table-responsive");
      const pagesTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const ph = node("thead"),
        phr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        "#",
        vi ? "URL" : "URL",
        vi ? "Lượt xem" : "Views",
        vi ? "Người" : "Visitors",
        vi ? "Ở lại TB" : "Avg. time"
      ].forEach(x => phr.append(node("th", x)));
      ph.append(phr);
      pagesTable.append(ph);
      const pb = node("tbody");
      for (const [index, item] of (data.topPages || []).entries()) {
        const tr = node("tr");
        cell(tr, node("span", index + 1, "badge badge-light-secondary"));
        cell(tr, node("span", item.path || "/", "fw-semibold text-gray-900 text-break"));
        cell(tr, item.pageViews);
        cell(tr, item.uniqueVisitors);
        cell(tr, durationText(item.averageDurationMs));
        pb.append(tr);
      }
      empty(pb);
      pagesTable.append(pb);
      pagesWrap.append(pagesTable);
      pagesBody.append(pagesWrap);
      pagesCard.append(pagesHead, pagesBody);
      pagesCol.append(pagesCard);
      row.append(pagesCol);

      const breakdownCol = node("div", "", "col-xl-4");
      const breakdownCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const breakdownBody = node("div", "", "card-body p-5");
      breakdownBody.append(node("h3", vi ? "Thiết bị & trình duyệt" : "Devices & browsers", "fw-bold mb-5"));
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
              item._id === "Other" || !item._id ? (vi ? "Khác" : "Other") : item._id,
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
      addBreakdown(vi ? "Trình duyệt" : "Browsers", data.browsers);
      addBreakdown(vi ? "Thiết bị" : "Devices", data.devices);
      addBreakdown(vi ? "Hệ điều hành" : "Operating systems", data.operatingSystems);
      breakdownCard.append(breakdownBody);
      breakdownCol.append(breakdownCard);
      row.append(breakdownCol);
      panel.append(row);

      const onlineCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const onlineHead = node("div", "", "card-header border-0 pt-5");
      const onlineTitle = node("h3", "", "card-title fw-bold");
      const onlineCount = node("span", "", "badge badge-light-success ms-3");
      onlineTitle.append(document.createTextNode(vi ? "Đang truy cập website" : "Currently online"), onlineCount);
      onlineHead.append(onlineTitle);
      const onlineBodyWrap = node("div", "", "card-body pt-0 p-0");
      const onlineTableWrap = node("div", "", "table-responsive");
      const onlineTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const oh = node("thead"),
        ohr = node("tr", "", "text-muted fs-7 text-uppercase");
      [vi ? "Visitor / IP" : "Visitor / IP", "URL", vi ? "Thiết bị" : "Device", vi ? "Hoạt động" : "Activity"].forEach(
        x => ohr.append(node("th", x))
      );
      oh.append(ohr);
      onlineTable.append(oh);
      const onlineBody = node("tbody");
      onlineTable.append(onlineBody);
      onlineTableWrap.append(onlineTable);
      onlineBodyWrap.append(onlineTableWrap);
      onlineCard.append(onlineHead, onlineBodyWrap);
      panel.append(onlineCard);

      const renderOnline = snapshot => {
        onlineBody.replaceChildren();
        onlineCount.textContent = String(snapshot?.visitors || 0);
        for (const item of snapshot?.items || []) {
          const tr = node("tr");
          const who = node("div");
          who.append(
            node("div", item.visitorId || "—", "fw-semibold fs-7 text-gray-900"),
            node("div", item.ip || "—", "text-muted fs-8")
          );
          cell(tr, who);
          cell(tr, item.path || "/");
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
          onlineBody.append(tr);
        }
        empty(onlineBody);
      };
      renderOnline(data.online);
      const setAnalyticsConnection = connected => {
        analyticsConnection.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
        analyticsConnection.setAttribute(
          "aria-label",
          connected ? (vi ? "Đã kết nối" : "Connected") : vi ? "Mất kết nối" : "Disconnected"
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
      visitorTitle.append(node("h3", vi ? "Khách truy cập" : "Visitors", "fw-bold mb-0"));
      const visitorSearchWrap = node("div", "", "card-toolbar w-100 w-md-300px");
      const visitorSearch = input("", "search");
      visitorSearch.className = "form-control form-control-sm form-control-solid";
      visitorSearch.placeholder = vi ? "Tìm IP, Visitor ID, trình duyệt..." : "Search IP, Visitor ID, browser...";
      visitorSearchWrap.append(visitorSearch);
      visitorHead.append(visitorTitle, visitorSearchWrap);
      const visitorBodyWrap = node("div", "", "card-body pt-0 p-0");
      const visitorTableWrap = node("div", "", "table-responsive");
      const visitorTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const vh = node("thead"),
        vhr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        vi ? "IP / Visitor" : "IP / Visitor",
        vi ? "Trình duyệt" : "Browser",
        vi ? "Thiết bị" : "Device",
        vi ? "Lần cuối" : "Last seen",
        words.actions
      ].forEach(x => vhr.append(node("th", x)));
      vh.append(vhr);
      visitorTable.append(vh);
      const visitorBody = node("tbody");
      visitorTable.append(visitorBody);
      visitorTableWrap.append(visitorTable);
      visitorBodyWrap.append(visitorTableWrap);
      const moreHost = node("div", "", "p-4 pt-0");
      visitorBodyWrap.append(moreHost);
      visitorCard.append(visitorHead, visitorBodyWrap);
      panel.append(visitorCard);

      const detailHost = node("div", "", "mb-6");
      panel.append(detailHost);

      let visitorPage = 1;
      async function showVisitorDetail(visitor) {
        detailHost.replaceChildren();

        const historyUrl = visitor.ip
          ? "/api/admin/analytics/ips/" + encodeURIComponent(visitor.ip) + "/visits?limit=200"
          : "/api/admin/analytics/visitors/" + encodeURIComponent(visitor.visitorId) + "/visits?limit=200";
        const visits = await request(historyUrl);

        const detail = node("div", "", "card border border-primary border-dashed");
        const dh = node("div", "", "card-header border-0 pt-5");
        const dt = node("div", "", "card-title flex-column align-items-start");
        dt.append(
          node("h3", vi ? "Thông tin theo IP" : "IP visitor details", "fw-bold mb-1"),
          node("span", visitor.ip || "—", "text-muted font-monospace fs-7")
        );
        dh.append(
          dt,
          button(words.cancel, () => detailHost.replaceChildren(), "btn btn-sm btn-light")
        );
        const db = node("div", "", "card-body pt-2");

        const accounts = [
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
          [vi ? "Số Visitor ID" : "Visitor IDs", visitor.visitorCount || visitorIds.length || 1],
          [vi ? "Tài khoản đã nhận diện" : "Known accounts", accounts.length ? accounts.join(", ") : "Guest"],
          [
            vi ? "Trình duyệt gần nhất" : "Latest browser",
            (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : "")
          ],
          ["OS", (visitor.os || "Other") + (visitor.osVersion ? " " + visitor.osVersion : "")],
          [vi ? "Thiết bị gần nhất" : "Latest device", visitor.device],
          [vi ? "Ngôn ngữ" : "Language", visitor.language],
          [vi ? "URL cuối" : "Last URL", visitor.lastPath],
          [vi ? "Lần đầu" : "First seen", formatted(visitor.firstSeen)],
          [vi ? "Lần cuối" : "Last seen", formatted(visitor.lastSeen)]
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
          vi ? "Các Visitor ID thuộc IP này" : "Visitor IDs on this IP",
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
          node("div", vi ? "User-Agent gần nhất" : "Latest User-Agent", "text-muted fs-8 text-uppercase mb-1"),
          node("div", visitor.userAgent || "—", "font-monospace fs-8 text-break mb-5")
        );
        db.append(
          node(
            "div",
            vi ? "Thông tin client gần nhất" : "Latest client information",
            "text-muted fs-8 text-uppercase mb-1"
          )
        );
        const clientPre = node("pre", JSON.stringify(visitor.client || {}, null, 2), "bg-light p-4 rounded fs-8 mb-6");
        clientPre.style.whiteSpace = "pre-wrap";
        db.append(clientPre);

        db.append(node("h4", vi ? "Lịch sử truy cập của IP" : "IP visit history", "fw-bold mb-4"));
        const vw = node("div", "", "table-responsive");
        const vt = node("table", "", "table table-sm table-row-dashed align-middle");
        const vth = node("thead"),
          vthr = node("tr", "", "text-muted fs-7 text-uppercase");
        [
          words.time,
          "Visitor ID",
          "URL",
          vi ? "Ở lại" : "Duration",
          "HTTP",
          vi ? "Nguồn" : "Referrer",
          words.actions
        ].forEach(x => vthr.append(node("th", x)));
        vth.append(vthr);
        vt.append(vth);
        const vtb = node("tbody");

        for (const visit of visits) {
          const tr = node("tr");
          cell(tr, formatted(visit.createdAt));
          const visitId = node("span", String(visit.visitorId || "—"), "badge badge-light-secondary font-monospace");
          visitId.title = String(visit.visitorId || "");
          cell(tr, visitId);
          cell(tr, visit.path || "/");
          cell(tr, durationText(visit.durationMs));
          cell(tr, visit.statusCode || "—");
          cell(tr, visit.referer || "Direct");
          cell(
            tr,
            button(
              vi ? "Xem" : "View",
              () => {
                const existing = tr.nextElementSibling?.dataset?.visitDetail === String(visit._id);
                if (existing) {
                  tr.nextElementSibling.remove();
                  return;
                }
                const detailRow = node("tr");
                detailRow.dataset.visitDetail = String(visit._id);
                const detailCell = node("td");
                detailCell.colSpan = 7;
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
          vtb.append(tr);
        }

        empty(vtb);
        vt.append(vtb);
        vw.append(vt);
        db.append(vw);
        detail.append(dh, db);
        detailHost.append(detail);
        detail.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      async function loadVisitors(page = 1) {
        const q = visitorSearch.value.trim();
        const result = await request(
          "/api/admin/analytics/visitors?days=" + days + "&page=" + page + "&limit=25&q=" + encodeURIComponent(q)
        );
        if (page === 1) visitorBody.replaceChildren();

        for (const visitor of result.items || []) {
          const tr = node("tr");
          const identity = node("div", "", "d-flex flex-column gap-1");
          identity.append(node("div", visitor.ip || "—", "fw-bold text-gray-900 font-monospace text-nowrap"));
          const badges = node("div", "", "d-flex flex-wrap gap-2");
          badges.append(
            node(
              "span",
              (visitor.visitorCount || visitor.visitorIds?.length || 1) + " " + (vi ? "Visitor ID" : "Visitor IDs"),
              "badge badge-light-primary"
            )
          );
          if (visitor.isBot) badges.append(node("span", "Bot", "badge badge-light-warning"));
          identity.append(badges);
          cell(tr, identity);
          cell(tr, (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : ""));
          cell(tr, (visitor.device || "Other") + " · " + (visitor.os || "Other"));
          cell(tr, formatted(visitor.lastSeen));
          cell(
            tr,
            button(
              vi ? "Chi tiết" : "Details",
              () => showVisitorDetail(visitor).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
          visitorBody.append(tr);
        }

        empty(visitorBody);
        moreHost.replaceChildren();
        visitorPage = page;
        if (page * result.limit < result.total) {
          moreHost.append(
            button(
              words.more,
              () => loadVisitors(visitorPage + 1).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
        }
      }

      let searchTimer = null;
      visitorSearch.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadVisitors(1).catch(error => note(error.message, true)), 300);
      });
      await loadVisitors(1);
    }

    return {
      views: { analytics: analyticsDashboard },
      cleanup() {
        if (analyticsOnlineHandler) window.removeEventListener("analytics:online", analyticsOnlineHandler);
        if (analyticsConnectHandler) window.App?.socket?.off("connect", analyticsConnectHandler);
        if (analyticsDisconnectHandler) window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        if (analyticsChart) {
          try {
            analyticsChart.destroy();
          } catch (_) {}
        }
        analyticsOnlineHandler = null;
        analyticsConnectHandler = null;
        analyticsDisconnectHandler = null;
        analyticsChart = null;
      }
    };
  });
})();
