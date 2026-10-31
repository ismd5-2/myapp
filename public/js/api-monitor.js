"use strict";

/** Metronic v8.2.1 API observability. Live events exist only in this view's memory. */
window.renderApiMonitor = async (panel, vi, canWrite, isActive) => {
  const t = (v, en) => (vi ? v : en);
  const root = document.createElement("div");
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = String(text);
    node.className = cls;
    return node;
  };
  const request = async (path, options) => (await App.request("/api/admin/core/api-monitor" + path, options)).data;
  const btn = (name, kind = "light-primary") => {
    const b = el("button", name, "btn btn-sm btn-" + kind);
    b.type = "button";
    return b;
  };
  let destroyed = false;
  let overview = { settings: { record: false }, stats: {}, routes: [] };
  let live = [],
    history = [],
    cursor = null,
    loading = false,
    filter = "",
    routeLimit = 50;
  const own = () => !destroyed && panel.isConnected && isActive();

  const toolbar = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-5");
  const refresh = btn(t("Làm mới", "Refresh"));
  const recordLabel = el("label", "", "form-check form-switch form-check-custom form-check-solid gap-2");
  const record = el("input", "", "form-check-input");
  record.type = "checkbox";
  record.disabled = !canWrite;
  record.setAttribute("aria-label", t("Lưu lịch sử vào MongoDB", "Record history to MongoDB"));
  recordLabel.append(record, el("span", t("Ghi lịch sử MongoDB", "Record MongoDB history"), "form-check-label fs-7"));
  const recordingStatus = el("span", "", "badge badge-light");
  toolbar.append(refresh, recordLabel, recordingStatus);

  const statsRow = el("div", "", "row g-3 mb-5");
  const statValues = {};
  for (const [id, label] of [
    ["enabled", t("API đang bật", "Enabled APIs")],
    ["active", t("Yêu cầu đang xử lý", "Requests in progress")],
    ["success", t("Thành công (phiên xem)", "Success (live view)")],
    ["fail", t("Thất bại (phiên xem)", "Failed (live view)")]
  ]) {
    const col = el("div", "", "col-6 col-xl-3");
    const card = el("div", "", "card card-flush border h-100");
    const body = el("div", "", "card-body p-4");
    const value = el("div", "0", "fs-2 fw-bold text-primary");
    statValues[id] = value;
    body.append(el("div", label, "text-gray-600 fs-7 fw-semibold mb-1"), value);
    card.append(body);
    col.append(card);
    statsRow.append(col);
  }

  const tabs = el("div", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x mb-5 gap-4");
  const liveTab = btn(t("Realtime", "Live"), "light-primary");
  const historyTab = btn(t("Lịch sử", "History"), "light");
  const routesTab = btn(t("Danh mục API", "API catalog"), "light");
  for (const b of [liveTab, historyTab, routesTab]) {
    b.classList.add("nav-link");
    tabs.append(b);
  }
  const content = el("div");
  const help = el(
    "div",
    t(
      "Dữ liệu trả về là bản xem trước đã che trường nhạy cảm. Khi tắt ghi lịch sử, sự kiện chỉ tồn tại trên màn hình đang mở.",
      "Response previews redact sensitive fields. When recording is off, events exist only in this open browser view."
    ),
    "alert alert-light-info fs-7 mt-4"
  );
  root.append(toolbar, statsRow, tabs, content, help);
  panel.replaceChildren(root);

  const seen = new Set();
  let success = 0,
    fail = 0,
    pending = new Set();
  const renderStats = () => {
    statValues.enabled.textContent = String(overview.routes.filter(x => x.enabled).length);
    statValues.active.textContent = String(pending.size || overview.stats.active || 0);
    statValues.success.textContent = String(success);
    statValues.fail.textContent = String(fail);
    record.checked = overview.settings.record === true;
    recordingStatus.textContent = overview.settings.record
      ? t("Đang lưu • 7 ngày", "Recording • 7 days")
      : t("Chỉ realtime", "Live only");
    recordingStatus.className = "badge badge-light-" + (overview.settings.record ? "success" : "warning");
  };

  let current = "live";
  const table = headers => {
    const shell = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed table-hover align-middle gy-3 fs-7");
    const head = el("thead");
    const row = el("tr", "", "text-muted fw-semibold text-uppercase");
    for (const title of headers) row.append(el("th", title));
    head.append(row);
    const body = el("tbody");
    table.append(head, body);
    shell.append(table);
    return { shell, body };
  };
  const details = object => {
    const d = el("details");
    d.append(el("summary", t("Chi tiết", "Details"), "btn btn-sm btn-light"));
    d.append(el("pre", JSON.stringify(object, null, 2), "bg-light rounded p-3 mt-2 text-wrap text-break small"));
    return d;
  };
  const showEvents = records => {
    const { shell, body } = table([
      t("Thời gian / API", "Time / API"),
      t("Kết quả", "Result"),
      t("Thời gian", "Duration"),
      t("Nguồn / Người dùng", "Source / User"),
      t("Thông tin", "Details")
    ]);
    for (const e of records) {
      const tr = el("tr");
      const path = el("div", (e.method || "") + " " + (e.url || e.route || ""), "fw-semibold text-break");
      const time = el("div", e.at ? App.formatDateTime(e.at, vi ? "vi-VN" : "en-US") : "", "text-muted fs-8");
      const state = el(
        "span",
        String(e.statusCode ?? "…"),
        "badge badge-light-" + (e.statusCode >= 400 ? "danger" : e.statusCode ? "success" : "warning")
      );
      const source = el(
        "div",
        [e.actor?.name || e.actor?.id || "Guest", e.ip || ""].filter(Boolean).join(" · "),
        "text-break"
      );
      const origin = el("div", e.source?.origin || e.source?.agent || "", "text-muted text-break");
      const a = el("td");
      a.append(path, time);
      const b = el("td");
      b.append(state, el("div", e.message || "", "text-muted text-break mt-1"));
      const c = el("td", e.durationMs === undefined ? "…" : e.durationMs + " ms");
      const d = el("td");
      d.append(source, origin);
      const more = el("td");
      more.append(
        details({
          requestId: e.requestId,
          node: e.node,
          statusCode: e.statusCode,
          message: e.message,
          route: e.route,
          ip: e.ip,
          user: e.actor,
          source: e.source,
          response: e.response
        })
      );
      tr.append(a, b, c, d, more);
      body.append(tr);
    }
    return shell;
  };

  function renderLive() {
    content.replaceChildren();
    if (!live.length)
      content.append(
        el(
          "div",
          t(
            "Chưa có yêu cầu mới. Theo dõi bắt đầu từ khi mở màn hình này.",
            "No new requests. Monitoring starts when you open this view."
          ),
          "text-muted py-5"
        )
      );
    else content.append(showEvents(live));
  }
  async function renderHistory() {
    content.replaceChildren();
    if (!overview.settings.record) {
      content.append(
        el(
          "div",
          t(
            "Đang tắt lưu lịch sử. Tải lại trang sẽ mất các sự kiện realtime.",
            "Recording is off; reloading clears the live events."
          ),
          "alert alert-light-warning"
        )
      );
      return;
    }
    const load = async (reset = false) => {
      if (loading || !own()) return;
      loading = true;
      if (reset) {
        history = [];
        cursor = null;
      }
      try {
        const data = await request("/history?limit=20" + (cursor ? "&before=" + encodeURIComponent(cursor) : ""));
        if (!own()) return;
        history.push(...data.items);
        cursor = data.nextCursor;
        content.replaceChildren(showEvents(history));
        if (cursor) {
          const more = btn(t("Tải thêm lịch sử", "Load more"));
          more.addEventListener("click", () => load());
          content.append(more);
        }
      } catch (error) {
        if (own()) App.toast(error.message, true);
      } finally {
        loading = false;
      }
    };
    await load(true);
  }
  function renderRoutes() {
    content.replaceChildren();
    const top = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
    const search = el("input", "", "form-control form-control-sm mw-300px");
    search.placeholder = t("Tìm theo method hoặc URL", "Search method or URL");
    search.value = filter;
    search.addEventListener("input", () => {
      filter = search.value.toLowerCase().trim();
      routeLimit = 50;
      paint();
    });
    const count = el("span", "", "text-muted fs-7");
    top.append(search, count);
    const list = el("div");
    const more = btn(t("Tải thêm API", "Load more"));
    more.addEventListener("click", () => {
      routeLimit += 50;
      paint();
    });
    content.append(top, list, more);
    const paint = () => {
      const results = overview.routes.filter(r => (r.method + " " + r.path).toLowerCase().includes(filter));
      count.textContent = results.length + " " + t("API", "APIs");
      const { shell, body } = table([
        t("Phương thức", "Method"),
        "URL",
        t("Nguồn", "Source"),
        t("Trạng thái", "Status")
      ]);
      for (const r of results.slice(0, routeLimit)) {
        const tr = el("tr");
        const method = el("td");
        method.append(el("span", r.method, "badge badge-light-primary"));
        const path = el("td", r.path, "font-monospace text-break");
        const source = el("td", r.source);
        const cell = el("td");
        const label = el("label", "", "form-check form-switch form-check-custom form-check-solid");
        const check = el("input", "", "form-check-input");
        check.type = "checkbox";
        check.checked = r.enabled;
        check.disabled = r.protected || !canWrite;
        check.setAttribute("aria-label", r.id);
        label.append(
          check,
          el(
            "span",
            r.protected ? t("Bảo vệ", "Protected") : r.enabled ? t("Bật", "Enabled") : t("Tắt", "Disabled"),
            "ms-2 fs-8"
          )
        );
        check.addEventListener("change", async () => {
          const enabled = check.checked;
          check.checked = !enabled;
          const yes = window.Swal
            ? await Swal.fire({
                title: enabled ? t("Bật API này?", "Enable this API?") : t("Tắt API này?", "Disable this API?"),
                text: r.id,
                icon: "warning",
                showCancelButton: true,
                confirmButtonText: t("Xác nhận", "Confirm"),
                cancelButtonText: t("Hủy", "Cancel")
              }).then(x => x.isConfirmed)
            : false;
          if (!yes || !own()) return;
          try {
            await request("/routes", { method: "PATCH", body: { id: r.id, enabled } });
            r.enabled = enabled;
            renderStats();
            paint();
            App.toast(t("Đã cập nhật trạng thái API", "API status updated"));
          } catch (error) {
            App.toast(error.message, true);
          }
        });
        cell.append(label);
        tr.append(method, path, source, cell);
        body.append(tr);
      }
      list.replaceChildren(shell);
      more.hidden = results.length <= routeLimit;
    };
    paint();
  }
  async function show(tab) {
    current = tab;
    for (const [b, key] of [
      [liveTab, "live"],
      [historyTab, "history"],
      [routesTab, "routes"]
    ])
      b.classList.toggle("active", tab === key);
    if (tab === "live") renderLive();
    else if (tab === "history") await renderHistory();
    else renderRoutes();
  }
  const loadOverview = async () => {
    const data = await request("/overview");
    if (!own()) return;
    overview = data;
    renderStats();
    if (current === "routes") renderRoutes();
    if (current === "history") await renderHistory();
  };
  const started = e => {
    if (!own()) return;
    pending.add(e.requestId);
    renderStats();
  };
  const finished = e => {
    if (!own()) return;
    pending.delete(e.requestId);
    if (!seen.has(e.requestId)) {
      seen.add(e.requestId);
      if (seen.size > 500) seen.delete(seen.values().next().value);
      if (e.success) success++;
      else fail++;
      live.unshift(e);
      if (live.length > 60) live.length = 60;
    }
    renderStats();
    if (current === "live") renderLive();
  };
  const changed = () => {
    if (own()) loadOverview().catch(e => App.toast(e.message, true));
  };
  App.socket?.on("api-monitor:start", started);
  App.socket?.on("api-monitor:finish", finished);
  App.socket?.on("api-monitor:config", changed);
  liveTab.addEventListener("click", () => show("live"));
  historyTab.addEventListener("click", () => show("history"));
  routesTab.addEventListener("click", () => show("routes"));
  refresh.addEventListener("click", () => loadOverview().catch(error => App.toast(error.message, true)));
  record.addEventListener("change", async () => {
    const enabled = record.checked;
    record.checked = !enabled;
    if (!canWrite) return;
    const confirm = window.Swal
      ? await Swal.fire({
          title: enabled
            ? t("Bật ghi lịch sử?", "Enable history recording?")
            : t("Tắt ghi lịch sử?", "Disable history recording?"),
          text: t(
            "Dữ liệu đã lưu trước đó sẽ không tự động bị xóa.",
            "Previously saved records are not automatically deleted."
          ),
          icon: "question",
          showCancelButton: true,
          confirmButtonText: t("Xác nhận", "Confirm"),
          cancelButtonText: t("Hủy", "Cancel")
        }).then(r => r.isConfirmed)
      : false;
    if (!confirm || !own()) return;
    try {
      await request("/settings", { method: "PATCH", body: { record: enabled } });
      await loadOverview();
    } catch (error) {
      App.toast(error.message, true);
    }
  });
  try {
    await loadOverview();
    if (own()) await show("live");
  } catch (error) {
    if (own()) root.append(el("div", error.message, "alert alert-light-danger"));
  }
  return () => {
    destroyed = true;
    App.socket?.off("api-monitor:start", started);
    App.socket?.off("api-monitor:finish", finished);
    App.socket?.off("api-monitor:config", changed);
    seen.clear();
    live = [];
    history = [];
    pending.clear();
  };
};
