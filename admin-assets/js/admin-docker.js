"use strict";
/** Inventory owns the live view. Operations and builds have independent grants. */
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
  let selection = null;
  let watchEpoch = 0;
  let disconnected = false;
  let latest = 0;
  let expected = 0;
  let updating = null;
  let queued = false;
  const confirming = new Set();
  const detailHost = el("div");
  const operationHost = el("div");
  let operationUI = null;
  const buildHost = el("div");
  let buildUI = null;

  const heading = el("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-4 mb-5");
  const title = el("div");
  title.append(el("h2", t("title"), "fs-2 fw-bold mb-1"));
  const actions = el("div", "", "d-flex align-items-center gap-3");
  const live = el("span", t("connecting"), "badge badge-light-warning");
  live.setAttribute("role", "status");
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
  const metrics = el("div", "", "row g-3 px-4 pb-4");
  const indicators = new Map();
  for (const key of ["all", "running", "exited", "attention"]) {
    const column = el("div", "", "col-6 col-lg-3");
    const button = el("button", "", "btn btn-light w-100 h-100 text-start px-4 py-3");
    button.type = "button";
    button.dataset.dockerFilter = key;
    button.disabled = true;
    const number = el("span", "—", "d-block fs-2 fw-bold");
    button.append(number, el("span", t(key === "all" ? "total" : key), "fs-7 text-break"));
    button.onclick = () => {
      clearTimeout(searchTimer);
      search.value = "";
      project.value = "all";
      state.value = key;
      void filter();
      card.scrollIntoView({ block: "nearest" });
    };
    indicators.set(key, { button, number });
    column.append(button);
    metrics.append(column);
  }
  const nav = el("nav", "", "nav nav-pills flex-wrap gap-2 mb-4");
  nav.setAttribute("aria-label", t("title"));
  const section = (name, target) => {
    const button = el("button", t(name), "nav-link btn btn-sm");
    button.type = "button";
    button.onclick = () => {
      for (const entry of nav.children) entry.classList.toggle("active", entry === button);
      target.scrollIntoView({ block: "start" });
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    };
    nav.append(button);
    return button;
  };
  info.append(infoBody, metrics);
  title.append(nav);
  section("overview", info).classList.add("active");

  const card = el("section", "", "card border");
  const body = el("div", "", "card-body p-4 p-lg-6");
  const filters = el("div", "", "row g-3 mb-5");
  const makeField = (name, control) => {
    const wrap = el("div", "", "col-12 col-md-4");
    const label = el("label", name, "form-label fw-semibold fs-7 w-100");
    label.append(control);
    wrap.append(label);
    filters.append(wrap);
    return control;
  };
  const search = el("input", "", "form-control form-control-sm mt-2");
  search.type = "search";
  search.maxLength = 100;
  search.placeholder = t("search");
  makeField(t("search"), search);
  const state = el("select", "", "form-select form-select-sm mt-2");
  const project = el("select", "", "form-select form-select-sm mt-2");
  makeField(t("state"), state);
  makeField(t("project"), project);

  fillSelect(
    state,
    ["all", "running", "exited", "attention"].map(key => [key, t(key)])
  );
  fillSelect(project, [["all", t("all")]]);
  const count = el("p", "", "text-muted fs-7");
  const scroll = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-4");
  table.dataset.infiniteTable = "off";
  table.dataset.ui3DockerInventory = "1";
  const head = el("thead");
  const headers = el("tr", "", "fw-bold text-muted");
  const columns = ["name", "image", "state", "health", "uptime", "ports", "project", "group"];
  if (typeof window.renderDockerDetail === "function") columns.push("actions");
  const columnClass = key => {
    if (key === "actions") return "text-end text-nowrap ps-2";
    if (key === "name" || key === "state") return "text-break";
    return "d-none d-md-table-cell min-w-100px";
  };
  for (const key of columns) {
    const th = el("th", key === "actions" ? App.t("docker_operate.actions") : t(key), columnClass(key));
    th.scope = "col";
    headers.append(th);
  }
  head.append(headers);
  const rows = el("tbody");
  table.append(head, rows);
  scroll.append(table);
  const warning = el("p", "", "text-warning fs-7 mt-3 d-none");
  body.append(filters, count, scroll, warning);
  card.append(body);
  const settings = el("section", "", "card border mt-6");
  const permissions = el("div", "", "card-body p-4");
  permissions.append(el("h3", t("configuration"), "fs-4 fw-bold"), el("p", t("scope"), "text-muted mb-3"));
  for (const [key, enabled] of [
    ["read", true],
    ["logs", options.canLogs],
    ["operate", options.canOperate],
    ["deploy", options.canDeploy]
  ]) {
    if (enabled) permissions.append(el("span", t(key), "badge badge-light-primary me-2 mb-2"));
  }
  settings.append(permissions);
  section("containers", card);
  const monitor = section("monitoring", detailHost);
  monitor.hidden = true;
  if (options.canOperate || options.canDeploy) section("history", options.canOperate ? operationHost : buildHost);
  section("configuration", settings);
  const reports = el("div", "", "mb-5");
  const controllers = new Set();
  function report(key, render) {
    const box = el("details", "", "card border mb-3");
    const title = el("summary", t(key), "p-4 fw-semibold cursor-pointer");
    const area = el("div", "", "px-4 pb-4 text-break");
    const button = el("button", t("refresh"), "btn btn-sm btn-light-primary mb-3");
    button.type = "button";
    const output = el("div");
    output.setAttribute("role", "status");
    area.append(button, output);
    box.append(title, area);
    reports.append(box);
    let current;
    function cancel() {
      if (current) {
        current.abort();
        controllers.delete(current);
        current = null;
      }
    }
    async function load() {
      cancel();
      output.replaceChildren(el("span", t("loading")));
      const request = new AbortController();
      current = request;
      controllers.add(request);
      button.disabled = true;
      try {
        const response = await App.request("/api/admin/core/docker/" + key, { signal: request.signal });
        if (!active() || request.signal.aborted || !box.open) return;
        const fragment = document.createDocumentFragment();
        render(fragment, response.data);
        output.replaceChildren(fragment);
      } catch {
        if (active() && !request.signal.aborted) output.textContent = t("report_error");
      } finally {
        controllers.delete(request);
        if (current === request) {
          current = null;
          button.disabled = false;
        }
      }
    }
    box.ontoggle = () => {
      if (box.open && active()) void load();
      else {
        cancel();
        output.replaceChildren();
      }
    };
    button.onclick = () => void load();
  }
  const line = (parent, label, detail) => {
    const row = el("div", "", "py-2 border-bottom");
    row.append(el("strong", label, "d-block"), el("span", detail, "text-muted"));
    parent.append(row);
  };
  function group(parent, title, items, print) {
    const box = el("details", "", "py-2");
    box.append(el("summary", title + " (" + items.length + ")", "fw-bold cursor-pointer"));
    if (items.length > 8) {
      const q = el("input", "", "form-control form-control-sm my-2");
      q.type = "search";
      q.placeholder = t("search");
      q.setAttribute("aria-label", title);
      q.oninput = () => {
        for (const row of box.querySelectorAll("div"))
          row.hidden = !row.textContent.toLocaleLowerCase().includes(q.value.trim().toLocaleLowerCase());
      };
      box.append(q);
    }
    for (const item of items) print(box, item);
    parent.append(box);
  }
  if (options.canFleet)
    report("fleet", (out, d) => {
      line(
        out,
        t("fleet_worker") + " · " + t(d.worker ? "worker_ok" : "worker_missing"),
        d.lastWorkerAt ? App.formatDateTime(d.lastWorkerAt) : "—"
      );
      out.append(el("p", t("fleet_hint"), "mt-3"));
      if (!d.nodes.length) out.append(el("p", t("no_peers")));
      if (d.limited) out.append(el("p", t("partial_report"), "text-warning"));
      for (const n of d.nodes) {
        const host = el("div", "", "border rounded p-3 mb-2");
        line(
          host,
          n.label + " · " + n.role + " · " + n.environment,
          [
            n.state,
            n.maintenance ? t("peer_maintenance") : "",
            t(n.ready == null ? "route_unknown" : n.ready ? "route_ok" : "route_down")
          ]
            .filter(Boolean)
            .join(" · ")
        );
        host.append(
          el(
            "p",
            n.collectedAt
              ? App.formatDateTime(n.collectedAt) + (n.stale ? " · " + t("old_sample") : "")
              : t("no_snapshot"),
            n.stale ? "text-warning my-2" : "my-2"
          )
        );
        if (n.limited) host.append(el("p", t("partial_report"), "text-warning"));
        if (n.collectedAt)
          group(host, t("peer_containers"), n.items, (box, item) => line(box, item.name, item.state + " · " + item.id));
        out.append(host);
      }
    });
  if (options.canResources)
    report("resources", (out, d) => {
      line(
        out,
        d.host + " · " + App.formatDateTime(d.at),
        t("disk_free") + " " + (d.available == null ? "—" : (d.available / 1073741824).toFixed(2) + " GiB")
      );
      if (d.window)
        line(
          out,
          t(d.window.active ? "maintenance_now" : "maintenance_next"),
          App.formatDateTime(new Date(d.window.start).toISOString()) +
            " → " +
            App.formatDateTime(new Date(d.window.end).toISOString())
        );
      out.append(el("p", t("resource_hint"), "mt-3"));
      if (d.limited) out.append(el("p", t("partial_report"), "text-warning"));
      for (const kind of ["images", "volumes", "networks"])
        group(out, t(kind), d[kind], (box, item) =>
          line(box, item.label, item.description + " · " + (item.usedBy.join(", ") || t("not_linked")))
        );
      group(out, t("compose_services"), d.compose, (box, item) =>
        line(
          box,
          item.project + " / " + item.service,
          [
            item.name,
            item.state,
            item.image,
            t("restart_policy") +
              " " +
              item.policy +
              (item.policy === "on-failure" && item.retries > 0 ? ":" + item.retries : ""),
            t("restart_count") + " " + item.restarts
          ].join(" · ")
        )
      );
    });
  panel.replaceChildren(heading, info, reports, card, detailHost, operationHost, buildHost, settings);
  function currentTarget(item, preview) {
    const valid =
      !disconnected &&
      inventory?.status === "online" &&
      inventory.host === item.host &&
      !item.invalid &&
      (!preview ||
        (preview.host === item.host &&
          (!preview.containerId || preview.containerId === item.containerId) &&
          (!preview.beforeContainer || preview.beforeContainer === item.containerId)));
    if (!valid && active()) App.toast(t("target_changed"), true);
    return valid;
  }
  async function guard(item, action) {
    if (!currentTarget(item)) return;
    // Invalidating a pending confirmation must not poison the retained row after reconnect.
    const target = { ...item };
    confirming.add(target);
    try {
      await action(target);
    } finally {
      confirming.delete(target);
    }
  }
  function clearDetail() {
    detailCleanup?.();
    detailCleanup = null;
    selection = null;
    monitor.hidden = true;
    detailHost.replaceChildren();
  }
  if (options.canOperate && typeof window.renderDockerOperations === "function") {
    operationUI = window.renderDockerOperations(operationHost, () => reload(), currentTarget);
  }
  if (options.canDeploy && typeof window.renderDockerBuild === "function") {
    buildUI = window.renderDockerBuild(buildHost, () => reload(), currentTarget);
  }
  function openDetail(item, logs) {
    if (!currentTarget(item)) return;
    clearDetail();
    selection = item;
    monitor.hidden = false;
    const id = item.containerId;
    detailCleanup = window.renderDockerDetail(detailHost, id, { logs, canLogs: Boolean(options.canLogs) });
    detailHost.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function fillSelect(control, options) {
    const old = control.value;
    if (
      options.length === control.options.length &&
      options.every(([value], index) => control.options[index].value === value)
    )
      return;
    control.replaceChildren();
    for (const [value, label] of options) {
      const option = el("option", label);
      option.value = value;
      control.append(option);
    }
    if (options.some(([value]) => value === old)) control.value = old;
  }

  function appendPage(items, target, host) {
    if (!active()) return;
    for (const raw of items) {
      const item = { ...raw, host };
      const tr = el("tr");
      tr.dataset.dockerContainer = item.containerId;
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
        const actions = [{ label: App.t("docker_observe.details"), action: () => openDetail(item, false) }];
        if (options.canLogs)
          actions.push({ label: App.t("docker_observe.logs"), action: () => openDetail(item, true) });
        if (operationUI && item.group !== "one-shot") {
          const critical =
            item.group === "production" ||
            item.project === "quangitpro" ||
            /(?:^|[-_])(mongo|redis|mysql|postgres|database|cache|app|proxy|nginx|traefik|gateway|storage|backup|agent)(?:[-_]|$)/i.test(
              item.service
            );
          if (critical && item.project && item.service) {
            actions.push({
              label: App.t("docker_operate.approve"),
              action: () => guard(item, target => operationUI.approval(target, "grant"))
            });
            actions.push({
              label: App.t("docker_operate.revoke"),
              action: () => guard(item, target => operationUI.approval(target, "revoke"))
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
              action: () => guard(item, target => operationUI.run(target, action))
            });
        }
        if (
          buildUI &&
          item.project &&
          item.service &&
          item.group !== "one-shot" &&
          item.group !== "production" &&
          item.project !== "quangitpro" &&
          !/(?:^|[-_])(app|mongo|redis|mysql|postgres|database|cache|proxy|nginx|traefik|gateway|storage|backup|agent|init|permissions)(?:[-_]|$)/i.test(
            item.service
          )
        ) {
          actions.push({
            label: App.t("docker_build.approve_build"),
            action: () => guard(item, target => buildUI.approval(target, "build", "grant"))
          });
          actions.push({
            label: App.t("docker_build.approve_update"),
            action: () => guard(item, target => buildUI.approval(target, "update", "grant"))
          });
          actions.push({
            label: App.t("docker_build.revoke_build"),
            action: () => guard(item, target => buildUI.approval(target, "build", "revoke"))
          });
          actions.push({
            label: App.t("docker_build.revoke_update"),
            action: () => guard(item, target => buildUI.approval(target, "update", "revoke"))
          });
          actions.push({
            label: App.t("docker_build.build"),
            action: () => guard(item, target => buildUI.run(target, "build"))
          });
          if (item.state === "running")
            actions.push({
              label: App.t("docker_build.update"),
              action: () => guard(item, target => buildUI.run(target, "update"))
            });
        }
        const menu = App.actionMenu(actions, { label: App.t("docker_operate.actions"), fixed: true });
        menu.querySelector("button")?.classList.add("min-h-40px", "min-w-40px");
        cells.push(menu);
      }
      cells.forEach((content, index) => {
        const td = el("td", "", "fs-7 " + columnClass(columns[index]));
        if (columns[index] === "actions") td.dataset.dockerActions = "1";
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
    const online = !disconnected && data?.status === "online";
    inventory = online ? data : { status: "offline" };
    live.textContent = t(disconnected ? "disconnected" : inventory.status);
    live.className = "badge badge-light-" + (online ? "success" : "danger");
    summary.textContent = online ? t("sample") : t(disconnected ? "stale" : "offline_detail");
    host.textContent = online ? t("host") + ": " + (data.host || "—") : "";
    updated.textContent = online && data.collectedAt ? App.formatDateTime(data.collectedAt) : "";
    warning.classList.toggle("d-none", !inventory.hasMore);
    warning.textContent = inventory.hasMore ? t("limited") : "";
    for (const [key, { button, number }] of indicators) {
      const value = inventory.counts?.[key];
      button.disabled = !Number.isInteger(value);
      number.textContent = String(value ?? "—");
      button.setAttribute("aria-pressed", String(state.value === key && project.value === "all" && !search.value));
      number.classList.toggle("text-danger", key === "attention" && value > 0);
    }
    if (online) {
      const projects = [...(data.projects || [])];
      if (project.value && project.value !== "all" && !projects.includes(project.value)) projects.push(project.value);
      fillSelect(project, [["all", t("all")], ...projects.map(value => [value, value])]);
    }
    count.textContent = online ? t("showing") + " " + data.filteredTotal + " / " + data.hostTotal : summary.textContent;
    scroll.classList.toggle("opacity-50", !online);
    scroll.inert = !online;
    for (const item of [...confirming, selection].filter(Boolean)) {
      if (
        !online ||
        item.host !== data.host ||
        (data.tracked?.includes(item.containerId) && !data.present?.includes(item.containerId))
      ) {
        if (confirming.has(item)) item.invalid = true;
        if (item === selection && !disconnected) {
          clearDetail();
          if (online) App.toast(t("target_changed"), true);
        }
      }
    }
  }

  function version(data) {
    return Number(data?.snapshotId) || Date.parse(data?.collectedAt) || 0;
  }
  function render(data) {
    if (!active() || document.hidden || disconnected) return;
    const stamp = version(data);
    if (stamp && stamp < Math.max(latest, expected)) return;
    if (stamp) expected = stamp;
    if (data?.status === "offline") updateMetadata(null);
    void reload();
  }

  function reload() {
    if (!active() || !infinite) return Promise.resolve();
    if (updating) {
      queued = true;
      return updating;
    }
    refresh.disabled = true;
    updating = (async () => {
      do {
        queued = false;
        await infinite.refresh();
      } while (queued && active() && !document.hidden && !disconnected);
    })()
      .catch(() => {})
      .finally(() => {
        updating = null;
        if (active()) refresh.disabled = false;
      });
    return updating;
  }

  infinite = App.ui.dataTable({
    tableId: "admin.docker-inventory",
    target: rows,
    mode: "cursor",
    isActive: active,
    rowKey: (item, result) => JSON.stringify([result.host, item.containerId]),
    rowVersion: item =>
      JSON.stringify([
        item.name,
        item.image,
        item.state,
        item.health,
        item.ports,
        item.project,
        item.service,
        item.group,
        item.exitCode,
        item.uptimeSeconds == null ? null : Math.floor(item.uptimeSeconds / 3600)
      ]),
    onSnapshot: result => {
      latest = Math.max(latest, version(result));
      updateMetadata(result);
    },
    fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams({
        limit: String(limit),
        q: query.search || "",
        state: query.state || "all",
        project: query.project || "all"
      });
      if (numbered) params.set("page", page);
      else if (cursor) params.set("cursor", cursor);
      const tracked = [
        ...new Set(
          [...confirming, selection]
            .filter(Boolean)
            .map(item => item.containerId)
            .filter(id => /^[a-f0-9]{64}$/.test(id))
        )
      ];
      if (tracked.length) params.set("track", tracked.join(","));
      const data = (await App.request("/api/admin/core/docker/inventory?" + params, { signal })).data;
      const stamp = version(data);
      if (signal.aborted || (stamp && stamp < Math.max(latest, expected)))
        throw new DOMException("Stale", "AbortError");
      return { ...data, tracked, hostTotal: data.total, total: data.filteredTotal, recordsTotal: data.catalogTotal };
    },
    append: (items, { result, target }) => appendPage(items, target, result.host),
    onError: error => {
      updateMetadata(null);
      App.toast(error.message, true);
    }
  });
  void infinite.ready.catch(() => {});
  function watch(resync = false) {
    if (!active() || document.hidden) return;
    const epoch = ++watchEpoch;
    disconnected = false;
    if (resync) void reload();
    if (!socket?.connected) return;
    socket.emit("system:docker-inventory-watch", "summary", response => {
      if (!active() || document.hidden || epoch !== watchEpoch || response?.error === "busy") return;
      // Delegated readers use the authenticated HTTP view when socket access is unavailable.
      if (!response || response.error || resync) return;
      if (inventory && version(response) > latest) render(response);
    });
  }
  function reconnect() {
    watch(true);
  }
  function disconnect() {
    if (!active()) return;
    watchEpoch++;
    disconnected = true;
    updateMetadata(null);
  }
  function visibility() {
    if (document.hidden) {
      watchEpoch++;
      if (socket?.connected) socket.emit("system:docker-inventory-watch", false);
    } else watch(true);
  }
  refresh.addEventListener("click", reload);
  const searchChanged = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void filter().catch(() => {}), 250);
  };
  search.addEventListener("input", searchChanged);
  state.addEventListener("change", filter);
  project.addEventListener("change", filter);
  socket?.on("connect", reconnect);
  socket?.on("disconnect", disconnect);
  socket?.on("system:docker-inventory", render);
  document.addEventListener("visibilitychange", visibility);
  if (socket?.connected) watch();

  return () => {
    disposed = true;
    for (const request of controllers) request.abort();
    controllers.clear();
    detailCleanup?.();
    detailCleanup = null;
    operationUI?.cleanup();
    operationUI = null;
    buildUI?.cleanup();
    buildUI = null;
    infinite?.destroy();
    clearTimeout(searchTimer);
    socket?.emit("system:docker-inventory-watch", false);
    socket?.off("connect", reconnect);
    socket?.off("disconnect", disconnect);
    socket?.off("system:docker-inventory", render);
    document.removeEventListener("visibilitychange", visibility);
    refresh.removeEventListener("click", reload);
    search.removeEventListener("input", searchChanged);
    state.removeEventListener("change", filter);
    project.removeEventListener("change", filter);
  };
};
