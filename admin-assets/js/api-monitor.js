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
  let liveTable = null;
  let liveTimer;
  const liveDetails = new Map();
  let routePager = null;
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
  const linkedTrace = new URLSearchParams(location.search).get("traceId") || "";
  const historyFilters = {
    method: "",
    result: "",
    category: "",
    q: "",
    traceId: /^(?!0{32}$)[a-f0-9]{32}$/i.test(linkedTrace) ? linkedTrace.toLowerCase() : ""
  };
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
  const journeyTab = el("button", t("journey"), "nav-link text-active-primary");
  const allTabs = [liveTab, historyTab, routesTab, managementTab, journeyTab];
  for (const button of allTabs) {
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
    [managementTab, "management"],
    [journeyTab, "journey"]
  ])
    button.dataset.apiMonitorTab = key;
  tabs.setAttribute("role", "tablist");
  for (const button of allTabs) {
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
  let statsFrame;
  const renderCounters = () => {
    statsFrame = undefined;
    if (!own()) return;
    statValues.active.textContent = String(pending.size);
    statValues.success.textContent = String(success);
    statValues.fail.textContent = String(fail);
  };
  const scheduleCounters = () => {
    statsFrame ??= requestAnimationFrame(renderCounters);
  };
  const renderStats = () => {
    cancelAnimationFrame(statsFrame);
    renderCounters();
    statValues.enabled.textContent = String(overview.routes.filter(x => x.enabled).length);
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
  const eventRow = (e, cache = null) => {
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
    let detail = cache?.get(e.requestId);
    if (!detail) {
      detail = details({
        at: e.at,
        method: e.method,
        url: e.url,
        durationMs: e.durationMs,
        category: e.category,
        requestId: e.requestId,
        traceId: e.traceId,
        node: e.node,
        statusCode: e.statusCode,
        message: e.message,
        route: e.route,
        ip: e.ip,
        user: e.actor,
        source: e.source,
        response: e.response
      });
      cache?.set(e.requestId, detail);
    }
    more.append(detail);
    if (options.has?.("system.read") && /^(?!0{32}$)[a-f0-9]{32}$/.test(e.traceId || "")) {
      const link = el("a", App.t("trace_monitor.open_trace"), "btn btn-sm btn-light-primary mt-1");
      link.href = "/admin?tab=core&coreTab=tracing&traceId=" + e.traceId;
      link.title = e.traceId;
      more.append(link);
    }
    tr.append(a, b, c, d, more);
    return tr;
  };
  const eventTable = () => table([t("time_api"), t("result"), t("duration"), t("source_user"), t("details2")]);
  function clearLive() {
    clearTimeout(liveTimer);
    liveTimer = undefined;
    liveTable?.pager.destroy();
    liveTable = null;
    liveDetails.clear();
  }
  function refreshLive() {
    if (!own() || current !== "live" || !liveTable) return;
    clearTimeout(liveTimer);
    liveTimer = undefined;
    liveTable.update.hidden = true;
    void liveTable.pager.setItems(live.slice());
  }
  function scheduleLive() {
    if (liveTimer || !liveTable) return;
    liveTimer = setTimeout(() => {
      liveTimer = undefined;
      if (!liveTable) return;
      if (liveTable.shell.scrollTop > 32) liveTable.update.hidden = false;
      else refreshLive();
    }, 250);
  }
  function renderLive() {
    const { shell, body } = eventTable();
    const update = btn(t("update_live_results"));
    update.hidden = true;
    update.classList.add("mb-3");
    update.addEventListener("click", refreshLive);
    content.replaceChildren(update, shell);
    liveTable = {
      shell,
      update,
      pager: App.ui.snapshotTable({
        tableId: "admin.api-live",
        target: body,
        items: live.slice(),
        isActive: () => own() && current === "live",
        emptyLabel: t("no_new_requests_monitoring_starts_when_you_open_this_view"),
        searchText: event =>
          [event.requestId, event.method, event.url, event.route, event.statusCode, event.actor?.name, event.ip].join(
            " "
          ),
        append: (items, { target }) => {
          target.append(...items.map(event => eventRow(event, liveDetails)));
        }
      })
    };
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
    const traceForm = el("form", "", "d-flex flex-wrap gap-2");
    const trace = el("input", "", "form-control form-control-sm w-auto mw-100");
    trace.type = "search";
    trace.maxLength = 32;
    trace.placeholder = App.t("trace_monitor.trace_id");
    trace.setAttribute("aria-label", trace.placeholder);
    trace.value = historyFilters.traceId;
    const applyTrace = btn(App.t("admin_p0.apply_filters"));
    applyTrace.type = "submit";
    traceForm.append(trace, applyTrace);
    traceForm.addEventListener("submit", event => {
      event.preventDefault();
      const id = trace.value.trim().toLowerCase();
      if (id && !/^(?!0{32}$)[a-f0-9]{32}$/.test(id)) {
        App.toast(App.t("trace_monitor.exact_id_required"), true);
        return;
      }
      historyFilters.traceId = id;
      historyPager?.reload(historyFilters);
    });
    top.append(search, traceForm);
    const note = el(
      "p",
      overview.settings.record ? t("recording_7_days") : t("history_paused_readable"),
      "text-muted fs-7"
    );
    historyNote = note;
    const { shell, body } = eventTable();
    shell.dataset.apiMonitorHistory = "1";
    content.append(top, note, shell);
    const identities = new Set();
    historyPager = App.ui.dataTable({
      tableId: "admin.api-history",
      target: body,
      mode: "cursor",
      query: historyFilters,
      isActive: () => own() && current === "history",
      fetchPage: ({ page, limit, cursor, query, signal, numbered }) => {
        const parameters = new URLSearchParams({ limit, ...query });
        if (numbered) parameters.set("page", page);
        else if (cursor) parameters.set("cursor", cursor);
        return request("/history?" + parameters, { signal });
      },
      append: (items, { result, target }) => {
        for (const item of items) {
          const key = String(item._id || item.requestId);
          if (identities.has(key)) continue;
          identities.add(key);
          target.append(eventRow(item));
        }
        note.textContent = result.recording ? t("recording_7_days") : t("history_paused_readable");
      },
      beforeRender: () => identities.clear(),
      onError: error => {
        if (own() && current === "history" && error.name !== "AbortError") App.toast(error.message, true);
      }
    });
    await historyPager.ready;
  }
  function renderRoutes() {
    routePager?.destroy();
    routePager = null;
    routeView?.cleanup();
    routeView = null;
    content.replaceChildren();
    const top = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
    const search = el("input", "", "form-control form-control-sm mw-300px");
    search.placeholder = t("search_method_or_url");
    search.setAttribute("aria-label", t("search_method_or_url"));
    search.value = filter;
    const group = el("select", "", "form-select form-select-sm w-auto mw-100");
    group.setAttribute("aria-label", t("category"));
    for (const value of ["", ...categories]) {
      const item = el("option", value ? t("category_" + value) : t("all_categories"));
      item.value = value;
      group.append(item);
    }
    group.value = catalogCategory;
    group.dataset.apiCatalogCategory = "1";
    top.append(search, group);
    const { shell, body } = table([t("method"), "URL", t("category"), t("source"), t("status"), t("details2")]);
    content.append(top, shell);
    const rendered = new Map();
    const expanded = new Set();
    let searchTimer;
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
          if (!own() || !check.isConnected) return;
          r.enabled = enabled;
          const stored = overview.routes.find(x => x.id === r.id);
          if (stored) stored.enabled = enabled;
          renderStats();
          sync();
          App.toast(t("api_status_updated"));
        } catch (error) {
          if (own()) App.toast(error.message, true);
        } finally {
          if (own() && check.isConnected) check.disabled = r.protected || !canWrite;
        }
      });
      cell.append(label);
      const info = el("td");
      const openDetails = details(r);
      openDetails.open = expanded.has(r.id);
      openDetails.addEventListener("toggle", () => {
        if (openDetails.open) expanded.add(r.id);
        else expanded.delete(r.id);
      });
      info.append(openDetails);
      tr.append(method, path, category, source, cell, info);
      sync();
      return { tr, sync };
    };
    const matchesFilter = r =>
      (!catalogCategory || (r.category || "other") === catalogCategory) &&
      (r.method + " " + r.path + " " + r.source).toLowerCase().includes(filter);
    let matches = overview.routes.filter(matchesFilter);
    routePager = App.ui.snapshotTable({
      tableId: "admin.api-catalog",
      target: body,
      items: matches,
      isActive: () => own() && current === "routes",
      beforeRender() {
        rendered.clear();
      },
      append(items, { target }) {
        for (const item of items) {
          const entry = routeRow(item);
          rendered.set(item.id, entry);
          target.append(entry.tr);
        }
      }
    });
    const refreshMatches = () => {
      if (!own() || current !== "routes") return;
      matches = overview.routes.filter(matchesFilter);
      void routePager.setItems(matches, {});
    };
    group.addEventListener("change", () => {
      catalogCategory = group.value;
      refreshMatches();
    });
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      filter = search.value.toLowerCase().trim();
      searchTimer = setTimeout(refreshMatches, 300);
    });
    routeView = {
      cleanup() {
        clearTimeout(searchTimer);
      },
      sync() {
        if (!own() || current !== "routes") return;
        const latest = overview.routes.filter(matchesFilter);
        if (latest.length === matches.length && latest.every((item, index) => item.id === matches[index].id)) {
          latest.forEach((item, index) => {
            Object.assign(matches[index], item);
            rendered.get(item.id)?.sync(matches[index]);
          });
          return;
        }
        matches = latest;
        const activeIds = new Set(overview.routes.map(item => item.id));
        for (const id of expanded) if (!activeIds.has(id)) expanded.delete(id);
        void routePager.setItems(matches);
      }
    };
  }

  function journeyPanel() {
    const box = el("section", "", "card border mb-5");
    box.dataset.journey = "1";
    const body = el("div", "", "card-body p-4 p-md-6 text-break");
    const actions = el("div", "", "d-flex flex-wrap align-items-center gap-2 mb-4");
    const reload = btn(t("refresh")),
      run = btn(t("journey_run"), "primary"),
      schedule = btn(t("journey_enable"));
    const notice = el("div", "", "fs-7 mb-3"),
      summary = el("div", "", "mb-4"),
      history = el("div", "");
    notice.setAttribute("role", "status");
    run.dataset.journeyRun = "1";
    schedule.dataset.journeySchedule = "1";
    actions.append(reload);
    if (canWrite) actions.append(run, schedule);
    body.append(el("h3", t("journey"), "fs-4 mb-3"), actions, notice, summary, history);
    box.append(body);
    content.replaceChildren(box);
    let state = null,
      busy = false,
      timer,
      disposed = false;
    const rows = new Map();
    const active = () => !disposed && own() && current === "journey" && box.isConnected;
    const time = value => new Date(value).toLocaleString(vi ? "vi-VN" : "en-US");
    const label = key => t("journey_" + key);
    function controls() {
      reload.disabled = busy;
      run.disabled = busy || !state || state.running;
      schedule.disabled = busy || !state;
    }
    function render(data) {
      state = data;
      const status = el("div", "", "d-flex flex-wrap align-items-center gap-2 mb-2");
      status.append(
        el("span", label(data.mode), "badge badge-light-primary text-wrap text-start"),
        el(
          "span",
          label(data.enabled ? "scheduled" : "manual"),
          "badge badge-light-" + (data.enabled ? "success" : "secondary") + " text-wrap text-start"
        )
      );
      schedule.textContent = label(data.enabled ? "disable" : "enable");
      summary.replaceChildren(status, el("p", label(data.mode + "_hint"), "text-muted fs-7 mb-2"));
      if (data.pendingCleanup) summary.append(el("p", label("pending"), "text-warning mb-1"));
      if (!data.history.length) summary.append(el("p", label("empty"), "mt-3 mb-0"));
      notice.textContent = data.running ? label("running") : "";
      const ids = new Set(data.history.map(x => x.id));
      for (const [id, node] of rows)
        if (!ids.has(id)) {
          node.remove();
          rows.delete(id);
        }
      data.history.forEach((record, i) => {
        if (rows.has(record.id)) return;
        const row = el("details", "", "border-top py-3");
        row.dataset.journeyId = record.id;
        const heading = el("summary", "", "fw-semibold cursor-pointer");
        const outcome = record.failed
          ? label("failed") + " · " + label(record.failed)
          : label(record.recovered ? "recovered" : "ok");
        const total = record.steps.reduce((n, x) => n + x.ms, 0);
        heading.append(
          el("span", outcome, record.failed ? "text-danger" : "text-success"),
          el("span", " · " + time(record.started) + " · " + total + " ms", "fs-7 text-muted")
        );
        const info = el(
          "div",
          label(record.scheduled ? "timer" : "manual_run") +
            " · " +
            record.coreVersion +
            (record.releaseSha ? " · " + record.releaseSha.slice(0, 8) : ""),
          "text-muted fs-8 my-2"
        );
        row.append(heading, info);
        if (record.incidentSyncFailed) row.append(el("p", label("sync_failed"), "text-warning fs-7"));
        const list = el("ol", "", "ps-5 mb-1");
        for (const step of record.steps) {
          const li = el("li", "", "py-1");
          li.dataset.journeyStep = step.name;
          const line = el("div", "", "d-flex align-items-center flex-wrap gap-2");
          line.append(
            el("span", label(step.name), "me-auto fs-7"),
            el("span", step.ms + " ms", "fs-7 text-muted"),
            el(
              "span",
              step.code || label("ok"),
              "badge text-wrap text-start badge-light-" + (step.code ? "danger" : "success")
            )
          );
          li.append(line);
          list.append(li);
        }
        row.append(list);
        row.open = i === 0;
        rows.set(record.id, row);
        history.insertBefore(row, history.children[i] || null);
      });
    }
    async function load(action = "read") {
      if (!active() || busy) return;
      busy = true;
      controls();
      clearTimeout(timer);
      try {
        if (action !== "read") {
          if (!canWrite || !state) return;
          if (action === "schedule") {
            const confirm = await Swal.fire({
              title: label(state.enabled ? "disable" : "enable"),
              text: label(state.enabled ? "disable_hint" : "enable_hint"),
              showCancelButton: true,
              confirmButtonText: t("confirm"),
              cancelButtonText: t("cancel"),
              icon: "question"
            });
            if (!confirm.isConfirmed || !active()) return;
          }
          if (!(await App.ensureRecentAuth()) || !active()) return;
        }
        notice.textContent = label(action === "run" ? "running" : "loading");
        const data =
          action === "run"
            ? await request("/journey/run", { method: "POST", body: {} })
            : action === "schedule"
              ? await request("/journey/schedule", {
                  method: "PATCH",
                  body: { mode: state.mode, enabled: !state.enabled, revision: state.revision }
                })
              : await request("/journey");
        if (active()) render(data);
      } catch (error) {
        if (!active()) return;
        state = null;
        rows.clear();
        summary.replaceChildren();
        history.replaceChildren();
        notice.textContent = label("unavailable");
        if (action !== "read") App.toast(error.message, true);
      } finally {
        busy = false;
        controls();
        if (active() && state?.running) timer = setTimeout(() => load(), 2500);
      }
    }
    const sync = () => {
      if (active() && !document.hidden) void load();
    };
    run.addEventListener("click", () => load("run"));
    schedule.addEventListener("click", () => load("schedule"));
    reload.addEventListener("click", () => load());
    const stopFeed = App.watchAdminFeed?.("journey");
    App.socket?.on("api-monitor:journey", sync);
    App.socket?.on("connect", sync);
    document.addEventListener("visibilitychange", sync);
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
      stopFeed?.();
      App.socket?.off("api-monitor:journey", sync);
      App.socket?.off("connect", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }

  async function show(tab) {
    const sequence = ++viewGeneration;
    managementCleanup?.();
    managementCleanup = null;
    historyPager?.destroy();
    historyPager = null;
    clearTimeout(historyTimer);
    routePager?.destroy();
    routePager = null;
    routeView?.cleanup();
    routeView = null;
    clearLive();
    current = tab;
    watch();
    for (const [b, key] of [
      [liveTab, "live"],
      [historyTab, "history"],
      [routesTab, "routes"],
      [managementTab, "management"],
      [journeyTab, "journey"]
    ]) {
      b.classList.toggle("active", tab === key);
      b.setAttribute("aria-selected", String(tab === key));
      b.tabIndex = tab === key ? 0 : -1;
    }
    toolbar.classList.toggle("d-none", tab === "management" || tab === "journey");
    statsRow.classList.toggle("d-none", tab === "journey");
    help.hidden = tab === "management" || tab === "journey";
    if (tab === "journey") {
      managementCleanup = journeyPanel();
      return;
    }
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
    scheduleCounters();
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
      if (live.length > 60) liveDetails.delete(live.pop().requestId);
    }
    if (current === "live" && added) scheduleLive();
    scheduleCounters();
  };
  const changed = () => {
    if (own()) loadOverview().catch(e => App.toast(e.message, true));
  };
  App.socket?.on("api-monitor:start", started);
  App.socket?.on("api-monitor:finish", finished);
  App.socket?.on("api-monitor:config", changed);
  App.socket?.on("api-monitor:catalog", changed);
  let hasWatched = false,
    watching = false;
  const watch = () => {
    if (!own() || !App.socket?.connected || !viewGeneration) return;
    const enabled = current !== "management" && current !== "journey" && !document.hidden;
    if (watching === enabled) return;
    watching = enabled;
    App.socket.emit("api-monitor:watch", enabled);
    if (!enabled) return;
    // After a deploy a connected browser may be served by a new Express
    // instance with a different first-party route catalogue.
    if (hasWatched) {
      pending.clear();
      changed();
    }
    hasWatched = true;
  };
  const reconnect = () => {
    watching = false;
    watch();
  };
  document.addEventListener("visibilitychange", watch);
  App.socket?.on("connect", reconnect);
  const selectTab = tab =>
    show(tab).catch(error => {
      if (own()) App.toast(error.message, true);
    });
  for (const [button, key] of [
    [liveTab, "live"],
    [historyTab, "history"],
    [routesTab, "routes"],
    [managementTab, "management"],
    [journeyTab, "journey"]
  ])
    button.addEventListener("click", () => selectTab(key));
  tabs.addEventListener("keydown", event => {
    const buttons = allTabs;
    const index = buttons.indexOf(document.activeElement);
    if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length;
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
    if (own() && !viewGeneration)
      await show(["management", "history"].includes(options.initialTab) ? options.initialTab : "live");
  } catch (error) {
    if (own()) root.append(el("div", error.message, "alert alert-light-danger"));
  }
  return () => {
    destroyed = true;
    viewGeneration++;
    managementCleanup?.();
    historyPager?.destroy();
    clearTimeout(historyTimer);
    routePager?.destroy();
    routePager = null;
    routeView?.cleanup();
    routeView = null;
    clearLive();
    cancelAnimationFrame(statsFrame);
    document.removeEventListener("visibilitychange", watch);
    App.socket?.off("connect", reconnect);
    if (watching && App.socket?.connected) App.socket.emit("api-monitor:watch", false);
    App.socket?.off("api-monitor:start", started);
    App.socket?.off("api-monitor:finish", finished);
    App.socket?.off("api-monitor:config", changed);
    App.socket?.off("api-monitor:catalog", changed);
    seen.clear();
    live = [];
    pending.clear();
  };
};
