"use strict";
/**
 * Metronic 8.2.1: Admin > Advanced System > Trace & Performance.
 * No raw Tempo payload is rendered, and AJAX lifecycle is owned by the active tab.
 */
window.renderTraceMonitor = (host, vi, canWrite, canReadApi) => {
  const t = key => App.t(["trace_monitor", key].join("."));
  const api = async (path, options) => (await App.request("/api/admin/core/tracing" + path, options)).data;
  const el = (tag, text = "", classes = "") => {
    const item = document.createElement(tag);
    item.textContent = text == null ? "" : String(text);
    if (classes) item.className = classes;
    return item;
  };
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const ms = value =>
    value != null && Number.isFinite(Number(value))
      ? Number(value).toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 }) + " ms"
      : "—";
  const card = title => {
    const outer = el("div", "", "card card-flush border border-gray-200 mb-6");
    const head = el("div", "", "card-header border-0 pt-5");
    head.append(el("h3", title, "card-title fw-bold fs-4"));
    const body = el("div", "", "card-body pt-3");
    outer.append(head, body);
    host.append(outer);
    return body;
  };
  const button = (label, cls = "btn btn-sm btn-light-primary") => {
    const item = el("button", label, cls);
    item.type = "button";
    return item;
  };
  let disposed = false;
  let overviewGeneration = 0,
    searchGeneration = 0;
  let overviewController, searchController;
  let policyDirty = false,
    policyRevision = 0;
  let alertPager = null;
  let currentTrace = null;

  host.replaceChildren();
  const toolbar = el("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-6");
  const info = el("div");
  info.append(el("h3", t("title"), "fs-2 fw-bold mb-1"), el("p", t("description"), "text-muted fs-7 mb-0"));
  const refresh = button(t("refresh"), "btn btn-sm btn-light-primary");
  toolbar.append(info, refresh);
  host.append(toolbar);

  const summary = el("div", "", "row g-4 mb-6");
  host.append(summary, el("p", t("measurement_scope"), "text-muted fs-8 mb-5"));
  const policyBody = card(t("slow_alerts"));
  const policyGrid = el("div", "", "row g-4 align-items-end");
  const controls = [
    { key: "thresholdMs", label: t("threshold"), min: 200, max: 60000 },
    { key: "cooldownMinutes", label: t("cooldown"), min: 1, max: 1440 }
  ];
  const inputs = {};
  for (const setting of controls) {
    const col = el("div", "", "col-12 col-sm-6 col-xl-3");
    const label = el("label", setting.label, "form-label fw-semibold");
    const input = el("input");
    input.type = "number";
    input.min = String(setting.min);
    input.max = String(setting.max);
    input.step = "1";
    input.dataset.tracePolicy = setting.key;
    input.className = "form-control form-control-sm";
    input.disabled = !canWrite;
    col.append(label, input);
    policyGrid.append(col);
    inputs[setting.key] = input;
  }
  const toggleCol = el("div", "", "col-12 col-sm-6 col-xl-3 pb-2");
  const switchLabel = el("label", "", "form-check form-switch form-check-custom form-check-solid");
  const enabled = el("input");
  enabled.type = "checkbox";
  enabled.className = "form-check-input";
  enabled.disabled = !canWrite;
  switchLabel.append(enabled, el("span", t("enabled"), "form-check-label fw-semibold"));
  toggleCol.append(switchLabel);
  policyGrid.append(toggleCol);
  const saveCol = el("div", "", "col-12 col-sm-6 col-xl-3");
  const save = button(t("save"), "btn btn-sm btn-primary w-100");
  save.disabled = !canWrite;
  saveCol.append(save);
  policyGrid.append(saveCol);
  policyBody.append(policyGrid, el("p", t("alert_note"), "text-muted fs-8 mt-4 mb-0"));

  const lookupBody = card(t("lookup"));
  const lookupForm = el("form", "", "d-flex flex-column flex-md-row align-items-stretch gap-3 mb-4");
  const traceInput = el("input");
  traceInput.type = "search";
  traceInput.dataset.traceLookup = "1";
  traceInput.maxLength = 32;
  traceInput.className = "form-control form-control-sm font-monospace flex-grow-1";
  traceInput.placeholder = t("trace_placeholder");
  traceInput.setAttribute("aria-label", t("trace_id"));
  const search = button(t("search"), "btn btn-sm btn-primary flex-shrink-0");
  search.type = "submit";
  lookupForm.append(traceInput, search);
  lookupBody.append(lookupForm);
  const lookupStatus = el("div", t("search_hint"), "text-muted fs-7 mb-4");
  lookupStatus.setAttribute("role", "status");
  const related = el("div", "", "d-flex flex-wrap gap-2 mb-4");
  const filters = el("div", "", "d-none flex-wrap gap-3 mb-4");
  const serviceFilter = el("select", "", "form-select form-select-sm w-auto");
  serviceFilter.setAttribute("aria-label", t("service_filter"));
  const errorsLabel = el("label", "", "form-check d-flex align-items-center gap-2");
  const errorFilter = el("input", "", "form-check-input");
  errorFilter.type = "checkbox";
  errorsLabel.append(errorFilter, el("span", t("errors_only"), "form-check-label"));
  filters.append(serviceFilter, errorsLabel);
  const waterfallHost = el("div");
  lookupBody.append(lookupStatus, related, filters, waterfallHost);

  const alertBody = card(t("history"));
  const tableWrap = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-3 mb-0");
  table.dataset.ui3TracingAlerts = "1";
  const head = el("thead");
  const tr = el("tr", "", "fw-semibold fs-7 text-muted");
  for (const label of ["time", "endpoint", "duration", "trace_id", "status", "node"]) tr.append(el("th", t(label)));
  head.append(tr);
  const body = el("tbody");
  table.append(head, body);
  tableWrap.append(table);
  alertBody.append(tableWrap);
  const historyStatus = el("div", "", "text-muted fs-8 mt-3");
  alertBody.append(historyStatus);

  for (const input of [...Object.values(inputs), enabled])
    input.addEventListener("input", () => {
      policyDirty = true;
      policyRevision++;
    });
  function renderSummary(data) {
    summary.replaceChildren();
    const items = [
      [t("requests_15m"), data.requestSamples ?? "—", "primary"],
      [t("p95"), data.p95Ms == null ? "—" : ms(data.p95Ms), "info"],
      [t("recent_slow"), data.samples ?? "—", "warning"],
      [t("critical"), data.critical || 0, data.critical ? "danger" : "success"],
      [
        t("tracing_state"),
        data.tracingEnabled ? t("active") : t("inactive"),
        data.tracingEnabled ? "success" : "warning"
      ]
    ];
    for (const [label, value, color] of items) {
      const col = el("div", "", "col-6 col-xl");
      const item = el("div", "", "card card-flush border border-gray-200 h-100");
      const content = el("div", "", "card-body p-4");
      content.append(
        el("div", label, "text-muted fs-8 fw-semibold mb-2"),
        el("div", String(value), "fs-3 fw-bold text-" + color)
      );
      item.append(content);
      col.append(item);
      summary.append(col);
    }
    if (!policyDirty) {
      enabled.checked = data.policy.enabled;
      inputs.thresholdMs.value = data.policy.thresholdMs;
      inputs.cooldownMinutes.value = data.policy.cooldownMinutes;
    }
  }

  function renderWaterfall(trace) {
    currentTrace = trace;
    filters.classList.replace("d-flex", "d-none");
    waterfallHost.replaceChildren();
    if (trace.unavailable || trace.notFound || !trace.spans?.length) {
      lookupStatus.textContent = trace.notFound
        ? t("not_found")
        : trace.unavailable
          ? t(
              {
                tempo_not_configured: "tempo_not_configured",
                trace_too_large: "trace_too_large",
                invalid_trace: "invalid_trace"
              }[trace.reason] || "tempo_unavailable"
            )
          : t("no_spans");
      lookupStatus.className = trace.unavailable ? "alert alert-light-warning" : "text-muted fs-7 mb-4";
      return;
    }
    lookupStatus.className = "text-muted fs-7 mb-4";
    serviceFilter.replaceChildren(new Option(t("all_services"), ""));
    for (const service of [...new Set(trace.spans.map(span => span.service))].sort())
      serviceFilter.append(new Option(service, service));
    errorFilter.checked = false;
    filters.classList.replace("d-none", "d-flex");
    renderFiltered();
  }

  function renderFiltered() {
    const trace = currentTrace;
    if (!trace?.spans?.length || disposed) return;
    const visible = trace.spans.filter(
      span =>
        (!serviceFilter.value || span.service === serviceFilter.value) &&
        (!errorFilter.checked || span.error || span.status >= 500)
    );
    lookupStatus.textContent =
      t("total") +
      ": " +
      ms(trace.durationMs) +
      " · " +
      t("filtered_spans", { visible: visible.length, total: trace.spans.length }) +
      (trace.truncated ? " · " + t("partial_trace") : "");
    waterfallHost.replaceChildren();
    if (!visible.length) {
      waterfallHost.append(el("p", t("no_matching_spans"), "text-muted fs-7"));
      return;
    }
    const idMap = new Map(trace.spans.map(s => [s.id, s]));
    const total = Math.max(Number(trace.durationMs), 1);
    const header = el("div", "", "d-flex justify-content-between text-muted fs-8 mb-2");
    header.append(el("span", "0 ms"), el("span", ms(total)));
    waterfallHost.append(header);
    const list = el("div", "", "d-flex flex-column gap-2");
    for (const span of visible) {
      let depth = 0;
      let parent = span.parentId;
      const visited = new Set([span.id]);
      while (parent && idMap.has(parent) && !visited.has(parent) && depth < 6) {
        visited.add(parent);
        depth += 1;
        parent = idMap.get(parent).parentId;
      }
      const row = el("div", "", "row g-2 align-items-center border-bottom pb-2");
      const label = el("div", "", "col-12 col-lg-4 text-truncate");
      const title = el("div", span.name, "fw-semibold fs-7 text-truncate");
      title.style.paddingLeft = Math.min(depth * 12, 72) + "px";
      title.title = span.service + " · " + span.name;
      label.append(title, el("div", span.service, "text-muted fs-8 text-truncate"));
      const timeline = el("div", "", "col-9 col-lg-6");
      const track = el("div", "", "position-relative rounded bg-light h-12px");
      track.setAttribute("role", "img");
      track.setAttribute("aria-label", span.name + ": " + ms(span.durationMs));
      const bar = el(
        "div",
        "",
        "position-absolute h-100 rounded bg-" + (span.error || span.status >= 500 ? "danger" : "primary")
      );
      bar.style.left = Math.max(0, Math.min(100, (span.offsetMs / total) * 100)) + "%";
      bar.style.width =
        Math.max(0.5, Math.min(100 - Number(bar.style.left.replace("%", "")), (span.durationMs / total) * 100)) + "%";
      bar.title = span.service + " · " + span.name + " · " + ms(span.durationMs);
      track.append(bar);
      timeline.append(track);
      const duration = el("div", ms(span.durationMs), "col-3 col-lg-2 text-end font-monospace fs-8");
      row.append(label, timeline, duration);
      list.append(row);
    }
    waterfallHost.append(list);
  }
  serviceFilter.addEventListener("change", renderFiltered);
  errorFilter.addEventListener("change", renderFiltered);

  async function loadOverview() {
    const version = ++overviewGeneration;
    overviewController?.abort();
    overviewController = new AbortController();
    try {
      const data = await api("/overview", { signal: overviewController.signal });
      if (!disposed && version === overviewGeneration) renderSummary(data);
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    }
  }

  function appendAlert(entry, target) {
    const row = el("tr");
    row.append(el("td", date(entry.time), "text-nowrap fs-8"));
    row.append(el("td", (entry.method || "") + " " + (entry.path || ""), "fs-8 text-break"));
    row.append(el("td", ms(entry.durationMs), "fw-bold text-warning text-nowrap fs-8"));
    const traceCell = el("td");
    if (entry.traceId) {
      const link = button(entry.traceId.slice(0, 12) + "…", "btn btn-sm btn-link p-0 font-monospace");
      link.title = entry.traceId;
      link.addEventListener("click", () => {
        traceInput.value = entry.traceId;
        searchTrace(entry.traceId);
      });
      traceCell.append(link);
    } else traceCell.textContent = "—";
    row.append(traceCell, el("td", entry.statusCode || "—", "fs-8"), el("td", entry.node || "—", "fs-8 text-break"));
    target.append(row);
  }
  alertPager = App.ui.dataTable({
    tableId: "admin.tracing-alerts",
    search: true,
    target: body,
    mode: "cursor",
    isActive: () => !disposed && host.isConnected,
    fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams({
        limit,
        q: query.q || "",
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      const result = await api("/alerts?" + params.toString(), { signal });
      return numbered ? result : { items: result.items, nextCursor: result.cursor };
    },
    append: (items, { result, target, numbered }) => {
      for (const item of items) appendAlert(item, target);
      historyStatus.textContent = numbered ? "" : result.nextCursor ? t("auto_load") : t("end");
    },
    onError: error => {
      if (!disposed && error?.name !== "AbortError") App.toast(error.message, true);
    }
  });
  const loadAlerts = () => alertPager.refresh();
  async function searchTrace(id) {
    const version = ++searchGeneration;
    searchController?.abort();
    currentTrace = null;
    filters.classList.replace("d-flex", "d-none");
    waterfallHost.replaceChildren();
    related.replaceChildren();
    if (!/^[0-9a-f]{16,32}$/i.test(id) || /^0+$/.test(id)) {
      search.disabled = false;
      lookupStatus.className = "alert alert-light-warning";
      lookupStatus.textContent = t("invalid_id");
      return;
    }
    id = id.toLowerCase().padStart(32, "0");
    const logs = el("a", t("related_system_logs"), "btn btn-sm btn-light-primary");
    logs.href = "/admin?tab=logs&traceId=" + id;
    related.append(logs);
    if (canReadApi) {
      const apiHistory = el("a", t("related_api_history"), "btn btn-sm btn-light-primary");
      apiHistory.href = "/admin?tab=core&coreTab=apiMonitor&apiTab=history&traceId=" + id;
      related.append(apiHistory);
    }
    searchController = new AbortController();
    search.disabled = true;
    lookupStatus.textContent = t("loading");
    try {
      const data = await api("/trace/" + encodeURIComponent(id), { signal: searchController.signal });
      if (disposed || searchGeneration !== version) return;
      renderWaterfall(data);
      const url = new URL(location.href);
      url.searchParams.set("traceId", id);
      history.replaceState(history.state, "", url.href);
    } catch (error) {
      if (!disposed && searchGeneration === version) {
        lookupStatus.textContent = error.message || t("tempo_unavailable");
        lookupStatus.className = "alert alert-light-danger";
      }
    } finally {
      if (!disposed && searchGeneration === version) search.disabled = false;
    }
  }

  lookupForm.addEventListener("submit", event => {
    event.preventDefault();
    searchTrace(traceInput.value.trim().toLowerCase());
  });
  save.addEventListener("click", async () => {
    const payload = {
      enabled: enabled.checked,
      thresholdMs: Number(inputs.thresholdMs.value),
      cooldownMinutes: Number(inputs.cooldownMinutes.value)
    };
    if (
      !Number.isInteger(payload.thresholdMs) ||
      payload.thresholdMs < 200 ||
      payload.thresholdMs > 60000 ||
      !Number.isInteger(payload.cooldownMinutes) ||
      payload.cooldownMinutes < 1 ||
      payload.cooldownMinutes > 1440
    ) {
      App.toast(t("invalid_policy"), true);
      return;
    }
    save.disabled = true;
    const revision = policyRevision;
    try {
      await api("/policy", { method: "PUT", body: payload });
      if (disposed) return;
      if (policyRevision === revision) policyDirty = false;
      App.toast(t("saved"));
      await loadOverview();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      if (!disposed) save.disabled = !canWrite;
    }
  });
  refresh.addEventListener("click", async () => {
    try {
      await Promise.all([loadOverview(), loadAlerts()]);
    } catch (error) {
      App.toast(error.message, true);
    }
  });

  // Reuse the existing permission-scoped system log socket for realtime slow API alerts.
  let refreshTimer = null;
  const socket = window.App?.socket;
  const onSystemLog = entry => {
    if (disposed || entry?.message !== "tracing.slow_api") return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (disposed) return;
      Promise.all([loadOverview(), loadAlerts()]).catch(error => {
        if (!disposed) App.toast(error.message, true);
      });
    }, 500);
  };
  const onConnect = () => {
    if (!disposed)
      Promise.all([loadOverview(), loadAlerts()]).catch(error => {
        if (!disposed) App.toast(error.message, true);
      });
  };
  socket?.on?.("system:log", onSystemLog);
  socket?.on?.("connect", onConnect);

  Promise.all([loadOverview(), alertPager.ready]).catch(error => {
    if (!disposed) App.toast(error.message, true);
  });
  const fromUrl = new URLSearchParams(location.search).get("traceId");
  if (fromUrl) {
    traceInput.value = fromUrl;
    void searchTrace(fromUrl);
  }
  return () => {
    disposed = true;
    overviewGeneration++;
    searchGeneration++;
    overviewController?.abort();
    searchController?.abort();
    clearTimeout(refreshTimer);
    socket?.off?.("system:log", onSystemLog);
    socket?.off?.("connect", onConnect);
    alertPager?.destroy();
    alertPager = null;
  };
};
