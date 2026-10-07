/** P4 SLO/Capacity dashboard: realtime metrics, baseline and editable thresholds. */
window.renderSloCapacity = (panel, vi, options = {}) => {
  const t = (vn, en) => (vi ? vn : en);
  const canWrite = options.canWrite === true;
  const socket = window.App?.socket;
  let ended = false;
  let busy = false;
  let settingsRendered = false;

  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const active = () => !ended && panel.isConnected;
  const number = (value, digits = 1) =>
    Number.isFinite(Number(value))
      ? Number(value).toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: digits })
      : "—";
  const ms = value => (Number.isFinite(Number(value)) ? number(value) + " ms" : "—");
  const pct = value => (Number.isFinite(Number(value)) ? number(value, 2) + "%" : "—");
  const statusClass = status =>
    status === "healthy" ? "success" : status === "breach" || status === "warning" ? "danger" : "warning";
  const statusLabel = status =>
    ({
      healthy: t("Đạt", "Healthy"),
      breach: t("Vi phạm", "Breached"),
      warning: t("Cần chú ý", "Attention"),
      insufficient: t("Đang lấy baseline", "Building baseline")
    })[status] ||
    status ||
    "—";

  const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-6");
  const heading = node("div");
  heading.append(
    node("h2", t("SLO, hiệu năng & công suất", "SLO, performance & capacity"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Theo dõi 15 phút gần nhất và baseline lưu định kỳ. Cảnh báo chỉ tạo sau nhiều lần vượt ngưỡng liên tiếp.",
        "Tracks the latest 15 minutes with persisted baselines. Alerts require consecutive threshold breaches."
      ),
      "text-muted fs-7"
    )
  );
  const actions = node("div", "", "d-flex align-items-center gap-3 align-self-start");
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  actions.append(connection, refresh);
  header.append(heading, actions);

  const alertHost = node("div", "", "mb-5");
  const kpis = node("div", "", "row g-4 mb-6");
  const kpiRefs = {};
  for (const [key, label] of [
    ["requestRps", t("Request / giây", "Requests / sec")],
    ["jobBacklog", t("Job đang chờ", "Job backlog")],
    ["sockets", t("Socket đang kết nối", "Socket connections")],
    ["eventLoop", t("Event-loop p95", "Event-loop p95")]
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
  sloBody.append(node("h3", t("Mục tiêu dịch vụ (SLO)", "Service level objectives"), "fs-4 fw-bold mb-4"));
  const tableWrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-bordered align-middle gy-3 mb-0");
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const label of [
    t("Nhóm", "Group"),
    "SLO",
    "p50",
    "p95",
    "p99",
    t("Lỗi", "Errors"),
    t("Mẫu", "Samples"),
    t("Trạng thái", "Status")
  ])
    hr.append(node("th", label, "text-muted fw-semibold fs-7"));
  thead.append(hr);
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);
  tableWrap.append(table);
  sloBody.append(tableWrap);
  sloCard.append(sloBody);

  const capacityGrid = node("div", "", "row g-4 mb-6");
  const capacityRefs = {};
  for (const [key, label] of [
    ["mongodb", "MongoDB"],
    ["redis", "Redis"],
    ["memory", t("Tiến trình Node.js", "Node.js process")],
    ["queues", t("Hàng đợi", "Queues")]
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
  baselineBody.append(node("h3", t("Baseline 24 giờ", "24-hour baseline"), "fs-4 fw-bold mb-4"));
  const baselineGrid = node("div", "", "row g-4");
  const baselineRefs = {};
  for (const [key, label] of [
    ["avgRps", t("RPS trung bình", "Average RPS")],
    ["peakRps", t("RPS cao nhất", "Peak RPS")],
    ["peakJobs", t("Job backlog cao nhất", "Peak job backlog")],
    ["peakSockets", t("Socket cao nhất", "Peak sockets")]
  ]) {
    const col = node("div", "", "col-6 col-xl-3");
    const box = node("div", "", "border rounded p-4 h-100");
    const value = node("div", "—", "fs-3 fw-bold");
    box.append(value, node("div", label, "text-muted fs-8 mt-1"));
    col.append(box);
    baselineGrid.append(col);
    baselineRefs[key] = value;
  }
  const baselineMeta = node("div", "", "text-muted fs-8 mt-4");
  baselineBody.append(baselineGrid, baselineMeta);
  baseline.append(baselineBody);

  const settingsCard = node("section", "", "card border");
  const settingsBody = node("div", "", "card-body p-4 p-lg-6");
  settingsBody.append(
    node("h3", t("Ngưỡng SLO & công suất", "SLO & capacity thresholds"), "fs-4 fw-bold mb-1"),
    node(
      "p",
      t(
        "Các giá trị này là giới hạn cảnh báo, không phải giới hạn cứng chặn traffic.",
        "These values are alert thresholds, not hard traffic limits."
      ),
      "text-muted fs-7 mb-5"
    )
  );
  const settingsForm = document.createElement("form");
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
    input.disabled = !canWrite;
    const group = node("div", "", suffix ? "input-group input-group-sm" : "");
    if (suffix) {
      group.append(input, node("span", suffix, "input-group-text"));
      field.append(lab, group);
    } else field.append(lab, input);
    col.append(field);
    settingsForm.append(col);
    fields.set(key, input);
  };
  addField("minSamples", t("Mẫu tối thiểu", "Minimum samples"));
  addField("alertConsecutive", t("Số lần vượt liên tiếp", "Consecutive breaches"));
  addField("alertCooldownMinutes", t("Cooldown cảnh báo", "Alert cooldown"), t("phút", "min"));
  addField("capacity.requestRps", t("Request/giây", "Requests/sec"));
  addField("capacity.jobBacklog", t("Job backlog", "Job backlog"));
  addField("capacity.webhookBacklog", t("Webhook backlog", "Webhook backlog"));
  addField("capacity.socketConnections", t("Socket connections", "Socket connections"));
  addField("capacity.eventLoopP95Ms", t("Event-loop p95", "Event-loop p95"), "ms");
  addField("capacity.processRssMb", t("RSS tiến trình", "Process RSS"), "MB");
  addField("capacity.mongoLatencyMs", t("Mongo latency", "Mongo latency"), "ms");
  addField("capacity.redisLatencyMs", t("Redis latency", "Redis latency"), "ms");

  const sloHeading = node("div", "", "col-12 mt-6");
  sloHeading.append(node("h4", t("Ngưỡng theo nhóm dịch vụ", "Per-service thresholds"), "fs-6 fw-bold mb-0"));
  settingsForm.append(sloHeading);
  for (const [name, label] of [
    ["auth", "Auth"],
    ["adminApi", "Admin API"],
    ["publicPages", t("Trang công khai", "Public pages")],
    ["webhooks", "Webhooks"],
    ["jobs", "Job queue"]
  ]) {
    addField("slo." + name + ".targetPct", label + " SLO", "%", "0.1");
    addField("slo." + name + ".p95Ms", label + " p95", "ms");
    addField("slo." + name + ".errorRatePct", label + " " + t("lỗi", "errors"), "%", "0.1");
  }
  const settingsResult = node("div", "", "col-12");
  if (canWrite) {
    const save = node("button", t("Lưu ngưỡng", "Save thresholds"), "btn btn-sm btn-primary");
    save.type = "submit";
    settingsResult.append(save);
  } else
    settingsResult.append(
      node("div", t("Bạn chỉ có quyền xem cấu hình.", "You have read-only access."), "text-muted fs-7")
    );
  settingsForm.append(settingsResult);
  settingsBody.append(settingsForm);
  settingsCard.append(settingsBody);

  panel.replaceChildren(header, alertHost, kpis, sloCard, capacityGrid, baseline, settingsCard);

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
    }
  };

  const groupLabels = {
    auth: "Auth",
    adminApi: "Admin API",
    publicPages: t("Trang công khai", "Public pages"),
    webhooks: "Webhooks",
    jobs: "Job queue"
  };
  function render(value) {
    if (!active() || !value?.capacity) return;
    alertHost.replaceChildren();
    if (value.status !== "healthy") {
      const warning = node(
        "div",
        t(
          "Có SLO hoặc ngưỡng công suất đang vượt giới hạn. Incident chỉ được tạo khi tình trạng lặp lại đủ số lần cấu hình.",
          "One or more SLO/capacity thresholds are exceeded. Incidents are created only after the configured consecutive breaches."
        ),
        "alert alert-warning mb-0"
      );
      alertHost.append(warning);
    }

    kpiRefs.requestRps.textContent = number(value.capacity.requestRatePerSecond, 2);
    kpiRefs.jobBacklog.textContent = number(value.capacity.jobs?.backlog, 0);
    kpiRefs.sockets.textContent = number(value.capacity.socketConnections, 0);
    kpiRefs.eventLoop.textContent = ms(value.capacity.eventLoop?.p95Ms);

    tbody.replaceChildren();
    for (const name of ["auth", "adminApi", "publicPages", "webhooks", "jobs"]) {
      const item = value.slo?.[name];
      if (!item) continue;
      const row = document.createElement("tr");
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
      const state = document.createElement("td");
      state.append(node("span", statusLabel(item.status), "badge badge-light-" + statusClass(item.status)));
      row.append(state);
      tbody.append(row);
    }

    capacityRefs.mongodb.value.textContent = ms(value.capacity.mongodb?.latencyMs);
    capacityRefs.mongodb.detail.textContent = t("Ngưỡng: ", "Threshold: ") + ms(value.settings.capacity.mongoLatencyMs);
    capacityRefs.redis.value.textContent =
      value.capacity.redis?.status === "disabled" ? t("Tắt", "Disabled") : ms(value.capacity.redis?.latencyMs);
    capacityRefs.redis.detail.textContent = t("Ngưỡng: ", "Threshold: ") + ms(value.settings.capacity.redisLatencyMs);
    capacityRefs.memory.value.textContent = number(value.capacity.process?.rssMb) + " MB";
    capacityRefs.memory.detail.textContent =
      t("Heap: ", "Heap: ") +
      number(value.capacity.process?.heapUsedMb) +
      " MB · " +
      t("RAM hệ thống: ", "System RAM: ") +
      pct(value.capacity.process?.memoryUsedPct);
    capacityRefs.queues.value.textContent =
      number(value.capacity.jobs?.backlog, 0) + " / " + number(value.capacity.webhooks?.backlog, 0);
    capacityRefs.queues.detail.textContent =
      t("Job / Webhook · job cũ nhất ", "Job / Webhook · oldest job ") +
      number(value.capacity.jobs?.oldestQueuedSeconds, 0) +
      "s";

    const base = value.baseline?.summary || {};
    baselineRefs.avgRps.textContent = number(base.averageRequestRps, 2);
    baselineRefs.peakRps.textContent = number(base.peakRequestRps, 2);
    baselineRefs.peakJobs.textContent = number(base.peakJobBacklog, 0);
    baselineRefs.peakSockets.textContent = number(base.peakSocketConnections, 0);
    baselineMeta.textContent =
      t("Số snapshot baseline: ", "Baseline snapshots: ") +
      number(value.baseline?.samples, 0) +
      " · " +
      t("cửa sổ hiện tại ", "current window ") +
      number(value.windowMinutes, 0) +
      t(" phút", " min");
    renderSettings(value.settings);
  }

  async function load() {
    if (!active() || busy) return;
    busy = true;
    refresh.disabled = true;
    try {
      render((await App.request("/api/admin/system/capacity?hours=24")).data);
    } catch (error) {
      if (active()) App.toast(error.message, true);
    } finally {
      busy = false;
      refresh.disabled = false;
    }
  }

  settingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || busy) return;
    const payload = {};
    for (const [key, input] of fields) setPath(payload, key, Number(input.value));
    busy = true;
    try {
      await App.request("/api/admin/system/capacity/settings", { method: "PUT", body: payload });
      settingsRendered = false;
      App.toast(t("Đã lưu ngưỡng SLO/công suất.", "SLO/capacity thresholds saved."));
      await load();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      busy = false;
    }
  });
  refresh.addEventListener("click", load);

  const onCapacity = value => render(value);
  const onConnect = () => watch();
  const onDisconnect = () => {
    connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
  };
  const onVisibility = () => {
    if (document.hidden) socket?.emit("system:capacity-watch", false);
    else watch();
  };
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.className = "bullet bullet-dot bg-warning h-10px w-10px";
    socket.emit("system:capacity-watch", true, result => {
      if (!active()) return;
      if (result?.error) {
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        return;
      }
      connection.className = "bullet bullet-dot bg-success h-10px w-10px";
      render(result);
    });
  }

  socket?.on("system:capacity", onCapacity);
  socket?.on("connect", onConnect);
  socket?.on("disconnect", onDisconnect);
  document.addEventListener("visibilitychange", onVisibility);
  load().then(watch);

  return () => {
    ended = true;
    socket?.emit("system:capacity-watch", false);
    socket?.off("system:capacity", onCapacity);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    document.removeEventListener("visibilitychange", onVisibility);
  };
};
