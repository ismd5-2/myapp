/** P4 SLO/Capacity dashboard: realtime metrics, baseline and editable thresholds. */
window.renderSloCapacity = (panel, vi, options = {}) => {
  const canWrite = options.canWrite === true;
  const t = key => App.t(`frontend.slo_capacity.${key}`);
  const socket = window.App?.socket;
  let ended = false;
  let saving = false;
  let readController = null;
  let readGeneration = 0;
  let liveVersion = 0;
  let watchGeneration = 0;
  let settingsRendered = false;
  let selectedBaseline = null;

  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const active = () => !ended && panel.isConnected;
  const number = (value, digits = 1) =>
    value !== null && value !== undefined && Number.isFinite(Number(value))
      ? Number(value).toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: digits })
      : "—";
  const ms = value =>
    value !== null && value !== undefined && Number.isFinite(Number(value)) ? number(value) + " ms" : "—";
  const pct = value =>
    value !== null && value !== undefined && Number.isFinite(Number(value)) ? number(value, 2) + "%" : "—";
  const statusClass = status =>
    status === "healthy" ? "success" : status === "breach" || status === "warning" ? "danger" : "warning";
  const statusLabel = status =>
    ({
      healthy: App.t("frontend.slo_capacity.healthy"),
      breach: App.t("frontend.slo_capacity.breached"),
      warning: App.t("frontend.slo_capacity.attention"),
      insufficient: App.t("frontend.slo_capacity.building_baseline")
    })[status] ||
    status ||
    "—";

  const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-6");
  const heading = node("div");
  heading.append(
    node("h2", App.t("frontend.slo_capacity.slo_performance_capacity"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.slo_capacity.tracks_the_latest_15_minutes_with_persisted_baselines_alerts_requ"),
      "text-muted fs-7"
    )
  );
  const actions = node("div", "", "d-flex align-items-center gap-3 align-self-start");
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  actions.append(connection, refresh);
  header.append(heading, actions);

  const loadStatus = node("div", "", "text-muted mb-4");
  loadStatus.dataset.capacityStatus = "1";
  loadStatus.setAttribute("role", "status");
  const alertHost = node("div", "", "mb-5");
  const kpis = node("div", "", "row g-4 mb-6");
  const kpiRefs = {};
  for (const [key, label] of [
    ["requestRps", App.t("frontend.slo_capacity.requests_sec")],
    ["jobBacklog", App.t("frontend.slo_capacity.job_backlog")],
    ["sockets", App.t("frontend.slo_capacity.socket_connections")],
    ["eventLoop", App.t("frontend.slo_capacity.event_loop_p95")]
  ]) {
    const col = node("div", "", "col-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4 p-lg-5");
    const value = node("div", "—", "fs-2hx fw-bold text-gray-900");
    body.append(value, node("div", label, "text-muted fw-semibold fs-7 mt-1"));
    card.append(body);
    col.append(card);
    kpis.append(col);
    kpiRefs[key] = value;
  }

  const sloCard = node("section", "", "card border mb-6");
  const sloBody = node("div", "", "card-body p-4 p-lg-6");
  sloBody.append(node("h3", App.t("frontend.slo_capacity.service_level_objectives"), "fs-4 fw-bold mb-4"));
  const tableWrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-bordered align-middle gy-3 mb-0");
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const label of [
    App.t("frontend.slo_capacity.group"),
    "SLO",
    "p50",
    "p95",
    "p99",
    App.t("frontend.api_management.errors_2"),
    App.t("frontend.slo_capacity.samples"),
    App.t("login_security.state")
  ])
    hr.append(node("th", label, "text-muted fw-semibold fs-7"));
  thead.append(hr);
  const tbody = document.createElement("tbody");
  tbody.dataset.sloGroups = "1";
  table.append(thead, tbody);
  tableWrap.append(table);
  sloBody.append(tableWrap);
  sloCard.append(sloBody);

  const capacityGrid = node("div", "", "row g-4 mb-6");
  const capacityRefs = {};
  for (const [key, label] of [
    ["mongodb", "MongoDB"],
    ["redis", "Redis"],
    ["memory", App.t("frontend.slo_capacity.node_js_process")],
    ["queues", App.t("frontend.slo_capacity.queues")]
  ]) {
    const col = node("div", "", "col-12 col-md-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-5");
    const value = node("div", "—", "fw-bold fs-3 text-gray-900 mb-2");
    const detail = node("div", "", "text-muted fs-7");
    body.append(node("div", label, "text-muted fw-semibold fs-7 mb-2"), value, detail);
    card.append(body);
    col.append(card);
    capacityGrid.append(col);
    capacityRefs[key] = { value, detail };
  }

  const baseline = node("section", "", "card border mb-6");
  const baselineBody = node("div", "", "card-body p-4 p-lg-6");
  const baselineHeader = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
  baselineHeader.append(node("h3", App.t("frontend.slo_capacity.historical_baseline"), "fs-4 fw-bold mb-0"));
  const baselineRange = node("select", "", "form-select form-select-sm w-auto");
  baselineRange.dataset.capacityBaselineRange = "1";
  baselineRange.setAttribute("aria-label", App.t("frontend.slo_capacity.baseline_range"));
  for (const hours of [1, 6, 24, 72, 168]) {
    const option = node("option", App.t("frontend.slo_capacity.baseline_hours", { hours }));
    option.value = String(hours);
    baselineRange.append(option);
  }
  baselineRange.value = "24";
  baselineHeader.append(baselineRange);
  baselineBody.append(baselineHeader);
  const baselineGrid = node("div", "", "row g-4");
  const baselineRefs = {};
  for (const [key, label] of [
    ["avgRps", App.t("frontend.slo_capacity.average_rps")],
    ["peakRps", App.t("frontend.slo_capacity.peak_rps")],
    ["peakJobs", App.t("frontend.slo_capacity.peak_job_backlog")],
    ["peakWebhooks", App.t("frontend.slo_capacity.peak_webhook_backlog")],
    ["peakSockets", App.t("frontend.slo_capacity.peak_sockets")]
  ]) {
    const col = node("div", "", "col-6 col-xl");
    const box = node("div", "", "border rounded p-4 h-100");
    const value = node("div", "—", "fs-3 fw-bold");
    box.append(value, node("div", label, "text-muted fs-8 mt-1"));
    col.append(box);
    baselineGrid.append(col);
    baselineRefs[key] = value;
  }
  const baselineMeta = node("div", "", "text-muted fs-8 mt-4");
  baselineMeta.dataset.capacityBaselineStatus = "1";
  baselineMeta.setAttribute("role", "status");
  const trendHeading = node("div", "", "d-flex flex-wrap gap-3 align-items-center justify-content-between mt-5");
  const trendMetric = node("select", "", "form-select form-select-sm w-auto mw-100");
  trendMetric.dataset.capacityTrendMetric = "1";
  trendMetric.setAttribute("aria-label", App.t("frontend.slo_capacity.trend_metric"));
  const trendMetrics = {
    requestRatePerSecond: "requests_sec",
    jobBacklog: "job_backlog",
    webhookBacklog: "webhook_backlog",
    socketConnections: "socket_connections",
    eventLoopP95Ms: "event_loop_p95"
  };
  for (const [key, label] of Object.entries(trendMetrics)) {
    const option = node("option", t(label));
    option.value = key;
    trendMetric.append(option);
  }
  trendHeading.append(node("h4", App.t("frontend.slo_capacity.capacity_trend"), "fs-5 mb-0"), trendMetric);
  const trendMeta = node("p", "", "text-muted fs-8 mt-2");
  const trendChart = node("div", "", "overflow-hidden");
  trendChart.dataset.capacityTrend = "1";
  trendChart.setAttribute("role", "img");
  baselineBody.append(baselineGrid, baselineMeta, trendHeading, trendMeta, trendChart);
  baseline.append(baselineBody);
  const budgetCard = node("section", "", "card card-body border mb-6");
  const budgetHeading = node("div", "", "d-flex flex-wrap gap-3 align-items-center justify-content-between");
  budgetHeading.append(node("h3", App.t("frontend.slo_capacity.error_budget"), "fs-4 mb-0"));
  const budgetGroup = node("select", "", "form-select form-select-sm w-auto mw-100");
  budgetGroup.setAttribute("aria-label", App.t("frontend.slo_capacity.group"));
  budgetGroup.dataset.errorBudgetGroup = "1";
  budgetHeading.append(budgetGroup);
  const budgetMeta = node("p", "", "text-muted fs-8 my-3");
  const budgetWindows = node("div", "", "row g-3");
  budgetWindows.dataset.errorBudgetWindows = "1";
  budgetCard.append(budgetHeading, budgetMeta, budgetWindows);
  let chart = null;
  let chartKey = null;
  let currentBudget = null;

  const settingsCard = node("section", "", "card border");
  const settingsBody = node("div", "", "card-body p-4 p-lg-6");
  settingsBody.append(
    node("h3", App.t("frontend.slo_capacity.slo_capacity_thresholds"), "fs-4 fw-bold mb-1"),
    node(
      "p",
      App.t("frontend.slo_capacity.these_values_are_alert_thresholds_not_hard_traffic_limits"),
      "text-muted fs-7 mb-5"
    )
  );
  const settingsForm = document.createElement("form");
  settingsForm.dataset.editModal = "admin.edit";
  settingsForm.className = "row g-4";
  settingsForm.dataset.capacitySettings = "1";
  const fields = new Map();
  const addField = (key, label, suffix = "", step = "1") => {
    const col = node("div", "", "col-12 col-md-6 col-xl-3");
    const field = node("div", "", "fv-row");
    const lab = node("label", label, "form-label fs-7 fw-semibold");
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.step = step;
    input.className = "form-control form-control-sm";
    input.dataset.setting = key;
    input.disabled = true;
    const group = node("div", "", suffix ? "input-group input-group-sm" : "");
    if (suffix) {
      group.append(input, node("span", suffix, "input-group-text"));
      field.append(lab, group);
    } else field.append(lab, input);
    col.append(field);
    settingsForm.append(col);
    fields.set(key, input);
  };
  addField("minSamples", App.t("frontend.slo_capacity.minimum_samples"));
  addField("alertConsecutive", App.t("frontend.slo_capacity.consecutive_breaches"));
  addField("alertCooldownMinutes", App.t("frontend.slo_capacity.alert_cooldown"), App.t("frontend.slo_capacity.min"));
  addField("capacity.requestRps", App.t("frontend.slo_capacity.requests_sec_2"));
  addField("capacity.jobBacklog", App.t("frontend.slo_capacity.job_backlog_2"));
  addField("capacity.webhookBacklog", App.t("frontend.slo_capacity.webhook_backlog"));
  addField("capacity.socketConnections", App.t("frontend.slo_capacity.socket_connections_2"));
  addField("capacity.eventLoopP95Ms", App.t("frontend.slo_capacity.event_loop_p95"), "ms");
  addField("capacity.processCpuPct", App.t("frontend.slo_capacity.cpu_budget"), "%");
  addField("capacity.processRssMb", App.t("frontend.slo_capacity.process_rss"), "MB");
  addField("capacity.mongoLatencyMs", App.t("frontend.slo_capacity.mongo_latency"), "ms");
  addField("capacity.redisLatencyMs", App.t("frontend.slo_capacity.redis_latency"), "ms");

  const sloHeading = node("div", "", "col-12 mt-6");
  sloHeading.append(node("h4", App.t("frontend.slo_capacity.per_service_thresholds"), "fs-6 fw-bold mb-0"));
  settingsForm.append(sloHeading);
  for (const [name, label] of [
    ["auth", "Auth"],
    ["adminApi", App.t("frontend.slo_capacity.admin_api")],
    ["publicPages", App.t("frontend.slo_capacity.public_pages")],
    ["bffWeb", "BFF Web"],
    ["bffMobile", "BFF Mobile"],
    ["bffAdmin", "BFF Admin"],
    ["webhooks", "Webhooks"],
    ["jobs", App.t("frontend.slo_capacity.job_queue")]
  ]) {
    addField("slo." + name + ".targetPct", label + " SLO", "%", "0.1");
    addField("slo." + name + ".p95Ms", label + " p95", "ms");
    addField("slo." + name + ".errorRatePct", label + " " + App.t("frontend.api_management.errors"), "%", "0.1");
  }
  const settingsResult = node("div", "", "col-12");
  if (canWrite) {
    const save = node("button", App.t("frontend.admin_operations.save_thresholds"), "btn btn-sm btn-primary");
    save.type = "submit";
    save.disabled = true;
    settingsResult.append(save);
  } else
    settingsResult.append(node("div", App.t("frontend.slo_capacity.you_have_read_only_access"), "text-muted fs-7"));
  settingsForm.append(settingsResult);
  settingsBody.append(settingsForm);
  settingsCard.append(settingsBody);

  const clusterCard = node("section", "", "card border mb-6");
  const clusterBody = node("div", "", "card-body p-4 p-lg-6");
  const clusterStatus = node("div", "", "text-muted fs-7 mb-4");
  clusterBody.append(node("h3", App.t("frontend.slo_capacity.cluster_nodes"), "fs-4 fw-bold"), clusterStatus);
  const clusterWrap = node("div", "", "table-responsive");
  const clusterTable = node("table", "", "table table-row-bordered align-middle fs-7");
  const clusterHead = node("thead"),
    clusterHeadRow = node("tr");
  for (const label of [
    App.t("frontend.slo_capacity.node"),
    App.t("login_security.state"),
    App.t("frontend.slo_capacity.release"),
    "RPS",
    App.t("frontend.slo_capacity.socket_connections"),
    "RSS (MB)",
    "CPU (%)",
    "Redis",
    App.t("login_security.time")
  ])
    clusterHeadRow.append(node("th", label));
  clusterHead.append(clusterHeadRow);
  clusterTable.style.minWidth = "900px";
  table.style.minWidth = "760px";
  const clusterRows = node("tbody");
  clusterRows.dataset.clusterNodes = "1";
  clusterTable.append(clusterHead, clusterRows);
  clusterWrap.append(clusterTable);
  clusterBody.append(clusterWrap);
  clusterCard.append(clusterBody);
  panel.replaceChildren(
    header,
    loadStatus,
    alertHost,
    kpis,
    clusterCard,
    sloCard,
    capacityGrid,
    budgetCard,
    baseline,
    settingsCard
  );

  const getPath = (obj, path) => path.split(".").reduce((value, part) => value?.[part], obj);
  const setPath = (obj, path, value) => {
    const parts = path.split(".");
    let target = obj;
    for (const part of parts.slice(0, -1)) target = target[part] ||= {};
    target[parts.at(-1)] = value;
  };
  const renderSettings = value => {
    if (settingsRendered || !value) return;
    settingsRendered = true;
    for (const [key, input] of fields) {
      const current = getPath(value, key);
      input.value = current ?? "";
      input.disabled = !canWrite;
    }
    const save = settingsForm.querySelector("button");
    if (save) save.disabled = false;
  };

  const groupLabels = {
    auth: "Auth",
    adminApi: App.t("frontend.slo_capacity.admin_api"),
    publicPages: App.t("frontend.slo_capacity.public_pages"),
    bffWeb: "BFF Web",
    bffMobile: "BFF Mobile",
    bffAdmin: "BFF Admin",
    webhooks: "Webhooks",
    jobs: App.t("frontend.slo_capacity.job_queue")
  };
  for (const [key, label] of Object.entries({ api: App.t("frontend.slo_capacity.general_api"), ...groupLabels })) {
    const option = node("option", label);
    option.value = key;
    budgetGroup.append(option);
  }
  trendMetric.addEventListener("change", drawTrend);
  budgetGroup.addEventListener("change", drawBudget);
  const groupPager = App.ui.snapshotTable({
    tableId: "admin.slo-groups",
    target: tbody,
    isActive: active,
    searchText: ({ name, item }) => [groupLabels[name], statusLabel(item.status)].join(" "),
    append: (items, { target }) => {
      for (const { name, item } of items) {
        const row = node("tr");
        const values = [
          groupLabels[name],
          pct(item.policy?.targetPct),
          ms(item.latency?.p50Ms),
          ms(item.latency?.p95Ms) + " / " + ms(item.policy?.p95Ms),
          ms(item.latency?.p99Ms),
          pct(item.errorRatePct) + " / " + pct(item.policy?.errorRatePct),
          number(item.samples, 0)
        ];
        for (const text of values) row.append(node("td", text, "fs-7"));
        const state = node("td");
        state.append(node("span", statusLabel(item.status), "badge badge-light-" + statusClass(item.status)));
        row.append(state);
        target.append(row);
      }
    }
  });
  const nodeStatus = item =>
    App.t(item.state === "active" ? "frontend.slo_capacity.node_active" : "frontend.slo_capacity.node_stale");
  const clusterPager = App.ui.snapshotTable({
    tableId: "admin.slo-nodes",
    target: clusterRows,
    isActive: active,
    searchText: item =>
      [item.label, item.instanceId, nodeStatus(item), item.release?.coreVersion, item.release?.releaseSha].join(" "),
    append: (items, { target }) => {
      for (const item of items) {
        const row = node("tr");
        for (const text of [
          item.label || item.instanceId,
          nodeStatus(item),
          (item.release?.coreVersion || "—") + " / " + (item.release?.releaseSha?.slice(0, 7) || "—"),
          number(item.capacity?.requestRatePerSecond, 2),
          number(item.capacity?.socketConnections, 0),
          number(item.capacity?.process?.rssMb),
          number(item.capacity?.process?.cpuPct),
          App.t(
            item.transport?.connected
              ? "frontend.slo_capacity.redis_up"
              : item.transport?.configured
                ? "frontend.slo_capacity.redis_fallback"
                : "activity.disabled"
          ),
          App.formatDateTime(item.measuredAt)
        ])
          row.append(node("td", text, "text-break"));
        target.append(row);
      }
    }
  });

  function render(value) {
    if (!active() || !value?.capacity) return;
    loadStatus.replaceChildren();
    void clusterPager.setItems(value.cluster?.nodes || []);
    if (value.cluster) {
      clusterStatus.textContent =
        App.t("frontend.slo_capacity.cluster_summary", {
          active: value.cluster.activeNodes,
          expected: value.cluster.expectedNodes,
          missing: value.cluster.missingNodes
        }) +
        " · " +
        App.t("frontend.slo_capacity.histogram_note");
      clusterStatus.append(node("div", App.t("frontend.slo_capacity.node_limit", { limit: 64 }), "mt-2"));
      if (value.cluster.limited)
        clusterStatus.append(node("div", App.t("frontend.slo_capacity.node_limit_reached"), "text-warning"));
      if (value.cluster.localOnly)
        clusterStatus.append(node("div", App.t("frontend.slo_capacity.local_only"), "text-warning"));
    }
    alertHost.replaceChildren();
    if (value.breaches?.length || Object.values(value.slo || {}).some(item => item.status === "breach")) {
      const warning = node(
        "div",
        App.t("frontend.slo_capacity.one_or_more_slo_capacity_thresholds_are_exceeded_incidents_are_cr"),
        "alert alert-warning mb-0"
      );
      alertHost.append(warning);
    }
    if (
      value.cluster?.status === "degraded" ||
      value.capacity.jobs?.status === "unavailable" ||
      value.capacity.webhooks?.status === "unavailable"
    )
      alertHost.append(node("p", App.t("frontend.slo_capacity.partial_metrics"), "text-warning mt-2"));
    if (value.status === "insufficient") alertHost.append(node("p", statusLabel("insufficient"), "text-muted"));

    kpiRefs.requestRps.textContent = number(value.capacity.requestRatePerSecond, 2);
    kpiRefs.jobBacklog.textContent = number(value.capacity.jobs?.backlog, 0);
    kpiRefs.sockets.textContent = number(value.capacity.socketConnections, 0);
    kpiRefs.eventLoop.textContent = ms(value.capacity.eventLoop?.p95Ms);

    void groupPager.setItems(
      Object.keys(groupLabels)
        .filter(name => value.slo?.[name])
        .map(name => ({ name, item: value.slo[name] }))
    );

    capacityRefs.mongodb.value.textContent = ms(value.capacity.mongodb?.latencyMs);
    capacityRefs.mongodb.detail.textContent =
      App.t("frontend.slo_capacity.threshold") + ms(value.settings.capacity.mongoLatencyMs);
    capacityRefs.redis.value.textContent =
      value.capacity.redis?.status === "disabled" ? App.t("activity.disabled") : ms(value.capacity.redis?.latencyMs);
    capacityRefs.redis.detail.textContent =
      App.t("frontend.slo_capacity.threshold") + ms(value.settings.capacity.redisLatencyMs);
    capacityRefs.memory.value.textContent = number(value.capacity.process?.rssMb) + " MB";
    capacityRefs.memory.detail.textContent =
      App.t("frontend.slo_capacity.heap") +
      number(value.capacity.process?.heapUsedMb) +
      " MB · " +
      App.t("frontend.slo_capacity.system_ram") +
      pct(value.capacity.process?.memoryUsedPct);
    capacityRefs.queues.value.textContent =
      number(value.capacity.jobs?.backlog, 0) + " / " + number(value.capacity.webhooks?.backlog, 0);
    capacityRefs.queues.detail.textContent =
      App.t("frontend.slo_capacity.job_webhook_oldest_job") + number(value.capacity.jobs?.oldestQueuedSeconds, 0) + "s";

    if (String(value.baseline?.hours ?? 24) === baselineRange.value && value.baseline) renderBaseline(value.baseline);
    if (value.budget) {
      currentBudget = value.budget;
      drawBudget();
    }
    renderSettings(value.settings);
  }

  function renderBaseline(baselineValue) {
    selectedBaseline = baselineValue;
    baselineMeta.dataset.hours = baselineValue?.hours ?? "";
    const base = baselineValue?.summary || {};
    baselineRefs.avgRps.textContent = number(base.averageRequestRps, 2);
    baselineRefs.peakRps.textContent = number(base.peakRequestRps, 2);
    baselineRefs.peakJobs.textContent = number(base.peakJobBacklog, 0);
    baselineRefs.peakWebhooks.textContent = number(base.peakWebhookBacklog, 0);
    baselineRefs.peakSockets.textContent = number(base.peakSocketConnections, 0);
    baselineMeta.textContent = !baselineValue
      ? App.t("frontend.slo_capacity.loading_snapshot")
      : baselineValue.available === false
        ? App.t("frontend.slo_capacity.baseline_unavailable")
        : App.t("frontend.slo_capacity.baseline_snapshots") + number(baselineValue.samples, 0);
    drawTrend();
  }

  function drawTrend() {
    const trend = selectedBaseline?.trend;
    const key = trendMetric.value;
    const data = (trend?.points || []).map(point => [point.at, point[key]]);
    const signature = JSON.stringify([key, data]);
    if (signature === chartKey) return;
    chartKey = signature;
    chart?.destroy();
    chart = null;
    trendChart.replaceChildren();
    const label = t(trendMetrics[key]);
    trendChart.setAttribute("aria-label", label);
    if (!data.some(([, value]) => Number.isFinite(value))) {
      trendMeta.textContent = App.t("frontend.slo_capacity.trend_empty");
      return;
    }
    trendMeta.textContent = App.t("frontend.slo_capacity.trend_interval", { minutes: trend.intervalMinutes });
    if (!window.ApexCharts) {
      trendMeta.textContent = App.t("frontend.slo_capacity.trend_unavailable");
      return;
    }
    const instance = new window.ApexCharts(trendChart, {
      chart: {
        type: "line",
        height: 230,
        toolbar: { show: false },
        animations: { enabled: false },
        foreColor: "var(--bs-gray-600)",
        fontFamily: "inherit"
      },
      theme: { mode: document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light" },
      stroke: { curve: "straight", width: 2 },
      markers: { size: 3 },
      xaxis: { type: "datetime", labels: { formatter: App.siteTime.chartLabel, hideOverlappingLabels: true } },
      yaxis: { min: 0, labels: { formatter: value => number(value) } },
      tooltip: { x: { formatter: value => App.formatDateTime(value) } },
      series: [{ name: label, data }]
    });
    chart = instance;
    Promise.resolve(instance.render()).catch(() => {
      if (chart === instance && active()) trendMeta.textContent = App.t("frontend.slo_capacity.trend_unavailable");
    });
  }

  function drawBudget() {
    if (!currentBudget) return;
    budgetMeta.textContent = App.t("frontend.slo_capacity.budget_note", {
      time: App.formatDateTime(currentBudget.endsAt)
    });
    budgetWindows.replaceChildren();
    for (const item of currentBudget.groups[budgetGroup.value] || []) {
      const col = node("div", "", "col-12 col-md-4");
      const card = node("div", "", "border rounded h-100 p-3");
      card.dataset.errorBudgetState = item.status;
      const value = item.status === "ready" ? number(item.rate, 2) + "×" : t("budget_" + item.status);
      card.append(
        node("p", App.t("frontend.slo_capacity.budget_window", { minutes: item.minutes }), "text-muted mb-1"),
        node("p", value, "fw-bold mb-1 " + (item.rate > 1 || item.status === "exhausted" ? "text-warning" : "")),
        node(
          "p",
          App.t("frontend.slo_capacity.budget_counts", {
            errors: number(item.errors, 0),
            samples: number(item.samples, 0),
            covered: item.covered,
            expected: item.expected
          }),
          "text-muted fs-8 mb-0"
        )
      );
      col.append(card);
      budgetWindows.append(col);
    }
  }

  async function load() {
    if (!active()) return;
    readController?.abort();
    const controller = new AbortController();
    readController = controller;
    const generation = ++readGeneration,
      version = liveVersion;
    refresh.disabled = true;
    if (!settingsRendered) loadStatus.textContent = App.t("frontend.slo_capacity.loading_snapshot");
    try {
      const hours = baselineRange.value;
      const value = (await App.request("/api/admin/system/capacity?hours=" + hours, { signal: controller.signal }))
        .data;
      if (!active() || generation !== readGeneration) return;
      if (version === liveVersion) render(value);
      else if (hours !== "24" || !selectedBaseline) renderBaseline(value.baseline);
    } catch (error) {
      if (!active() || controller.signal.aborted || generation !== readGeneration) return;
      if (!selectedBaseline) baselineMeta.textContent = App.t("frontend.slo_capacity.baseline_unavailable");
      if (version !== liveVersion && baselineRange.value === "24") return;
      const retry = node("button", App.t("frontend.slo_capacity.retry_snapshot"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.dataset.capacityRetry = "1";
      retry.addEventListener("click", () => void load());
      loadStatus.replaceChildren(node("span", error.message, "me-3"), retry);
    } finally {
      if (active() && generation === readGeneration) refresh.disabled = false;
    }
  }

  settingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || saving || !active() || !settingsRendered) return;
    const payload = {};
    for (const [key, input] of fields) setPath(payload, key, Number(input.value));
    saving = true;
    const save = settingsForm.querySelector("button");
    save.disabled = true;
    try {
      const result = (await App.request("/api/admin/system/capacity/settings", { method: "PUT", body: payload })).data;
      if (!active()) return;
      settingsRendered = false;
      renderSettings(result);
      App.toast(App.t("frontend.slo_capacity.slo_capacity_thresholds_saved"));
      await load();
    } catch (error) {
      if (active()) App.toast(error.message, true);
    } finally {
      saving = false;
      if (active()) save.disabled = false;
    }
  });
  refresh.addEventListener("click", load);
  baselineRange.addEventListener("change", () => {
    renderBaseline(null);
    void load();
  });

  const onCapacity = value => {
    if (!active() || !value?.capacity) return;
    liveVersion += 1;
    render(value);
  };
  const onConnect = () => watch();
  const onDisconnect = () => {
    watchGeneration += 1;
    connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
  };
  const onVisibility = () => {
    if (document.hidden) {
      watchGeneration += 1;
      socket?.emit("system:capacity-watch", false);
    } else watch();
  };
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    const generation = ++watchGeneration,
      version = liveVersion;
    socket.emit("system:capacity-watch", true, result => {
      if (!active() || generation !== watchGeneration || document.hidden) return;
      if (result?.error === "busy") return;
      if (result?.error) {
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        return;
      }
      connection.className = "bullet bullet-dot bg-success h-10px w-10px";
      if (version === liveVersion) onCapacity(result);
    });
  }

  socket?.on("system:capacity", onCapacity);
  socket?.on("connect", onConnect);
  socket?.on("disconnect", onDisconnect);
  document.addEventListener("visibilitychange", onVisibility);
  load().then(watch);

  return () => {
    ended = true;
    groupPager.destroy();
    clusterPager.destroy();
    chart?.destroy();
    readGeneration += 1;
    watchGeneration += 1;
    readController?.abort();
    socket?.emit("system:capacity-watch", false);
    socket?.off("system:capacity", onCapacity);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    document.removeEventListener("visibilitychange", onVisibility);
  };
};
