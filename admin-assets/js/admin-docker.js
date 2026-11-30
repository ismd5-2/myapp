"use strict";
/** D1 read-only Metronic Docker inventory; no commands that change container state. */
window.renderDockerInventory = (panel, options = {}) => {
  const socket = window.App?.socket;
  const t = key => App.t(`docker_inventory.${key}`);
  const el = (tag, value = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = String(value ?? "");
    if (cls) element.className = cls;
    return element;
  };
  let disposed = false;
  let inventory = null;
  let searchTimer = null;
  let infinite = null;
  const active = () => !disposed && panel.isConnected;
  let detailCleanup = null;
  const detailHost = el("div");
  const operationHost = el("div");
  let operationUI = null;
  const buildHost = el("div");
  let buildUI = null;

  const heading = el("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-4 mb-5");
  const title = el("div");
  title.append(el("h2", t("title"), "fs-2 fw-bold mb-1"), el("p", t("read_only"), "text-muted mb-0"));
  const actions = el("div", "", "d-flex align-items-center gap-3");
  const live = el("span", t("connecting"), "badge badge-light-warning");
  const refresh = el("button", t("refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.setAttribute("aria-label", t("refresh"));
  actions.append(live, refresh);
  heading.append(title, actions);

  const info = el("div", "", "card border mb-5");
  const infoBody = el("div", "", "card-body p-4 d-flex flex-wrap gap-5 align-items-center");
  const summary = el("div", t("loading"), "fw-semibold");
  const host = el("div", "", "text-muted text-break");
  const updated = el("div", "", "text-muted fs-7");
  infoBody.append(summary, host, updated);
  info.append(infoBody);

  const card = el("section", "", "card border");
  const body = el("div", "", "card-body p-4 p-lg-6");
  const filters = el("div", "", "row g-3 mb-5");
  const makeField = (name, control) => {
    const wrap = el("div", "", "col-12 col-md-4");
    const label = el("label", name, "form-label fw-semibold fs-7");
    label.append(control);
    wrap.append(label);
    filters.append(wrap);
    return control;
  };
  const search = el("input", "", "form-control form-control-sm mt-2");
  search.type = "search";
  search.placeholder = t("search");
  makeField(t("search"), search);
  const state = el("select", "", "form-select form-select-sm mt-2");
  const project = el("select", "", "form-select form-select-sm mt-2");
  makeField(t("state"), state);
  makeField(t("project"), project);

  const count = el("p", "", "text-muted fs-7");
  const scroll = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-4");
  table.dataset.infiniteTable = "off";
  table.dataset.ui3DockerInventory = "1";
  const head = el("thead");
  const headers = el("tr", "", "fw-bold text-muted");
  for (const key of ["name", "image", "state", "health", "uptime", "ports", "project", "group"]) {
    headers.append(el("th", t(key), "min-w-100px"));
  }
  head.append(headers);
  const rows = el("tbody");
  table.append(head, rows);
  scroll.append(table);
  const warning = el("p", "", "text-warning fs-7 mt-3 d-none");
  body.append(filters, count, scroll, warning);
  card.append(body);
  panel.replaceChildren(heading, info, card, operationHost, buildHost, detailHost);
  if (options.canOperate && typeof window.renderDockerOperations === "function") {
    operationUI = window.renderDockerOperations(operationHost, () => reload());
  }
  if (options.canDeploy && typeof window.renderDockerBuild === "function") {
    buildUI = window.renderDockerBuild(buildHost, () => reload());
  }
  function openDetail(id, logs) {
    detailCleanup?.();
    detailCleanup = window.renderDockerDetail(detailHost, id, { logs, canLogs: Boolean(options.canLogs) });
    detailHost.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function fillSelect(control, options) {
    const old = control.value;
    control.replaceChildren();
    for (const [value, label] of options) {
      const option = el("option", label);
      option.value = value;
      control.append(option);
    }
    if (options.some(([value]) => value === old)) control.value = old;
  }

  function appendPage(items, target) {
    if (!active()) return;
    for (const item of items) {
      const tr = el("tr");
      const stateBadge = el(
        "span",
        t(item.state === "running" ? "running" : item.state === "exited" ? "exited" : "other"),
        "badge"
      );
      stateBadge.classList.add(item.state === "running" ? "badge-light-success" : "badge-light-secondary");
      const healthBadge = el("span", item.health === "unknown" ? t("unknown") : item.health, "badge");
      healthBadge.classList.add(
        item.health === "healthy"
          ? "badge-light-success"
          : item.health === "unhealthy"
            ? "badge-light-danger"
            : "badge-light-secondary"
      );
      const uptime = item.uptimeSeconds == null ? "—" : Math.floor(item.uptimeSeconds / 3600) + " " + t("hours");
      const cells = [
        el("span", item.name, "fw-semibold text-break"),
        el("span", item.image, "text-break"),
        stateBadge,
        healthBadge,
        el("span", uptime),
        el("span", item.ports || "—", "text-break"),
        el("span", [item.project, item.service].filter(Boolean).join(" / ") || "—", "text-break"),
        el("span", t(item.group?.replace("-", "_") || "external"))
      ];
      if (typeof window.renderDockerDetail === "function") {
        const actions = [{ label: App.t("docker_observe.details"), action: () => openDetail(item.containerId, false) }];
        if (options.canLogs)
          actions.push({ label: App.t("docker_observe.logs"), action: () => openDetail(item.containerId, true) });
        if (operationUI) {
          const critical =
            item.project === "quangitpro" ||
            /(?:^|[-_])(mongo|redis|mysql|postgres|database|cache|app|proxy|nginx|traefik|gateway|storage|backup|agent)(?:[-_]|$)/i.test(
              item.service
            );
          if (critical && item.project && item.service && item.group !== "one-shot") {
            actions.push({
              label: App.t("docker_operate.approve"),
              action: () => operationUI.approval(item, "grant")
            });
            actions.push({
              label: App.t("docker_operate.revoke"),
              action: () => operationUI.approval(item, "revoke")
            });
          }
          const allowedActions =
            item.state === "running"
              ? ["stop", "restart"]
              : ["exited", "created"].includes(item.state)
                ? ["start"]
                : [];
          for (const action of allowedActions)
            actions.push({
              label: App.t(`docker_operate.${action}`),
              action: () => operationUI.run(item, action)
            });
        }
        if (
          buildUI &&
          item.project &&
          item.service &&
          item.group !== "one-shot" &&
          item.project !== "quangitpro" &&
          !/(?:^|[-_])(app|mongo|redis|mysql|postgres|database|cache|proxy|nginx|traefik|gateway|storage|backup|agent|init|permissions)(?:[-_]|$)/i.test(
            item.service
          )
        ) {
          actions.push({
            label: App.t("docker_build.approve_build"),
            action: () => buildUI.approval(item, "build", "grant")
          });
          actions.push({
            label: App.t("docker_build.approve_update"),
            action: () => buildUI.approval(item, "update", "grant")
          });
          actions.push({
            label: App.t("docker_build.revoke_build"),
            action: () => buildUI.approval(item, "build", "revoke")
          });
          actions.push({
            label: App.t("docker_build.revoke_update"),
            action: () => buildUI.approval(item, "update", "revoke")
          });
          actions.push({
            label: App.t("docker_build.build"),
            action: () => buildUI.run(item, "build")
          });
          if (item.state === "running")
            actions.push({
              label: App.t("docker_build.update"),
              action: () => buildUI.run(item, "update")
            });
        }
        const menu = App.actionMenu(actions, { label: App.t("login_security.actions") });
        cells[0].append(menu);
      }
      cells.forEach(content => {
        const td = el("td", "", "fs-7");
        td.append(content);
        tr.append(td);
      });
      target.append(tr);
    }
  }

  function filter() {
    if (!active() || !infinite) return Promise.resolve();
    return infinite.reload({
      search: search.value.trim(),
      state: state.value || "all",
      project: project.value || "all"
    });
  }

  function updateMetadata(data) {
    if (!active()) return;
    inventory = data?.status === "online" ? data : { status: "offline", total: 0, projects: [] };
    live.textContent = t(inventory.status);
    live.className = "badge badge-light-" + (inventory.status === "online" ? "success" : "danger");
    summary.textContent = inventory.status === "online" ? t("total") + ": " + inventory.total : t("offline_detail");
    host.textContent = inventory.status === "online" ? t("host") + ": " + (inventory.host || "—") : "";
    updated.textContent = inventory.collectedAt ? App.formatDateTime(inventory.collectedAt) : "";
    warning.classList.toggle("d-none", !inventory.hasMore);
    warning.textContent = inventory.hasMore ? t("limited") : "";
    fillSelect(state, [
      ["all", t("all")],
      ["running", t("running")],
      ["exited", t("exited")]
    ]);
    fillSelect(project, [["all", t("all")], ...(inventory.projects || []).map(value => [value, value])]);
  }

  function render(data) {
    updateMetadata(data);
    void filter().catch(() => {});
  }

  async function reload() {
    if (!active()) return;
    refresh.disabled = true;
    try {
      await filter();
    } finally {
      if (active()) refresh.disabled = false;
    }
  }

  infinite = App.ui.dataTable({
    tableId: "admin.docker-inventory",
    target: rows,
    mode: "cursor",
    isActive: active,
    fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams({
        limit: String(limit),
        q: query.search || "",
        state: query.state || "all",
        project: query.project || "all"
      });
      if (numbered) params.set("page", page);
      else if (cursor) params.set("cursor", cursor);
      const data = (await App.request("/api/admin/core/docker/inventory?" + params, { signal })).data;
      return numbered
        ? { ...data, hostTotal: data.total, total: data.filteredTotal, recordsTotal: data.catalogTotal }
        : data;
    },
    append: (items, { result, target }) => {
      const metadata = result.hostTotal === undefined ? result : { ...result, total: result.hostTotal };
      updateMetadata(metadata);
      appendPage(items, target);
      count.textContent =
        result.status === "online"
          ? t("showing") + " " + result.filteredTotal + " / " + metadata.total
          : t("offline_detail");
    },
    onError: error => App.toast(error.message, true)
  });
  void infinite.ready.catch(() => {});
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    socket.emit("system:docker-inventory-watch", "summary", response => {
      if (!active()) return;
      if (response?.error === "busy") return;
      if (!response || response.error) render(null);
      else if (inventory && (inventory.status !== response.status || inventory.collectedAt !== response.collectedAt))
        render(response);
      else updateMetadata(response);
    });
  }
  function disconnect() {
    if (active()) render(null);
  }
  function visibility() {
    if (document.hidden) socket?.emit("system:docker-inventory-watch", false);
    else {
      void reload();
      watch();
    }
  }
  refresh.addEventListener("click", reload);
  const searchChanged = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void filter().catch(() => {}), 250);
  };
  search.addEventListener("input", searchChanged);
  state.addEventListener("change", filter);
  project.addEventListener("change", filter);
  socket?.on("connect", watch);
  socket?.on("disconnect", disconnect);
  socket?.on("system:docker-inventory", render);
  document.addEventListener("visibilitychange", visibility);
  if (socket?.connected) watch();

  return () => {
    disposed = true;
    detailCleanup?.();
    detailCleanup = null;
    operationUI?.cleanup();
    operationUI = null;
    buildUI?.cleanup();
    buildUI = null;
    infinite?.destroy();
    clearTimeout(searchTimer);
    socket?.emit("system:docker-inventory-watch", false);
    socket?.off("connect", watch);
    socket?.off("disconnect", disconnect);
    socket?.off("system:docker-inventory", render);
    document.removeEventListener("visibilitychange", visibility);
    refresh.removeEventListener("click", reload);
    search.removeEventListener("input", searchChanged);
    state.removeEventListener("change", filter);
    project.removeEventListener("change", filter);
  };
};
