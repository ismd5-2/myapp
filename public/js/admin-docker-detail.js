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
