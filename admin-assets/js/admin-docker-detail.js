"use strict";
/** Docker D2: no DOM HTML injection; bounded log viewer on shared App.socket. */
window.renderDockerDetail = (panel, id, options = {}) => {
  const t = key => App.t(`docker_observe.${key}`);
  const socket = window.App?.socket;
  const canLogs = Boolean(options.canLogs);
  const el = (tag, value = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = String(value ?? "");
    if (cls) element.className = cls;
    return element;
  };
  let disposed = false;
  let generation = 0;
  let lines = [];
  let subscribed = false;
  const active = () => !disposed && panel.isConnected;
  const shell = el("section", "", "card border mt-6");
  const body = el("div", "", "card-body p-4 p-lg-6");
  shell.append(body);
  panel.replaceChildren(shell);
  const top = el("div", "", "d-flex justify-content-between align-items-center gap-2 flex-wrap mb-4");
  top.append(el("h3", t("title") + " · " + id.slice(0, 12), "fw-bold fs-4"));
  const refresh = el("button", t("refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  top.append(refresh);
  const metrics = el("div", "", "row g-3 mb-6");
  const keys = ["image_id", "restart_count", "cpu", "memory", "sampled_at"];
  const values = {};
  for (const key of keys) {
    const col = el("div", "", "col-12 col-md-6 col-xl-4");
    const card = el("div", "", "bg-light rounded p-4 h-100");
    card.append(el("div", t(key), "text-muted fs-7"));
    values[key] = el("div", "—", "fw-semibold text-break");
    card.append(values[key]);
    col.append(card);
    metrics.append(col);
  }
  const status = el("div", t("loading"), "text-muted fs-7 mb-3");
  const toolbar = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
  const tail = el("select", "", "form-select form-select-sm w-auto");
  for (const n of [50, 100, 200, 500]) {
    const option = el("option", t("tail") + " " + n);
    option.value = String(n);
    tail.append(option);
  }
  tail.value = "100";
  const search = el("input", "", "form-control form-control-sm w-auto flex-grow-1");
  search.type = "search";
  search.placeholder = t("search");
  const pause = el("button", t("pause"), "btn btn-sm btn-light-warning");
  pause.type = "button";
  let paused = false;
  const autoLabel = el("label", "", "form-check form-check-custom form-check-solid");
  const auto = el("input", "", "form-check-input");
  auto.type = "checkbox";
  auto.checked = true;
  autoLabel.append(auto, el("span", t("autoscroll"), "form-check-label"));
  const download = el("a", t("download"), "btn btn-sm btn-light-primary");
  const mode = el("button", App.t("log_format.view_raw"), "btn btn-sm btn-light-info");
  mode.type = "button";
  let rawMode = false;
  download.rel = "nofollow";
  const warning = el("div", "", "text-warning fs-7 mb-2");
  const logBox = el("div", "", "bg-light rounded p-4 fs-7 overflow-auto text-break");
  logBox.setAttribute("role", "log");
  logBox.setAttribute("aria-label", t("logs"));
  logBox.style.maxHeight = "360px";
  logBox.style.whiteSpace = "pre-wrap";
  logBox.style.overflowWrap = "anywhere";
  logBox.dataset.dockerLog = "1";
  toolbar.append(tail, search, pause, autoLabel, mode, download);
  if (!canLogs) {
    toolbar.classList.add("d-none");
    logBox.classList.add("d-none");
  }
  body.append(top, metrics, status, toolbar, warning, logBox);

  // History and live logs have separate lifetimes. Missing samples break the line.
  const history = el("section", "", "border rounded p-4 mb-5");
  const tools = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-3");
  const measure = el("select", "", "form-select form-select-sm w-auto mw-100");
  const fields = ["cpu", "memory", "net_in", "net_out", "disk_read", "disk_write"];
  measure.setAttribute("aria-label", t("metric"));
  for (const key of fields) {
    const option = el("option", t(key));
    option.value = key;
    measure.append(option);
  }
  const period = el("select", "", "form-select form-select-sm w-auto");
  period.setAttribute("aria-label", t("period"));
  for (const key of ["1h", "24h", "7d"]) {
    const option = el("option", t("period_" + key));
    option.value = key;
    period.append(option);
  }
  tools.append(el("h4", t("history"), "fs-5 me-auto mb-0"), measure, period);
  const summary = el("div", "", "text-muted fs-7 mb-3");
  summary.setAttribute("role", "status");
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chart.setAttribute("viewBox", "0 0 600 135");
  chart.setAttribute("role", "img");
  chart.setAttribute("width", "100%");
  chart.style.maxHeight = "220px";
  const labels = el("div", "", "d-flex justify-content-between gap-3 flex-wrap fs-8 text-muted");
  history.append(tools, summary, chart, labels);
  metrics.after(history);
  const eventSection = el("details", "", "border rounded p-4 mb-5");
  const eventHeader = el("summary", t("events"), "fw-semibold cursor-pointer");
  const eventNote = el("div", "", "text-muted fs-7 my-3");
  const eventList = el("ol", "", "overflow-auto fs-7");
  eventList.style.maxHeight = "260px";
  eventSection.append(eventHeader, eventNote, eventList);
  history.after(eventSection);
  // Diagnostics load only when requested. Use local time for input and epoch seconds on the wire.
  const diagnostics = el("details", "", "border rounded p-4 mb-5");
  const diagnosticTools = el("div", "", "d-flex align-items-end flex-wrap gap-3 my-3");
  const diagnosticAt = el("input", "", "form-control form-control-sm mw-100");
  diagnosticAt.type = "datetime-local";
  diagnosticAt.step = "1";
  diagnosticAt.style.minWidth = "0";
  const now = new Date();
  diagnosticAt.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  const dateLabel = el("label", t("diagnostic_time"), "mw-100");
  dateLabel.append(diagnosticAt);
  const instance = el("select", "", "form-select form-select-sm w-auto mw-100");
  instance.setAttribute("aria-label", t("diagnostic_proxy"));
  for (const key of ["system", "aapanel"]) {
    const option = el("option", t("diagnostic_" + key));
    option.value = key;
    instance.append(option);
  }
  const analyze = el("button", t("diagnostic_check"), "btn btn-sm btn-light-primary");
  analyze.type = "button";
  diagnosticTools.append(dateLabel, instance, analyze);
  const diagnosticSummary = el("div", "", "small text-muted text-break");
  diagnosticSummary.setAttribute("role", "status");
  const diagnosticRows = el("ol", "", "overflow-auto fs-7 my-3");
  diagnosticRows.style.maxHeight = "320px";
  const diagnosticCoverage = el("div", "", "text-muted fs-8 text-break");
  diagnostics.append(
    el("summary", t("diagnostic_title"), "fw-semibold cursor-pointer"),
    el("div", t("diagnostic_scope"), "text-muted fs-7 mt-3"),
    diagnosticTools,
    diagnosticSummary,
    diagnosticRows,
    diagnosticCoverage
  );
  eventSection.after(diagnostics);
  let diagnosticRequest = null;
  function resetDiagnosis() {
    diagnosticRequest?.abort();
    analyze.disabled = false;
    diagnosticRows.replaceChildren();
    diagnosticSummary.textContent = diagnosticCoverage.textContent = "";
  }
  async function diagnose() {
    resetDiagnosis();
    const at = Math.floor(new Date(diagnosticAt.value).getTime() / 1000);
    if (!Number.isSafeInteger(at) || at > Date.now() / 1000 || at < Date.now() / 1000 - 604500) {
      diagnosticSummary.textContent = t("diagnostic_invalid");
      return;
    }
    const controller = new AbortController();
    diagnosticRequest = controller;
    analyze.disabled = true;
    diagnosticSummary.textContent = t("loading");
    try {
      const url = "/api/admin/core/docker/containers/" + id + "/diagnostics?at=" + at + "&instance=" + instance.value;
      const data = (await App.request(url, { signal: controller.signal })).data;
      if (!active() || controller.signal.aborted) return;
      if (
        data?.host !== "primary" ||
        data?.containerId !== id ||
        data?.range?.at !== at ||
        data?.instance !== instance.value ||
        !Array.isArray(data.items)
      )
        throw new Error();
      const stamp = value => App.formatDateTime(new Date(value * 1000).toISOString());
      const notes = [stamp(data.range.since) + " – " + stamp(data.range.until)];
      if (data.range.pending) notes.push(t("diagnostic_pending"));
      if (!data.items.length) notes.push(t("diagnostic_empty"));
      if (data.truncated) notes.push(t("diagnostic_limit"));
      diagnosticSummary.textContent = notes.join(" · ");
      diagnosticCoverage.textContent = Object.entries(data.coverage)
        .map(([key, state]) => [t("source_" + key), t("coverage_" + state)].join(" — "))
        .join(" · ");
      for (const row of data.items) {
        const labels = [stamp(row.at), t("source_" + row.source), t("event_" + row.kind)];
        if (row.exitCode != null) labels.push(t("event_exit") + " " + row.exitCode);
        if (row.count > 1) labels.push("×" + row.count, stamp(row.lastAt));
        diagnosticRows.append(el("li", labels.join(" · "), "text-break my-1"));
      }
    } catch {
      if (active() && !controller.signal.aborted) diagnosticSummary.textContent = t("diagnostic_error");
    } finally {
      if (active() && !controller.signal.aborted) analyze.disabled = false;
    }
  }
  analyze.addEventListener("click", diagnose);
  diagnosticAt.addEventListener("input", resetDiagnosis);
  instance.addEventListener("change", resetDiagnosis);
  function drawEvents() {
    eventList.replaceChildren();
    eventNote.textContent = t("loading");
    if (!dataset) return;
    const notes = [];
    if (dataset.eventsStale) notes.push(t("events_stale"));
    if (dataset.eventGap) notes.push(t("events_gap"));
    if (dataset.eventsLimited) notes.push(t("events_limited"));
    if (!notes.length) notes.push(t(dataset.events.length ? "events_local" : "events_empty"));
    eventNote.textContent = notes.join(" · ");
    for (const row of dataset.events) {
      const action = t("event_" + row.action.replace("health_status: ", ""));
      const title = [App.formatDateTime(new Date(row.at).toISOString()), row.project, row.service, action];
      if (row.exitCode != null) title.push(t("event_exit") + " " + row.exitCode);
      eventList.append(el("li", title.filter(Boolean).join(" · "), "my-1 text-break"));
    }
  }
  let historyRequest = null,
    dataset = null;
  function drawHistory() {
    chart.replaceChildren();
    labels.replaceChildren();
    chart.style.display = "none";
    const index = fields.indexOf(measure.value);
    if (!dataset || index < 0) return;
    const intervals = { "1h": 3600, "24h": 86400, "7d": 604800 };
    const span = intervals[dataset.period];
    const origin = Math.floor((dataset.now - span) / dataset.step) * dataset.step;
    const points = dataset.samples.filter(point => point.avg[index] != null && point.peak[index] != null);
    const warnings = [dataset.stale ? t("stale") : "", dataset.limited ? t("limited") : ""].filter(Boolean);
    if (!points.length) {
      summary.textContent = [t("insufficient"), ...warnings].join(" · ");
      return;
    }
    const fmt = value =>
      index === 0
        ? value.toFixed(1) + "%"
        : index === 1
          ? formatBytes(value)
          : (value / 1024).toLocaleString(undefined, { maximumFractionDigits: 2 }) + " KiB/s";
    const peak = Math.max(...points.map(row => row.peak[index]));
    const last = points.at(-1);
    if (dataset.now - last.at > dataset.step + 90 || points.some((p, i) => i && p.at - points[i - 1].at > dataset.step))
      warnings.push(t("gap"));
    const caption = [
      t(measure.value),
      t("last_avg") + " " + fmt(last.avg[index]),
      t("peak") + " " + fmt(peak),
      ...warnings
    ].join(" · ");
    summary.textContent = caption;
    chart.setAttribute("aria-label", caption);
    chart.style.display = "block";
    const svg = (tag, attrs) => {
      const node = document.createElementNS(chart.namespaceURI, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      chart.append(node);
      return node;
    };
    for (const y of [6, 66, 126]) svg("line", { x1: 4, x2: 596, y1: y, y2: y, stroke: "currentColor", opacity: 0.15 });
    for (const [field, color] of [
      ["peak", "var(--bs-warning, #d68d00)"],
      ["avg", "var(--bs-primary, #0678d8)"]
    ]) {
      let path = "",
        previous = null;
      for (const point of points) {
        const x = 4 + (592 * (point.at - origin)) / span;
        const y = 126 - (120 * point[field][index]) / (peak || 1);
        const start = !previous || point.at - previous > dataset.step;
        path += (start ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2) + " ";
        if (start || point === last) svg("circle", { cx: x, cy: y, r: 3, fill: color });
        previous = point.at;
      }
      svg("path", { d: path, stroke: color, "stroke-width": 2.5, fill: "none", "stroke-linejoin": "round" });
    }
    const at = stamp => App.formatDateTime(new Date(stamp * 1000).toISOString());
    labels.append(
      el("span", at(origin)),
      el("span", t("average"), "text-primary"),
      el("span", t("peak"), "text-warning"),
      el("span", at(origin + span))
    );
  }
  async function loadHistory() {
    historyRequest?.abort();
    const controller = new AbortController();
    historyRequest = controller;
    dataset = null;
    drawEvents();
    drawHistory();
    summary.textContent = t("loading");
    try {
      const res = await App.request("/api/admin/core/docker/containers/" + id + "/metrics?period=" + period.value, {
        signal: controller.signal
      });
      if (!active() || controller.signal.aborted) return;
      if (
        res.data?.containerId !== id ||
        res.data?.period !== period.value ||
        !Array.isArray(res.data?.samples) ||
        !Array.isArray(res.data?.events)
      )
        throw new Error();
      dataset = res.data;
      drawEvents();
      drawHistory();
    } catch {
      if (active() && !controller.signal.aborted) {
        eventNote.textContent = summary.textContent = t("no_history");
      }
    }
  }
  measure.addEventListener("change", drawHistory);
  period.addEventListener("change", loadHistory);
  void loadHistory();

  function downloadLink() {
    download.href = "/api/admin/core/docker/containers/" + id + "/download?tail=" + tail.value;
  }
  function formatBytes(value) {
    if (!Number.isFinite(value)) return t("unknown");
    return (value / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " MiB";
  }
  async function loadDetail() {
    const epoch = generation;
    try {
      const data = (await App.request("/api/admin/core/docker/containers/" + id + "/detail")).data;
      if (!active() || generation !== epoch || data?.containerId !== id) return;
      values.image_id.textContent = data.imageId || t("unknown");
      values.restart_count.textContent = Number.isInteger(data.restartCount) ? String(data.restartCount) : t("unknown");
      values.cpu.textContent = Number.isFinite(data.cpuPercent) ? data.cpuPercent + "%" : t("unknown");
      values.memory.textContent = formatBytes(data.memoryBytes) + " / " + formatBytes(data.memoryLimitBytes);
      values.sampled_at.textContent = data.collectedAt ? App.formatDateTime(data.collectedAt) : t("unknown");
    } catch {
      if (active() && generation === epoch) {
        for (const key of keys) values[key].textContent = t("unknown");
        status.textContent = t("unavailable");
      }
    }
  }
  function renderLogs() {
    const term = search.value.toLocaleLowerCase();
    const visible = term
      ? lines.filter(line =>
          (line.raw + " " + line.message + " " + window.QuangLogFormatter.summary(line))
            .toLocaleLowerCase()
            .includes(term)
        )
      : lines;
    const fragment = document.createDocumentFragment();
    for (const line of visible)
      fragment.append(window.QuangLogFormatter.row(line, key => App.t(`log_format.${key}`), { raw: rawMode }));
    if (!visible.length) fragment.append(el("span", t("empty"), "text-muted"));
    logBox.replaceChildren(fragment);
    if (auto.checked) logBox.scrollTop = logBox.scrollHeight;
  }
  function receive(snapshot) {
    if (!active() || snapshot?.containerId !== id) return;
    if (snapshot.status !== "online") {
      status.textContent = t(snapshot.status === "unsupported" ? "unsupported" : "unavailable");
      unsubscribe();
      return;
    }
    status.textContent = t("live") + (paused ? " · " + t("paused") : "");
    if (snapshot.truncated) warning.textContent = t("truncated");
    if (Array.isArray(snapshot.lines)) {
      for (const line of snapshot.lines) {
        const raw = String(line.text || "").slice(0, 2048);
        const parsed = window.QuangLogFormatter.parse(raw, line.timestamp);
        parsed.raw = (line.timestamp ? line.timestamp + " " : "") + raw;
        lines.push(parsed);
      }
      if (lines.length > 500) {
        lines = lines.slice(-500);
        warning.textContent = t("truncated");
      }
      renderLogs();
    }
  }
  function unsubscribe() {
    // Cancel even if an asynchronous subscribe ACK has not arrived yet.
    subscribed = false;
    socket?.emit("system:docker-log-watch", null);
  }
  function watch() {
    if (!active() || !canLogs || paused || document.hidden || !socket?.connected) return;
    unsubscribe();
    lines = [];
    warning.textContent = "";
    socket.emit("system:docker-log-watch", { containerId: id, tail: Number(tail.value) }, response => {
      if (!active() || paused) return;
      if (response?.error) {
        status.textContent = t("unavailable");
        return;
      }
      subscribed = true;
      receive(response);
    });
  }
  function connected() {
    if (!paused) watch();
  }
  function disconnected() {
    subscribed = false;
    if (active()) status.textContent = t("unavailable");
  }
  function visibility() {
    if (document.hidden) unsubscribe();
    else if (!paused) watch();
  }
  function pauseToggle() {
    paused = !paused;
    pause.textContent = paused ? t("resume") : t("pause");
    if (paused) {
      unsubscribe();
      status.textContent = t("paused");
    } else watch(); // One bounded resync; never accumulate background buffers.
  }
  function changeTail() {
    downloadLink();
    if (!paused) watch();
  }
  function refreshAll() {
    void loadHistory();
    void loadDetail();
    if (!paused) watch();
  }
  function changeMode() {
    rawMode = !rawMode;
    mode.textContent = App.t(`log_format.${rawMode ? "view_formatted" : "view_raw"}`);
    renderLogs();
  }
  mode.addEventListener("click", changeMode);
  pause.addEventListener("click", pauseToggle);
  refresh.addEventListener("click", refreshAll);
  tail.addEventListener("change", changeTail);
  search.addEventListener("input", renderLogs);
  auto.addEventListener("change", renderLogs);
  socket?.on("connect", connected);
  socket?.on("disconnect", disconnected);
  socket?.on("system:docker-log", receive);
  document.addEventListener("visibilitychange", visibility);
  downloadLink();
  void loadDetail();
  if (canLogs && options.logs !== false) {
    if (socket?.connected) watch();
    else status.textContent = t("unavailable");
  } else {
    paused = true;
    pause.textContent = t("resume");
    status.textContent = t("paused");
  }

  return () => {
    disposed = true;
    diagnosticRequest?.abort();
    analyze.removeEventListener("click", diagnose);
    diagnosticAt.removeEventListener("input", resetDiagnosis);
    instance.removeEventListener("change", resetDiagnosis);
    historyRequest?.abort();
    measure.removeEventListener("change", drawHistory);
    period.removeEventListener("change", loadHistory);
    generation++;
    unsubscribe();
    socket?.off("connect", connected);
    socket?.off("disconnect", disconnected);
    socket?.off("system:docker-log", receive);
    document.removeEventListener("visibilitychange", visibility);
    mode.removeEventListener("click", changeMode);
    pause.removeEventListener("click", pauseToggle);
    refresh.removeEventListener("click", refreshAll);
    tail.removeEventListener("change", changeTail);
    search.removeEventListener("input", renderLogs);
    auto.removeEventListener("change", renderLogs);
    lines = [];
  };
};
