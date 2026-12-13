"use strict";
window.renderAdminWorkers = (host, node) => {
  const { App } = window;
  const t = (key, vars) => App.t(`worker_overview.${key}`, vars);
  const statusStyles = {
    busy: "primary",
    idle: "success",
    draining: "warning",
    offline: "secondary",
    unavailable: "danger"
  };
  const heading = node("div", "", "d-flex align-items-center justify-content-between flex-wrap gap-3 mb-4");
  const status = node("p", App.t("common.loading"), "mb-3 text-muted");
  status.setAttribute("role", "status");
  const refresh = node("button", App.t("admin_ops.resync"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  heading.append(node("h2", t("title"), "h4 mb-0"), refresh);
  const counts = node("dl", "", "row g-3 mb-4");
  const counters = new Map();
  for (const key of ["total", ...Object.keys(statusStyles)]) {
    const group = node("div", "", "col-6 col-md-4 col-xl-2");
    const card = node("div", "", "card card-bordered h-100 p-3");
    const value = node("dd", "—", "mb-0 fs-4 fw-bold");
    card.append(node("dt", t(key), "mb-1 text-muted"), value);
    group.append(card);
    counts.append(group);
    counters.set(key, value);
  }
  const hint = node("p", "", "text-muted fs-8");
  const list = node("div", "", "d-flex flex-column gap-2");
  host.replaceChildren(heading, status, counts, hint, list);
  const socket = App.socket;
  const rows = new Map();
  let request;
  let generation;
  let expiry;
  let stale = false;
  let hasSnapshot = false;
  let disposed = false;

  function jobLabel(worker, job) {
    const family = job.name.split(".")[0];
    const key =
      (worker.kind === "fleet" ? "fleet_actions." : "jobs.") +
      (family === "addon" || family === "cloudflare" ? family : job.name.replace(/[.-]/g, "_"));
    const translated = t(key);
    return typeof translated === "string" && translated !== "worker_overview." + key
      ? translated
      : t("system_job", { name: job.name });
  }

  function paint(row, worker) {
    const { title, state, current, detail, seen } = row;
    title.textContent = [
      t("role_" + worker.role),
      worker.host,
      worker.pid,
      worker.differentRelease && t("other_release")
    ]
      .filter(Boolean)
      .join(" · ");
    state.textContent = t(worker.state);
    state.className = "badge badge-light-" + statusStyles[worker.state];
    seen.textContent = App.formatDateTime(worker.lastSeenAt);
    const signature = JSON.stringify([worker.state, worker.concurrency, worker.activity]);
    if (row.signature === signature) return;
    row.signature = signature;
    current.textContent = worker.activity.length
      ? worker.activity.map(job => jobLabel(worker, job)).join(" · ")
      : worker.state === "idle"
        ? t("no_job")
        : "";
    row.load.textContent =
      worker.state === "offline" || worker.state === "unavailable"
        ? "—"
        : t("slots", { active: worker.activity.length, capacity: worker.concurrency });
    detail.replaceChildren();
    for (const job of worker.activity) {
      const line = node("li", "", "border-top py-2 text-break");
      const label = jobLabel(worker, job);
      if (worker.kind === "core") {
        const link = node("a", label, "fw-semibold");
        link.href = "/admin?tab=tasks&taskTab=queue&job=" + encodeURIComponent(job.id);
        line.append(link);
      } else line.append(node("span", label, "fw-semibold"));
      line.append(
        node(
          "div",
          [job.name, job.id, t("attempt", { count: job.attempt }), job.startedAt && App.formatDateTime(job.startedAt)]
            .filter(Boolean)
            .join(" · "),
          "text-muted fs-8"
        )
      );
      detail.append(line);
    }
  }

  function makeRow(worker) {
    const element = node("details", "", "card card-bordered p-3");
    element.dataset.workerId = worker.id;
    const summary = node("summary", "", "cursor-pointer text-break");
    const title = node("strong");
    const state = node("span");
    const current = node("span", "", "d-block text-muted mt-1");
    summary.append(title, " ", state, current);
    const facts = node("dl", "", "row mt-3 mb-2 text-break");
    const seen = node("dd", "", "col-7");
    const load = node("dd", "", "col-7");
    for (const [key, value] of [
      ["id", worker.id],
      ["node", worker.nodeId],
      ["version", worker.version],
      ["commit", worker.releaseSha],
      ["last_seen", seen],
      ["capacity", load]
    ])
      facts.append(node("dt", t(key), "col-5"), value?.nodeType ? value : node("dd", value || "—", "col-7"));
    const detail = node("ul", "", "list-unstyled mb-0");
    element.append(summary, facts, detail);
    return { element, title, state, current, detail, seen, load };
  }

  function render(snapshot, live = false) {
    const { state, data, intervalMs = 5000, ageMs = 0 } = snapshot || {};
    hasSnapshot = Boolean(data);
    clearTimeout(expiry);
    const remaining = 3 * intervalMs - ageMs;
    stale = state === "stale" || remaining <= 0;
    // A connected transport alone does not confirm the subscription is still delivering samples.
    if (data && !stale) {
      expiry = setTimeout(() => {
        stale = true;
        status.textContent = t("stale");
      }, remaining);
    }
    if (!data) status.textContent = t("unavailable");
    else if (stale) status.textContent = t("stale");
    else if (!live) status.textContent = t("snapshot");
    else status.textContent = data.total ? "" : t("empty");
    for (const [key, value] of counters)
      value.textContent = String((key === "total" ? data?.total : data?.counts[key]) ?? "—");
    hint.textContent =
      data?.items.length < data?.total ? t("truncated", { count: data.items.length, total: data.total }) : "";
    const active = new Set(data?.items.map(item => item.id));
    for (const [id, row] of rows) {
      if (active.has(id)) continue;
      row.element.remove();
      rows.delete(id);
    }
    for (const worker of data?.items || []) {
      if (!rows.has(worker.id)) {
        const row = makeRow(worker);
        rows.set(worker.id, row);
        list.append(row.element);
      }
      paint(rows.get(worker.id), worker);
    }
  }

  const update = event => {
    if (disposed || !generation || event?.generation !== generation || !socket?.connected || document.hidden) return;
    if (event.workers) render(event.workers, true);
  };
  const unsubscribe = () => {
    if (generation && socket?.connected) socket.emit("admin-operations:watch", { enabled: false, generation });
    generation = null;
  };
  const denied = () => {
    request?.abort();
    refresh.disabled = false;
    unsubscribe();
    render(null);
  };
  const permissionsChanged = () => {
    denied();
    void sync();
  };
  async function sync() {
    if (disposed || document.hidden) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    generation = crypto.randomUUID();
    const requestedGeneration = generation;
    refresh.disabled = true;
    try {
      const { data } = await App.request("/api/admin/core/operations/workers", { signal: controller.signal });
      if (controller.signal.aborted) return;
      render(data);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401 || error.status === 403) denied();
      else status.textContent = stale ? t("stale") : t("unavailable");
      App.toast(error.message, true);
    } finally {
      if (!controller.signal.aborted) refresh.disabled = false;
    }
    // A transient HTTP failure during reconnect must not disable the socket until a manual refresh.
    if (!socket?.connected || generation !== requestedGeneration) return;
    socket.emit("admin-operations:watch", { enabled: true, workersOnly: true, generation }, event => {
      if (generation !== requestedGeneration || disposed) return;
      if (event?.error === "forbidden") denied();
      else update(event);
    });
  }
  const offline = () => {
    generation = null;
    if (!stale && hasSnapshot) status.textContent = t("snapshot");
  };
  const visibility = () => {
    if (document.hidden) {
      request?.abort();
      unsubscribe();
    } else void sync();
  };
  refresh.addEventListener("click", sync);
  document.addEventListener("visibilitychange", visibility);
  socket?.on("admin-operations:update", update);
  socket?.on("connect", sync);
  socket?.on("disconnect", offline);
  socket?.on("permissions:changed", permissionsChanged);
  socket?.on("auth:session-replaced", denied);
  socket?.on("admin:device-required", denied);
  void sync();
  return () => {
    disposed = true;
    clearTimeout(expiry);
    request?.abort();
    unsubscribe();
    document.removeEventListener("visibilitychange", visibility);
    socket?.off("admin-operations:update", update);
    socket?.off("connect", sync);
    socket?.off("disconnect", offline);
    socket?.off("permissions:changed", permissionsChanged);
    socket?.off("auth:session-replaced", denied);
    socket?.off("admin:device-required", denied);
  };
};
