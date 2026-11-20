"use strict";

/** Metronic v8.2.1 API observability. Live events exist only in this view's memory. */
window.renderApiMonitor = async (panel, vi, canWrite, isActive, options = {}) => {
  const t = key => App.t(`api_monitor_ui.${key}`);
  const root = document.createElement("div");
  root.dataset.apiMonitor = "1";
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
    filter = "";
  let liveBody = null;
  let routeInfinite = null;
  let routeView = null;
  let lastOverviewRequest = 0;
  let historyNote = null,
    historyPager = null,
    historyTimer = null,
    managementCleanup = null,
    viewGeneration = 0;
  const categories = [
    "auth",
    "core",
    "bff",
    "commerce",
    "wallet",
    "affiliate",
    "notifications",
    "addons",
    "integrations",
    "admin",
    "system",
    "other"
  ];
  const historyFilters = { method: "", result: "", category: "", q: "" };
  let catalogCategory = "";
  const own = () => !destroyed && panel.isConnected && isActive();

  const toolbar = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-5");
  const refresh = btn(t("refresh"));
  const recordLabel = el("label", "", "form-check form-switch form-check-custom form-check-solid gap-2");
  const record = el("input", "", "form-check-input");
  record.type = "checkbox";
  record.disabled = !canWrite;
  record.setAttribute("aria-label", t("record_history_to_mongodb"));
  recordLabel.append(record, el("span", t("record_mongodb_history"), "form-check-label fs-7"));
  const recordingStatus = el("span", "", "badge badge-light");
  toolbar.append(refresh, recordLabel, recordingStatus);

  const statsRow = el("div", "", "row g-3 mb-5");
  const statValues = {};
  for (const [id, label] of [
    ["enabled", t("enabled_apis")],
    ["active", t("requests_in_progress")],
    ["success", t("success_live_view")],
    ["fail", t("failed_live_view")]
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

  const tabs = el("ul", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x mb-5 gap-4");
  const liveTab = el("button", t("live"), "nav-link text-active-primary");
  const historyTab = el("button", t("history"), "nav-link text-active-primary");
  const routesTab = el("button", t("api_catalog"), "nav-link text-active-primary");
  const managementTab = el("button", t("management"), "nav-link text-active-primary");
  for (const button of [liveTab, historyTab, routesTab, managementTab]) {
    const item = el("li", "", "nav-item");
    item.setAttribute("role", "presentation");
    button.type = "button";
    item.append(button);
    tabs.append(item);
  }
  for (const [button, key] of [
    [liveTab, "live"],
    [historyTab, "history"],
    [routesTab, "routes"],
    [managementTab, "management"]
  ])
    button.dataset.apiMonitorTab = key;
  tabs.setAttribute("role", "tablist");
  for (const button of [liveTab, historyTab, routesTab, managementTab]) {
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", "api-monitor-content");
  }
  const content = el("div");
  content.id = "api-monitor-content";
  content.setAttribute("role", "tabpanel");
  const help = el("div", t("detail_values_help"), "alert alert-light-info fs-7 mt-4");
  root.append(toolbar, statsRow, tabs, content, help);
  panel.replaceChildren(root);

  const seen = new Set();
  let success = 0,
    fail = 0,
    pending = new Set();
  const renderStats = () => {
    statValues.enabled.textContent = String(overview.routes.filter(x => x.enabled).length);
    statValues.active.textContent = String(pending.size);
    statValues.success.textContent = String(success);
    statValues.fail.textContent = String(fail);
    record.checked = overview.settings.record === true;
    recordingStatus.textContent = overview.settings.record ? t("recording_7_days") : t("live_only");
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
    const pre = el("pre", "", "bg-light rounded p-3 mt-2 text-wrap text-break small");
    let serialized = null;
    const value = () => serialized ?? (serialized = JSON.stringify(object, null, 2));
    d.addEventListener("toggle", () => {
      if (d.open && own()) pre.textContent = value();
    });
    const copy = btn(t("copy_details"));
    copy.dataset.apiMonitorCopy = "1";
    copy.setAttribute("aria-label", t("copy_details"));
    copy.addEventListener("click", () => {
      if (own()) void App.copyText(value, { isActive: () => own() && d.isConnected });
    });
    const summary = el("summary", "", "d-flex align-items-center gap-2 flex-wrap");
    summary.append(el("span", t("details"), "btn btn-sm btn-light"), copy);
    copy.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
    });
    d.append(summary, pre);
    return d;
  };
  const eventRow = e => {
    const tr = el("tr");
    tr.dataset.apiMonitorEvent = String(e.requestId || "");
    const path = el("div", (e.method || "") + " " + (e.url || e.route || ""), "fw-semibold text-break");
    const time = el("div", e.at ? App.formatDateTime(e.at, vi ? "vi-VN" : "en-US") : "", "text-muted fs-8");
    const state = el(
      "span",
      String(e.statusCode ?? "…"),
      "badge badge-light-" + (e.statusCode >= 400 ? "danger" : e.statusCode ? "success" : "warning")
    );
    const source = el(
      "div",
      [e.actor?.name || e.actor?.id || t("guest"), e.ip || ""].filter(Boolean).join(" · "),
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
        at: e.at,
        method: e.method,
        url: e.url,
        durationMs: e.durationMs,
        category: e.category,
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
    return tr;
  };
  const eventTable = () => table([t("time_api"), t("result"), t("duration"), t("source_user"), t("details2")]);
  function renderLive() {
    const { shell, body } = eventTable();
    liveBody = body;
    for (const e of live) body.append(eventRow(e));
    if (!live.length) {
      const placeholder = el("tr");
      placeholder.dataset.apiMonitorEmpty = "1";
      const message = el("td", t("no_new_requests_monitoring_starts_when_you_open_this_view"), "text-muted py-5");
      message.colSpan = 5;
      placeholder.append(message);
      body.append(placeholder);
    }
    content.replaceChildren(shell);
  }
  async function renderHistory() {
    content.replaceChildren();
    const top = el("div", "", "d-flex flex-wrap gap-3 mb-4");
    const select = (key, values, label) => {
      const input = el("select", "", "form-select form-select-sm w-auto mw-100");
      input.setAttribute("aria-label", t(label));
      for (const [value, text] of values) {
        const item = el("option", text);
        item.value = value;
        input.append(item);
      }
      input.dataset.apiHistoryFilter = key;
      input.value = historyFilters[key];
      input.addEventListener("change", () => {
        historyFilters[key] = input.value;
        historyPager?.reload(historyFilters);
      });
      top.append(input);
    };
    select(
      "method",
      [
        ["", t("all_methods")],
        ...["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].map(value => [value, value])
      ],
      "method"
    );
    select(
      "result",
      [
        ["", t("all_results")],
        ["success", t("success")],
        ["error", t("failed")]
      ],
      "result"
    );
    select(
      "category",
      [["", t("all_categories")], ...categories.map(value => [value, t("category_" + value)])],
      "category"
    );
    const search = el("input", "", "form-control form-control-sm mw-300px");
    search.placeholder = t("history_search");
    search.setAttribute("aria-label", t("history_search"));
    search.value = historyFilters.q;
    search.dataset.apiHistoryFilter = "q";
    search.addEventListener("input", () => {
      historyFilters.q = search.value.trim();
      clearTimeout(historyTimer);
      historyTimer = setTimeout(() => {
        if (own() && current === "history") historyPager?.reload(historyFilters);
      }, 250);
    });
    top.append(search);
    const note = el(
      "p",
      overview.settings.record ? t("recording_7_days") : t("history_paused_readable"),
      "text-muted fs-7"
    );
    historyNote = note;
    const { shell, body } = eventTable();
    shell.dataset.apiMonitorHistory = "1";
    const progress = el("div", "", "text-muted fs-7 py-2");
    content.append(top, note, shell, progress);
    const identities = new Set();
    let count = 0;
    historyPager = App.ui.remoteTable({
      target: body,
      mode: "cursor",
      limit: 10,
      isActive: () => own() && current === "history",
      fetchPage: ({ limit, cursor, query, signal }) => {
        const parameters = new URLSearchParams({ limit: String(limit), ...query });
        if (cursor) parameters.set("cursor", cursor);
        return request("/history?" + parameters, { signal });
      },
      append: (items, { result }) => {
        for (const item of items) {
          const key = String(item._id || item.requestId);
          if (identities.has(key)) continue;
          identities.add(key);
          body.append(eventRow(item));
          count++;
        }
        progress.textContent = t("history_loaded") + " " + count;
        note.textContent = result.recording ? t("recording_7_days") : t("history_paused_readable");
      },
      reset: () => {
        identities.clear();
        count = 0;
        progress.textContent = "";
        body.replaceChildren();
      },
      onEmpty: () => {
        progress.textContent = t("history_empty");
      },
      onError: error => {
        if (own() && current === "history" && error.name !== "AbortError") App.toast(error.message, true);
      }
    });
    await historyPager.reload(historyFilters);
  }
  function renderRoutes() {
    routeInfinite?.destroy();
    routeInfinite = null;
    routeView = null;
    content.replaceChildren();
    const top = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
    const search = el("input", "", "form-control form-control-sm mw-300px");
    search.placeholder = t("search_method_or_url");
    search.setAttribute("aria-label", t("search_method_or_url"));
    search.value = filter;
    const count = el("span", "", "text-muted fs-7");
    const group = el("select", "", "form-select form-select-sm w-auto mw-100");
    group.setAttribute("aria-label", t("category"));
    for (const value of ["", ...categories]) {
      const item = el("option", value ? t("category_" + value) : t("all_categories"));
      item.value = value;
      group.append(item);
    }
    group.value = catalogCategory;
    group.dataset.apiCatalogCategory = "1";
    top.append(search, group, count);
    const { shell, body } = table([t("method"), "URL", t("category"), t("source"), t("status"), t("details2")]);
    const progress = el("div", "", "text-muted fs-7 py-2");
    content.append(top, shell, progress);
    let matches = [];
    const rendered = new Map();
    let known = new Set(overview.routes.map(r => r.id));

    const routeRow = original => {
      let r = original;
      const tr = el("tr");
      tr.dataset.apiRouteId = r.id;
      const method = el("td");
      method.append(el("span", r.method, "badge badge-light-primary"));
      const path = el("td", r.path, "font-monospace text-break");
      const category = el("td", t("category_" + (r.category || "other")), "text-break");
      const source = el("td", "", "text-break");
      const cell = el("td");
      const label = el("label", "", "form-check form-switch form-check-custom form-check-solid");
      const check = el("input", "", "form-check-input");
      check.type = "checkbox";
      check.setAttribute("aria-label", r.id);
      const state = el("span", "", "ms-2 fs-8");
      const sync = next => {
        if (next) r = next;
        check.checked = r.enabled;
        check.disabled = r.protected || !canWrite;
        state.textContent = r.protected ? t("protected") : r.enabled ? t("enabled") : t("disabled");
        source.textContent = r.source + (r.version ? " v" + r.version : "");
      };
      label.append(check, state);
      check.addEventListener("change", async () => {
        const enabled = check.checked;
        check.checked = !enabled;
        const yes = window.Swal
          ? await Swal.fire({
              title: enabled ? t("enable_this_api") : t("disable_this_api"),
              text: r.id,
              icon: "warning",
              showCancelButton: true,
              confirmButtonText: t("confirm"),
              cancelButtonText: t("cancel")
            }).then(x => x.isConfirmed)
          : false;
        if (!yes || !own()) return;
        check.disabled = true;
        try {
          await request("/routes", { method: "PATCH", body: { id: r.id, enabled } });
          if (!own() || !tr.isConnected) return;
          r.enabled = enabled;
          const stored = overview.routes.find(x => x.id === r.id);
          if (stored) stored.enabled = enabled;
          renderStats();
          sync(); // No table rebuild and no scroll/filter reset.
          App.toast(t("api_status_updated"));
        } catch (error) {
          if (own()) App.toast(error.message, true);
        } finally {
          if (own() && tr.isConnected) check.disabled = r.protected || !canWrite;
        }
      });
      cell.append(label);
      const info = el("td");
      info.append(details(r));
      tr.append(method, path, category, source, cell, info);
      sync();
      return { tr, sync };
    };
    const matchesFilter = r =>
      (!catalogCategory || (r.category || "other") === catalogCategory) &&
      (r.method + " " + r.path + " " + r.source).toLowerCase().includes(filter);
    const updateProgress = () => {
      count.textContent = matches.length + " " + t("apis");
      progress.textContent = rendered.size + " / " + matches.length + " " + t("apis");
    };
    const appendRoute = r => {
      if (rendered.has(r.id)) return;
      const entry = routeRow(r);
      body.append(entry.tr);
      rendered.set(r.id, entry);
    };
    const append = () => {
      if (!own() || current !== "routes") return;
      let added = 0;
      for (const item of matches) {
        if (added >= 10) break;
        if (rendered.has(item.id)) continue;
        appendRoute(item);
        added++;
      }
      updateProgress();
    };
    const ensureObserver = () => {
      if (routeInfinite || rendered.size >= matches.length) return;
      routeInfinite = App.infiniteTable({
        target: body,
        threshold: 0.8,
        hasMore: () => own() && current === "routes" && rendered.size < matches.length,
        loadMore: append
      });
      requestAnimationFrame(() => routeInfinite?.check());
    };
    const reset = () => {
      routeInfinite?.destroy();
      routeInfinite = null;
      rendered.clear();
      body.replaceChildren();
      matches = overview.routes.filter(matchesFilter);
      known = new Set(overview.routes.map(r => r.id));
      append();
      ensureObserver();
      updateProgress();
    };
    group.addEventListener("change", () => {
      catalogCategory = group.value;
      reset();
    });
    search.addEventListener("input", () => {
      filter = search.value.toLowerCase().trim();
      reset(); // Filter ALL registered routes, not just rows already rendered.
    });
    routeView = {
      sync() {
        if (!own() || current !== "routes") return;
        const before = known;
        matches = overview.routes.filter(matchesFilter);
        const byId = new Map(matches.map(r => [r.id, r]));
        for (const [id, entry] of rendered) {
          const latest = byId.get(id);
          if (latest) entry.sync(latest);
          else {
            entry.tr.remove();
            rendered.delete(id);
          }
        }
        // New API routes matching the search become visible immediately.
        // Keep existing row nodes/scroll position and preserve 80% pagination.
        for (const route of matches) {
          if (!before.has(route.id)) appendRoute(route);
        }
        known = new Set(overview.routes.map(r => r.id));
        updateProgress();
        ensureObserver();
      }
    };
    reset();
  }
  async function show(tab) {
    const sequence = ++viewGeneration;
    managementCleanup?.();
    managementCleanup = null;
    historyPager?.destroy();
    historyPager = null;
    clearTimeout(historyTimer);
    routeInfinite?.destroy();
    routeInfinite = null;
    routeView = null;
    if (tab !== "live") liveBody = null;
    current = tab;
    if (App.socket?.connected) App.socket.emit("api-monitor:watch", tab !== "management" && !document.hidden);
    for (const [b, key] of [
      [liveTab, "live"],
      [historyTab, "history"],
      [routesTab, "routes"],
      [managementTab, "management"]
    ]) {
      b.classList.toggle("active", tab === key);
      b.setAttribute("aria-selected", String(tab === key));
      b.tabIndex = tab === key ? 0 : -1;
    }
    toolbar.classList.toggle("d-none", tab === "management");
    help.hidden = tab === "management";
    if (tab === "management") {
      content.replaceChildren();
      const managementHost = el("div");
      content.append(managementHost);
      try {
        await options.loadScript?.("/api/admin/assets/js/api-management.js");
        if (!own() || sequence !== viewGeneration) return;
        const cleanup = await window.renderApiManagement(
          managementHost,
          vi,
          options.has || (grant => grant === "api.read" || (canWrite && grant === "api.write")),
          () => own() && current === "management" && sequence === viewGeneration
        );
        if (!own() || sequence !== viewGeneration) cleanup?.();
        else managementCleanup = cleanup;
      } catch (error) {
        if (own() && sequence === viewGeneration) App.toast(error.message, true);
      }
    } else if (tab === "live") renderLive();
    else if (tab === "history") await renderHistory();
    else renderRoutes();
  }
  const loadOverview = async () => {
    const sequence = ++lastOverviewRequest;
    const data = await request("/overview");
    if (!own() || sequence !== lastOverviewRequest) return;
    overview = data;
    renderStats();
    if (historyNote?.isConnected)
      historyNote.textContent = overview.settings.record ? t("recording_7_days") : t("history_paused_readable");
    if (current === "routes") routeView?.sync();
  };
  const started = e => {
    if (!own()) return;
    pending.add(e.requestId);
    renderStats();
  };
  const finished = e => {
    if (!own()) return;
    pending.delete(e.requestId);
    let added = false;
    if (!seen.has(e.requestId)) {
      added = true;
      seen.add(e.requestId);
      if (seen.size > 500) seen.delete(seen.values().next().value);
      if (e.success) success++;
      else fail++;
      live.unshift(e);
      if (live.length > 60) live.length = 60;
    }
    if (current === "live" && liveBody?.isConnected && added) {
      liveBody.querySelector("[data-api-monitor-empty]")?.remove();
      liveBody.prepend(eventRow(e)); // Do not replace existing rows or collapse an open <details>.
      if (liveBody.rows.length > 60) liveBody.lastElementChild?.remove();
    }
    renderStats();
  };
  const changed = () => {
    if (own()) loadOverview().catch(e => App.toast(e.message, true));
  };
  App.socket?.on("api-monitor:start", started);
  App.socket?.on("api-monitor:finish", finished);
  App.socket?.on("api-monitor:config", changed);
  App.socket?.on("api-monitor:catalog", changed);
  let hasWatched = false;
  const watch = () => {
    if (!own()) return;
    const enabled = current !== "management" && !document.hidden;
    App.socket?.emit("api-monitor:watch", enabled);
    if (!enabled) return;
    // After a deploy a connected browser may be served by a new Express
    // instance with a different first-party route catalogue.
    if (hasWatched) {
      pending.clear();
      changed();
    }
    hasWatched = true;
  };
  const visibility = () => {
    if (own()) watch();
  };
  document.addEventListener("visibilitychange", visibility);
  App.socket?.on("connect", watch);
  if (App.socket?.connected) watch();
  const selectTab = tab =>
    show(tab).catch(error => {
      if (own()) App.toast(error.message, true);
    });
  for (const [button, key] of [
    [liveTab, "live"],
    [historyTab, "history"],
    [routesTab, "routes"],
    [managementTab, "management"]
  ])
    button.addEventListener("click", () => selectTab(key));
  tabs.addEventListener("keydown", event => {
    const buttons = [liveTab, historyTab, routesTab, managementTab];
    const index = buttons.indexOf(document.activeElement);
    if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? 3 : (index + (event.key === "ArrowRight" ? 1 : 3)) % 4;
    buttons[next].focus();
    selectTab(buttons[next].dataset.apiMonitorTab);
  });
  refresh.addEventListener("click", () => {
    loadOverview().catch(error => App.toast(error.message, true));
    if (current === "history") historyPager?.reload(historyFilters);
  });
  let recordBusy = false;
  record.addEventListener("change", async () => {
    const enabled = record.checked;
    record.checked = !enabled;
    if (!canWrite || recordBusy) return;
    recordBusy = true;
    record.disabled = true;
    try {
      const confirm = window.Swal
        ? await Swal.fire({
            title: enabled ? t("enable_history_recording") : t("disable_history_recording"),
            text: t("previously_saved_records_are_not_automatically_deleted"),
            icon: "question",
            showCancelButton: true,
            confirmButtonText: t("confirm"),
            cancelButtonText: t("cancel")
          }).then(r => r.isConfirmed)
        : false;
      if (!confirm || !own()) return;
      await request("/settings", { method: "PATCH", body: { record: enabled } });
      await loadOverview();
    } catch (error) {
      if (own()) App.toast(error.message, true);
    } finally {
      recordBusy = false;
      if (own()) record.disabled = !canWrite;
    }
  });
  try {
    await loadOverview();
    if (own()) await show(options.initialTab === "management" ? "management" : "live");
  } catch (error) {
    if (own()) root.append(el("div", error.message, "alert alert-light-danger"));
  }
  return () => {
    destroyed = true;
    viewGeneration++;
    managementCleanup?.();
    historyPager?.destroy();
    clearTimeout(historyTimer);
    routeInfinite?.destroy();
    routeInfinite = null;
    routeView = null;
    liveBody = null;
    document.removeEventListener("visibilitychange", visibility);
    App.socket?.off("connect", watch);
    if (App.socket?.connected) App.socket.emit("api-monitor:watch", false);
    App.socket?.off("api-monitor:start", started);
    App.socket?.off("api-monitor:finish", finished);
    App.socket?.off("api-monitor:config", changed);
    App.socket?.off("api-monitor:catalog", changed);
    seen.clear();
    live = [];
    pending.clear();
  };
};
