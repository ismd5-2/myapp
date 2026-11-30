"use strict";

window.renderCorePlatform = async (panel, vi, loadScript, moduleContext = {}) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (url, options) => (await App.request(url, options)).data;
  const root = document.querySelector("[data-admin-root]");
  const allowed = JSON.parse(root?.dataset.adminGrants || "[]");
  const has = grant =>
    allowed.includes("*") ||
    allowed.includes(grant) ||
    (grant.endsWith(".read") && allowed.includes(grant.replace(/\.read$/, ".write")));
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const bytes = value => {
    const size = Number(value) || 0;
    if (size < 1024) return size + " B";
    if (size < 1024 ** 2) return (size / 1024).toFixed(1) + " KB";
    if (size < 1024 ** 3) return (size / 1024 ** 2).toFixed(1) + " MB";
    return (size / 1024 ** 3).toFixed(2) + " GB";
  };
  const badge = (text, kind = "secondary") => node("span", text, "badge badge-light-" + kind);
  const input = (type = "text") => {
    const el = document.createElement("input");
    el.type = type;
    el.className = "form-control";
    return el;
  };
  const field = (label, control, cls = "col-md-6") => {
    const col = node("div", "", cls);
    col.append(node("label", label, "form-label fw-semibold"), control);
    return col;
  };
  const tableShell = headers => {
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const thead = node("thead");
    const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    thead.append(tr);
    const body = node("tbody");
    table.append(thead, body);
    wrap.append(table);
    return { wrap, table, body };
  };
  const summary = values => {
    const row = node("div", "", "row g-4 mb-6");
    for (const [label, value, color = "primary"] of values) {
      const col = node("div", "", "col-6 col-xl-3");
      const card = node("div", "", "card card-flush border border-gray-200 h-100");
      const body = node("div", "", "card-body p-5");
      body.append(
        node("div", label, "text-muted fs-7 fw-semibold mb-2"),
        node("div", String(value), "fs-2 fw-bold text-" + color)
      );
      card.append(body);
      col.append(card);
      row.append(col);
    }
    return row;
  };

  let destroyed = false;
  let activeCleanup = null;
  let storageGeneration = 0;
  let current = "";

  const host = node("div");
  const inspectorHost = node("div");
  panel.replaceChildren();
  const canInspect = [
    "audit.read",
    "incidents.read",
    "system.read",
    "jobs.read",
    "repair.read",
    "users.read",
    "backups.read"
  ].some(has);
  if (canInspect) {
    panel.prepend(inspectorHost);
    await loadScript("/api/admin/assets/js/operation-inspector.js");
  }
  const stopInspector = canInspect ? window.mountOperationInspector(inspectorHost) : null;

  const head = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
  const title = node("div");
  title.append(
    node(
      "h2",
      App.t(
        window.AdminNavigation.entries.find(item => item.id === window.AdminNavigation.selected())?.label ||
          "admin.core"
      ),
      "fs-2 fw-bold mb-1"
    ),
    node("div", App.t("admin_navigation.description"), "text-muted fs-7")
  );
  const helpButton = node("button", App.t("core_help.open"), "btn btn-sm btn-light-primary");
  helpButton.type = "button";
  const helpIcon = node("i", "", "ki-duotone ki-book-open fs-4 me-1");
  helpButton.prepend(helpIcon);
  helpButton.addEventListener("click", () => {
    if (current === "guide") return;
    const url = new URL(location.href);
    url.searchParams.set("tab", "core");
    url.searchParams.set("coreTab", "guide");
    url.searchParams.set("guide", current);
    App.navigate(url.href);
  });
  head.append(title, helpButton);
  // Context help remains available without a second navigation strip.
  panel.append(head);

  const tabs = [
    ["management", App.t("management.title"), "modules.read"],
    ["nginx", App.t("nginx_manager.title"), "nginx.read"],
    ["vpsCapacity", App.t("admin_ops.capacity_title"), "capacity.read"],
    ["browserStorage", App.t("admin_ops.browser_title"), "storage.read"],
    ["codeEditor", App.t("code_editor.title"), "layout.code"],
    ["githubCenter", App.t("github_center.title"), "updates.read"],
    ...(root?.dataset.adminRole === "admin" ? [["assistant", App.t("admin_ai.title"), "system.read"]] : []),
    ["permissions", App.t("frontend.core_platform.permissions"), "permissions.read"],
    ["credentials", App.t("frontend.core_platform.secrets_credentials"), "secrets.read"],
    ["loadbalancer", App.t("loadbalancer.title"), "loadbalancer.read"],
    ["docker", App.t("docker_inventory.title"), "docker.read"],
    ["transfer", App.t("frontend.core_platform.import_export"), "transfer.read"],
    ["trash", App.t("frontend.core_platform.trash"), "trash.read"],
    ["api", App.t("frontend.core_platform.api_management"), "api.read"],
    ["apiMonitor", App.t("frontend.core_platform.api_monitor"), "api.read"],
    ["webhooks", App.t("frontend.core_platform.webhooks"), "webhooks.read"],
    ["jobs", App.t("frontend.core_platform.jobs_events"), "jobs.read"],
    ["modules", App.t("frontend.core_platform.modules"), "modules.read"],
    ["cache", App.t("frontend.core_platform.cache"), "cache.read"],
    ["database", App.t("frontend.core_platform.database_index_health"), "database.read"],
    ["explorer", App.t("database_explorer.title"), "database.read"],
    ["repair", App.t("frontend.core_platform.repair"), "repair.read"],
    ["storage", App.t("frontend.core_platform.storage"), "storage.read"],
    ["migrations", App.t("frontend.core_platform.migrations"), "migrations.read"],
    ["features", App.t("frontend.core_platform.feature_flags"), "features.read"],
    ["incidents", App.t("frontend.core_platform.incidents"), "incidents.read"],
    ["tracing", App.t("trace_monitor.title"), "system.read"]
  ].filter(([, , grant]) => has(grant));
  if (tabs.length) tabs.push(["guide", App.t("core_help.title"), null]);

  panel.append(host);

  function setActive(id) {
    current = id;
    helpButton.hidden = id === "guide";
  }

  function cleanup() {
    App.ui?.unmount(host);
    storageGeneration++;
    activeCleanup?.();
    activeCleanup = null;
  }

  async function renderLoadBalancer() {
    await loadScript("/api/admin/assets/js/vps-fleet.js");
    if (destroyed || current !== "loadbalancer") return;
    const managed = node("div");
    host.append(managed);
    const disposeFleet = window.mountVpsFleet(managed, { has, alive: () => !destroyed && current === "loadbalancer" });
    const legacy = node("details", "", "mb-6");
    legacy.append(node("summary", App.t("vps.legacy"), "fw-bold p-4"));
    host.append(legacy);
    const legacyHost = node("div", "", "pt-5");
    legacy.append(legacyHost);
    const t = key => App.t(`loadbalancer.${key}`);
    let disposed = false,
      loading = false,
      dirty = false,
      state = null,
      draft = [],
      revision = 0,
      operationBusy = false;
    let editing = "";
    const valid = () => !disposed && !destroyed && current === "loadbalancer";
    const toolbar = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-5");
    const refresh = node("button", t("refresh"), "btn btn-sm btn-light-primary");
    refresh.type = "button";
    const mode = badge(t("unknown"));
    mode.dataset.lbMode = "1";
    const primary = document.createElement("select");
    primary.className = "form-select form-select-sm w-auto";
    primary.dataset.lbPrimary = "1";
    primary.setAttribute("aria-label", t("primary"));
    for (const id of ["a", "b"]) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = id.toUpperCase();
      primary.append(option);
    }
    const toggle = input("checkbox");
    toggle.className = "form-check-input";
    toggle.dataset.lbToggle = "1";
    toggle.setAttribute("aria-label", t("enable"));
    const toggleLabel = node("label", "", "form-check form-switch form-check-custom form-check-solid gap-3");
    toggleLabel.append(toggle, node("span", t("enable"), "form-check-label"));
    toolbar.append(mode, node("span", t("primary"), "fw-semibold"), primary, toggleLabel, refresh);
    const description = node("p", t("scope_help"), "text-muted fs-7");
    const statusHost = node("div"),
      observedHost = node("div"),
      historyHost = node("div");
    legacyHost.append(toolbar, description, statusHost);
    const editor = node("div", "", "card card-flush border mb-6");
    const editorBody = node("div", "", "card-body");
    editorBody.append(node("h3", t("configuration"), "fs-4 mb-4"), node("p", t("inventory_help"), "text-muted fs-7"));
    const grid = node("form", "", "row g-4 mb-5");
    const controls = {};
    for (const key of ["id", "name", "address", "instanceId", "slot", "notes"]) {
      const control = key === "slot" ? document.createElement("select") : input();
      if (key === "slot") {
        control.className = "form-select";
        for (const value of ["", "a", "b"]) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = value ? value.toUpperCase() : t("unmanaged");
          control.append(option);
        }
      }
      control.dataset.lbField = key;
      control.setAttribute("aria-label", t(key));
      control.maxLength = key === "notes" ? 500 : 100;
      controls[key] = control;
      grid.append(field(t(key), control));
    }
    const add = node("button", t("add"), "btn btn-sm btn-light-primary");
    add.type = "submit";
    add.dataset.lbAdd = "1";
    const reset = node("button", t("cancel_edit"), "btn btn-sm btn-light");
    reset.type = "button";
    const buttons = node("div", "", "col-12 d-flex gap-3");
    buttons.append(add, reset);
    grid.append(buttons);
    const inventoryHost = node("div");
    inventoryHost.dataset.lbInventory = "1";
    const save = node("button", t("save"), "btn btn-sm btn-primary mt-5");
    save.type = "button";
    save.dataset.lbSave = "1";
    editorBody.append(grid, inventoryHost, save);
    editor.append(editorBody);
    if (!has("loadbalancer.write")) {
      grid.hidden = true;
      save.hidden = true;
    }
    legacyHost.append(
      editor,
      node("h3", t("observed"), "fs-4 mb-4"),
      observedHost,
      node("h3", t("history"), "fs-4 my-5"),
      historyHost
    );
    const editorSnapshot = () => JSON.stringify(Object.values(controls).map(control => control.value));
    let editorBaseline = editorSnapshot();
    const unregisterDraftGuard = App.addNavigationGuard?.(
      () => !valid() || (!dirty && editorSnapshot() === editorBaseline) || App.confirm(App.t("profile.discard_changes"))
    );
    function clearEditor() {
      editing = "";
      for (const control of Object.values(controls)) control.value = "";
      controls.id.disabled = false;
      add.textContent = t("add");
      editorBaseline = editorSnapshot();
    }
    function mountSnapshot(panel, tableId, headers, searchText, renderRow) {
      const shell = tableShell(headers);
      panel.append(shell.wrap);
      return App.ui.snapshotTable({
        tableId,
        target: shell.body,
        isActive: valid,
        searchText,
        append: (rows, { target }) => target.append(...rows.map(renderRow))
      });
    }
    const summaryHost = node("div");
    statusHost.prepend(summaryHost);
    const inventoryPager = mountSnapshot(
      inventoryHost,
      "admin.load-balancer-inventory",
      [t("name"), t("address"), t("instanceId"), t("slot"), t("actions")],
      item => [item.name, item.address, item.instanceId, item.slot].join(" "),
      item => {
        const tr = node("tr");
        for (const value of [item.name, item.address || "—", item.instanceId || "—", item.slot || "—"])
          tr.append(node("td", value));
        const td = node("td");
        if (has("loadbalancer.write"))
          td.append(
            App.actionMenu(
              [
                {
                  label: t("edit"),
                  action: () => {
                    editing = item.id;
                    for (const [key, control] of Object.entries(controls)) control.value = item[key] || "";
                    controls.id.disabled = true;
                    add.textContent = t("update");
                    editorBaseline = editorSnapshot();
                    App.editors.open(editor, { record: true, title: t("edit"), onClose: clearEditor });
                  }
                },
                {
                  label: t("remove"),
                  danger: true,
                  action: async () => {
                    if (!(await App.confirm(t("remove_confirm")))) return;
                    draft = draft.filter(value => value.id !== item.id);
                    dirty = true;
                    renderInventory();
                  }
                }
              ],
              { label: t("actions") }
            )
          );
        tr.append(td);
        return tr;
      }
    );
    function renderInventory() {
      void inventoryPager.setItems(draft);
    }
    const slotPager = mountSnapshot(
      statusHost,
      "admin.load-balancer-slots",
      [t("slot"), t("release"), t("readiness"), t("routing"), t("actions")],
      ({ item }) => [item.id, item.version, item.sha].join(" "),
      ({ item, fresh, busy }) => {
        const tr = node("tr"),
          td = node("td");
        tr.append(
          node("td", item.id.toUpperCase() + " · :" + item.port),
          node("td", item.version + " · " + item.sha.slice(0, 12)),
          node("td", t(!fresh ? "unknown" : item.ready ? "ready" : "unready")),
          node("td", t(item.routed ? "routed" : item.excluded ? "excluded" : "standby"))
        );
        if (has("loadbalancer.write"))
          td.append(
            App.actionMenu(
              [
                { label: t("check"), disabled: !fresh || busy, action: () => action("sync") },
                {
                  label: t("resume"),
                  disabled: !fresh || busy || item.routed,
                  action: () => action("resume", item.id)
                },
                {
                  label: t("drain"),
                  danger: true,
                  disabled: !fresh || busy || item.excluded,
                  action: () => action("drain", item.id)
                }
              ],
              { label: t("actions") }
            )
          );
        tr.append(td);
        return tr;
      }
    );
    const machinePager = mountSnapshot(
      observedHost,
      "admin.load-balancer-machines",
      [t("name"), t("status"), t("release"), t("cpu"), t("ram"), t("sockets"), t("checked")],
      values => values.join(" "),
      values => {
        const tr = node("tr");
        for (const value of values) tr.append(node("td", String(value)));
        return tr;
      }
    );
    const historyPager = mountSnapshot(
      historyHost,
      "admin.load-balancer-operations",
      [t("operation"), t("slot"), t("status"), t("checked"), t("reason")],
      item => [t(item.action), item.node, t(item.status), item.error].join(" "),
      item => {
        const tr = node("tr");
        for (const value of [
          t(item.action),
          item.node || "—",
          t(item.status),
          fmt(item.finishedAt || item.createdAt),
          item.error || "—"
        ])
          tr.append(node("td", value));
        return tr;
      }
    );
    function renderStatus() {
      if (!state || !valid()) return;
      const c = state.controller;
      const busy = ["queued", "running"].includes(c.job?.status) || operationBusy;
      toggle.checked = c.configured && c.mode === "balanced";
      toggle.disabled = !has("loadbalancer.write") || !c.controllerFresh || busy;
      primary.disabled = !has("loadbalancer.write") || busy;
      mode.textContent = c.configured ? t(c.controllerFresh ? c.mode : "stale") : t(c.reason || "not_configured");
      const details = node("div", "", "mb-4 fs-7 text-muted");
      details.append(
        node("div", t("checked") + ": " + fmt(c.checkedAt)),
        node("div", t("environment") + ": " + (c.scope || "—"))
      );
      if (!c.configured) details.append(node("p", t("not_configured_help"), "mt-3"));
      if (c.job) details.append(node("div", t("operation") + ": " + t(c.job.action) + " · " + t(c.job.status)));
      summaryHost.replaceChildren(details);
      void slotPager.setItems((c.nodes || []).map(item => ({ item, fresh: c.controllerFresh, busy })));
      const registered = new Map(
        state.configuration.nodes.filter(item => item.instanceId).map(item => [item.instanceId, item])
      );
      const number = value => (Number.isFinite(value) ? value.toFixed(1) : "—");
      const machines = state.observed.map(item => {
        const machine = registered.get(item.instanceId);
        registered.delete(item.instanceId);
        return [
          machine?.name || item.label || item.instanceId,
          t(item.state),
          (item.release?.coreVersion || "—") + " · " + (item.release?.releaseSha || "").slice(0, 12),
          number(item.capacity?.process?.cpuPct) + " %",
          number(item.capacity?.process?.rssMb) + " MB",
          item.capacity?.socketConnections ?? "—",
          fmt(item.measuredAt)
        ];
      });
      for (const item of registered.values()) {
        machines.push([item.name, t("unobserved"), "—", "—", "—", "—", "—"]);
      }
      void machinePager.setItems(machines);
      void historyPager.setItems(c.history || []);
    }
    async function action(name, id) {
      if (operationBusy || !state?.controller?.controllerFresh) return;
      if (!(await App.confirm(t("confirm_" + name)))) {
        renderStatus();
        return;
      }
      operationBusy = true;
      renderStatus();
      try {
        await request("/api/admin/core/load-balancer/actions", {
          method: "POST",
          body: {
            action: name,
            node: id,
            primary: primary.value,
            revision: state.controller.revision
          }
        });
        App.toast(t("queued"));
        await load();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        operationBusy = false;
        renderStatus();
      }
    }
    grid.addEventListener("input", () => {
      dirty = true;
    });
    grid.addEventListener("change", () => {
      dirty = true;
    });
    grid.addEventListener("submit", event => {
      event.preventDefault();
      const value = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim()]));
      if (!value.id || !value.name || (!editing && draft.some(item => item.id === value.id))) {
        App.toast(t("invalid_machine"), true);
        return;
      }
      draft = editing ? draft.map(item => (item.id === editing ? value : item)) : [...draft, value];
      dirty = true;
      clearEditor();
      renderInventory();
    });
    reset.addEventListener("click", clearEditor);
    save.addEventListener("click", async () => {
      if (editing || Object.values(controls).some(control => control.value)) {
        App.toast(t("finish_edit"), true);
        return;
      }
      save.disabled = true;
      try {
        const data = await request("/api/admin/core/load-balancer/configuration", {
          method: "PUT",
          body: { revision, nodes: draft }
        });
        revision = data.revision;
        dirty = false;
        App.toast(t("saved"));
        await load();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        save.disabled = false;
      }
    });
    toggle.addEventListener("change", () => action(toggle.checked ? "enable" : "disable"));
    async function load() {
      if (loading || !valid()) return;
      loading = true;
      try {
        accept(await request("/api/admin/core/load-balancer"));
      } catch (error) {
        if (valid()) App.toast(error.message, true);
      } finally {
        loading = false;
      }
    }
    function accept(data) {
      if (!valid() || data?.error || !data?.controller) return;
      if (!state) {
        primary.value = data.controller.primary || "a";
        legacy.open = Boolean(data.controller.configured && data.controller.proxyActive);
      }
      state = data;
      if (!dirty) {
        revision = data.configuration.revision;
        draft = data.configuration.nodes.map(item => ({ ...item }));
        renderInventory();
      }
      renderStatus();
    }
    const subscribe = () => {
      App.socket?.emit("system:loadbalancer-watch", true, data => {
        if (!valid()) return;
        accept(data);
      });
    };
    refresh.addEventListener("click", load);
    App.socket?.on("system:loadbalancer", accept);
    App.socket?.on("connect", subscribe);
    activeCleanup = () => {
      disposed = true;
      disposeFleet();
      inventoryPager.destroy();
      slotPager.destroy();
      machinePager.destroy();
      historyPager.destroy();
      unregisterDraftGuard?.();
      App.socket?.off("system:loadbalancer", accept);
      App.socket?.off("connect", subscribe);
      App.socket?.emit("system:loadbalancer-watch", false);
    };
    subscribe();
    await load();
  }

  async function renderDatabase() {
    const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
    const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    refresh.dataset.databaseRefresh = "1";
    toolbar.append(refresh);
    if (has("repair.write")) {
      const repairButton = node("button", App.t("frontend.core_platform.repair_indexes"), "btn btn-sm btn-primary");
      repairButton.dataset.databaseRepair = "1";
      repairButton.addEventListener("click", () =>
        App.navigate("/admin?tab=core&coreTab=repair&repairTool=missing_indexes")
      );
      toolbar.append(repairButton);
    }
    const resultHost = node("div");
    resultHost.dataset.databaseHealth = "1";
    host.append(toolbar, resultHost);
    let disposed = false;
    let searchValue = "";
    const expanded = new Set();
    let loading = false;
    let tableCleanup = [];
    const valid = () => !disposed && !destroyed && current === "database";
    const clearTables = () => {
      tableCleanup.forEach(fn => fn());
      tableCleanup = [];
    };
    const smallTable = (tableId, headers, items, cells, options = {}) => {
      const shell = tableShell(headers);
      const container = node("div");
      container.append(shell.wrap);
      const pager = App.ui.snapshotTable({
        tableId,
        target: shell.body,
        items,
        isActive: valid,
        ...options,
        append: (rows, { target }) => {
          rows.forEach(item => {
            const tr = node("tr");
            cells(item).forEach(value => {
              const td = node("td", "", "fs-7 text-break");
              td.append(value instanceof Node ? value : String(value ?? "—"));
              tr.append(td);
            });
            target.append(tr);
          });
        }
      });
      tableCleanup.push(() => pager.destroy());
      return { wrap: container, pager };
    };
    const card = (title, content) => {
      const box = node("div", "", "card border border-gray-200 mb-5");
      const body = node("div", "", "card-body p-5");
      body.append(node("h3", title, "fs-4 fw-bold mb-4"), content);
      box.append(body);
      return box;
    };
    function draw(state) {
      if (!valid()) return;
      clearTables();
      resultHost.replaceChildren();
      const stamp = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
      stamp.append(
        badge(state.status, state.status === "healthy" ? "success" : "warning"),
        node("span", App.t("frontend.core_platform.measured") + fmt(state.checkedAt), "text-muted fs-7")
      );
      resultHost.append(stamp);
      const total = state.totals;
      resultHost.append(
        summary([
          [
            App.t("frontend.core_platform.mongodb_connection"),
            state.connection.connected ? String(state.connection.pingMs ?? "—") + " ms" : App.t("activity.offline"),
            state.connection.connected ? "success" : "danger"
          ],
          [App.t("frontend.core_platform.documents"), total?.documents ?? "—"],
          [App.t("frontend.core_platform.storage_size"), total ? bytes(total.storageBytes) : "—", "info"],
          [App.t("frontend.core_platform.index_size"), total ? bytes(total.indexBytes) : "—", "warning"]
        ])
      );
      resultHost.append(
        node(
          "p",
          App.t("frontend.core_platform.samples_every_5_minutes_hourly_history_for_30_days_document_count"),
          "text-muted fs-7"
        )
      );
      const ops = state.operations;
      const operationBox = node("div");
      if (ops.available) {
        operationBox.append(
          node(
            "p",
            App.t("frontend.core_platform.current_available_connections") +
              (ops.connections.current ?? "—") +
              " / " +
              (ops.connections.available ?? "—"),
            "fw-semibold"
          )
        );
        if (ops.perSecond) {
          operationBox.append(
            node(
              "p",
              App.t("frontend.core_platform.operations_second_average_between_samples") +
                Object.entries(ops.perSecond)
                  .map(([k, v]) => k + ": " + Number(v).toFixed(2))
                  .join(" · "),
              "fs-7"
            )
          );
        } else
          operationBox.append(
            node(
              "p",
              App.t("frontend.core_platform.waiting_for_a_second_sample_to_calculate_operations_second"),
              "text-muted"
            )
          );
      } else
        operationBox.append(
          node(
            "p",
            App.t("frontend.core_platform.serverstatus_unavailable") +
              ops.reason +
              App.t("frontend.core_platform.the_dashboard_still_works_with_existing_database_read_privileges"),
            "text-muted"
          )
        );
      operationBox.append(
        node(
          "p",
          App.t("frontend.core_platform.slow_query_profiler_data_is_not_collected_the_dashboard_does_not_"),
          "text-muted fs-7 mb-0"
        )
      );
      resultHost.append(card(App.t("frontend.core_platform.operation_connection_health"), operationBox));
      const indexes = state.indexes;
      const indexBox = node("div");
      if (indexes) {
        indexBox.append(
          summary([
            [App.t("frontend.core_platform.missing_repairable"), indexes.candidateCount],
            [App.t("frontend.core_platform.ttl_drift"), indexes.ttlDriftCount, "warning"],
            [App.t("frontend.core_platform.conflicts"), indexes.conflictCount, "danger"],
            [App.t("frontend.core_platform.extra_indexes_preserved"), indexes.extraCount, "info"]
          ])
        );
        indexBox.append(
          smallTable(
            "admin.database-health-indexes",
            [
              App.t("frontend.core_platform.model_collection"),
              App.t("frontend.core_platform.missing"),
              "TTL",
              App.t("frontend.core_platform.conflict"),
              App.t("frontend.core_platform.extra"),
              App.t("login_security.state")
            ],
            indexes.models,
            item => [
              item.name + (item.collection ? " / " + item.collection : ""),
              item.missing,
              item.ttlDrift,
              item.conflicts,
              item.extra,
              item.error ? App.t("frontend.core_platform.check_unavailable") : "—"
            ],
            { searchText: item => [item.name, item.collection].join(" ") }
          ).wrap
        );
      } else indexBox.append(node("p", App.t("frontend.core_platform.index_inspection_unavailable")));
      resultHost.append(card(App.t("frontend.core_platform.index_health"), indexBox));
      const filter = input("search");
      filter.className = "form-control form-control-sm mb-4";
      filter.placeholder = App.t("frontend.core_platform.search_collections");
      filter.dataset.databaseHealthSearch = "1";
      filter.setAttribute("aria-label", filter.placeholder);
      filter.value = searchValue;
      const collectionsBox = node("div");
      const collections = smallTable(
        "admin.database-health-collections",
        [
          "Collection",
          "Documents",
          App.t("frontend.core_platform.data"),
          "Storage",
          "Index",
          App.t("frontend.core_platform.index_details")
        ],
        state.collections,
        item => {
          const details = node("details");
          details.open = expanded.has(item.name);
          details.addEventListener("toggle", () => {
            if (details.isConnected) {
              if (details.open) expanded.add(item.name);
              else expanded.delete(item.name);
            }
          });
          const title = node(
            "summary",
            item.available === false ? item.reason : App.t("frontend.core_platform.view"),
            "text-primary"
          );
          details.append(title);
          (item.indexes || []).forEach(index =>
            details.append(node("div", index.name + ": " + bytes(index.bytes), "font-monospace fs-8 my-2"))
          );
          return [
            item.name,
            item.documents ?? "—",
            item.dataBytes === undefined ? "—" : bytes(item.dataBytes),
            item.storageBytes === undefined ? "—" : bytes(item.storageBytes),
            item.indexBytes === undefined ? "—" : bytes(item.indexBytes),
            details
          ];
        },
        { search: false, searchText: item => item.name, query: { q: searchValue } }
      );
      filter.addEventListener("input", () => {
        searchValue = filter.value;
        void collections.pager.reload({ q: searchValue.trim() });
      });
      collectionsBox.append(filter, collections.wrap);
      resultHost.append(card(App.t("frontend.core_platform.collection_index_size"), collectionsBox));
      const trend = node("div");
      trend.append(
        node(
          "p",
          state.growth
            ? App.t("frontend.core_platform.compared_with_the_sample_around_24_hours_ago") +
                state.growth.documents +
                " documents · " +
                (state.growth.storageBytes < 0 ? "−" : "+") +
                bytes(Math.abs(state.growth.storageBytes)) +
                " storage · " +
                (state.growth.indexBytes < 0 ? "−" : "+") +
                bytes(Math.abs(state.growth.indexBytes)) +
                " index (" +
                fmt(state.growth.baselineAt) +
                ")"
            : App.t("frontend.core_platform.at_least_24_hours_of_history_is_needed_to_calculate_growth"),
          "text-muted fs-7"
        )
      );
      const daily = new Map();
      (state.history || []).forEach(item =>
        daily.set(new Date(item.measuredAt).toLocaleDateString(vi ? "vi-VN" : "en-US"), item)
      );
      trend.append(
        smallTable(
          "admin.database-health-trend",
          [App.t("frontend.core_platform.daily_sample"), "Documents", "Storage", "Index"],
          [...daily.values()].reverse(),
          item => [
            fmt(item.measuredAt),
            item.totals.documents,
            bytes(item.totals.storageBytes),
            bytes(item.totals.indexBytes)
          ],
          { searchText: item => [fmt(item.measuredAt), item.measuredAt].join(" ") }
        ).wrap
      );
      resultHost.append(card(App.t("frontend.core_platform.growth_trend_30_days"), trend));
      if (state.warnings.length)
        resultHost.append(
          card(
            App.t("frontend.core_platform.incomplete_metrics"),
            node("div", state.warnings.map(item => item.metric + ": " + item.reason).join(" · "), "text-warning fs-7")
          )
        );
    }
    async function reload(force = false) {
      if (loading || !valid()) return;
      loading = true;
      refresh.disabled = true;
      try {
        draw(await request("/api/admin/core/database-health" + (force ? "?force=1" : "")));
      } finally {
        loading = false;
        refresh.disabled = false;
      }
    }
    const onSnapshot = state => draw(state);
    const onReconnect = () => reload().catch(error => App.toast(error.message, true));
    App.socket?.on("core:database-health", onSnapshot);
    App.socket?.on("connect", onReconnect);
    activeCleanup = () => {
      disposed = true;
      clearTables();
      App.socket?.off("core:database-health", onSnapshot);
      App.socket?.off("connect", onReconnect);
    };
    refresh.addEventListener("click", () => reload(true).catch(error => App.toast(error.message, true)));
    await reload();
  }

  async function renderPermissions() {
    const state = await request("/api/admin/core/permissions");
    if (destroyed || current !== "permissions") return;

    host.append(
      summary([
        [App.t("frontend.core_platform.system_grants"), state.grants.length],
        [App.t("frontend.core_platform.custom_roles"), state.roles.length, "info"],
        [App.t("frontend.core_platform.assigned_roles"), state.effective.roles.length, "success"],
        [
          App.t("frontend.core_platform.effective_grants"),
          state.effective.grants.includes("*") ? "ALL" : state.effective.grants.length,
          "warning"
        ]
      ])
    );

    let editing = null;
    let form = null;
    let keyInput = null;
    let nameInput = null;
    let descInput = null;
    const grantBoxes = new Map();

    if (has("permissions.write")) {
      const card = node("div", "", "card border border-gray-200 mb-6");
      const body = node("div", "", "card-body p-5");
      form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      keyInput = input();
      keyInput.required = true;
      keyInput.placeholder = "support-manager";
      nameInput = input();
      nameInput.required = true;
      descInput = document.createElement("textarea");
      descInput.className = "form-control";
      descInput.rows = 2;
      grid.append(
        field(App.t("frontend.core_platform.role_key"), keyInput),
        field(App.t("frontend.core_platform.role_name"), nameInput),
        field(App.t("admin.description_label"), descInput, "col-12")
      );
      form.append(grid, node("div", App.t("frontend.core_platform.role_grants"), "fw-bold mt-5 mb-3"));

      const grantsGrid = node("div", "", "row g-2");
      for (const grant of state.grants) {
        const col = node("div", "", "col-md-6 col-xl-4");
        const wrap = node("label", "", "form-check form-check-custom form-check-solid p-2 rounded bg-light");
        const check = input("checkbox");
        check.className = "form-check-input me-2";
        grantBoxes.set(grant, check);
        wrap.append(check, node("span", grant, "form-check-label font-monospace fs-7"));
        col.append(wrap);
        grantsGrid.append(col);
      }
      form.append(grantsGrid);

      const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
      const reset = node("button", App.t("frontend.core_platform.cancel_edit"), "btn btn-sm btn-light");
      reset.type = "button";
      reset.classList.add("d-none");
      const save = node("button", App.t("frontend.core_platform.save_role"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(reset, save);
      form.append(actions);
      body.append(form);
      card.append(body);
      host.append(card);

      const clear = () => {
        App.editors.close(form);
        editing = null;
        keyInput.disabled = false;
        keyInput.value = "";
        nameInput.value = "";
        descInput.value = "";
        for (const check of grantBoxes.values()) check.checked = false;
        reset.classList.add("d-none");
        save.textContent = App.t("frontend.core_platform.save_role");
      };
      const edit = role => {
        editing = role.key;
        keyInput.value = role.key;
        keyInput.disabled = true;
        nameInput.value = role.name || "";
        descInput.value = role.description || "";
        for (const [grant, check] of grantBoxes) check.checked = (role.grants || []).includes(grant);
        reset.classList.remove("d-none");
        save.textContent = App.t("frontend.core_platform.update_role");
        App.editors.open(form, { record: true, title: App.t("admin.edit"), onClose: clear });
      };
      reset.addEventListener("click", clear);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          const payload = {
            key: keyInput.value.trim(),
            name: nameInput.value.trim(),
            description: descInput.value.trim(),
            grants: [...grantBoxes].filter(([, check]) => check.checked).map(([grant]) => grant)
          };
          await request(
            editing
              ? "/api/admin/core/permissions/roles/" + encodeURIComponent(editing)
              : "/api/admin/core/permissions/roles",
            { method: editing ? "PATCH" : "POST", body: payload }
          );
          App.toast(App.t("frontend.core_platform.role_saved"));
          await show("permissions");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });

      host._editRole = edit;
    }

    const rolesCard = node("div", "", "card border border-gray-200 mb-6");
    const rolesHead = node("div", "", "card-header border-0 pt-5");
    rolesHead.append(node("h3", App.t("frontend.core_platform.role_list"), "card-title fw-bold"));
    const rolesBody = node("div", "", "card-body pt-0");
    const roleTable = tableShell([
      App.t("frontend.core_platform.role"),
      App.t("admin.description_label"),
      App.t("frontend.core_platform.grants"),
      App.t("login_security.actions")
    ]);
    const renderRow = role => {
      const tr = node("tr");
      const identity = node("td");
      identity.append(node("div", role.name, "fw-bold text-gray-900"), node("code", role.key, "fs-8"));
      tr.append(identity, node("td", role.description || "—", "text-muted"));
      const grantsCell = node("td");
      grantsCell.append(badge(String(role.grants?.length || 0), "info"));
      tr.append(grantsCell);
      const actions = node("td");
      if (has("permissions.write")) {
        actions.append(
          App.actionMenu(
            [
              {
                label: App.t("admin.edit"),
                action: () => host._editRole?.(role)
              },
              ...(state.effective?.grants?.includes("*") && !role.builtIn
                ? [
                    { divider: true },
                    {
                      label: App.t("frontend.trash.role_archive"),
                      danger: true,
                      action: async () => {
                        if (
                          role.builtIn ||
                          !(await App.confirm(App.t("frontend.trash.role_archive_confirm"))) ||
                          !(await App.ensureRecentAuth())
                        )
                          return;
                        try {
                          await request("/api/admin/core/permissions/roles/" + encodeURIComponent(role.key), {
                            method: "DELETE"
                          });
                          App.toast(App.t("frontend.trash.moved_to_trash"));
                          await show("permissions");
                        } catch (error) {
                          App.toast(error.message, true);
                        }
                      }
                    }
                  ]
                : [])
            ],
            { label: App.t("login_security.actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      return tr;
    };
    rolesBody.append(roleTable.wrap);
    rolesCard.append(rolesHead, rolesBody);
    host.append(rolesCard);
    const pager = App.ui.snapshotTable({
      tableId: "admin.core-roles",
      target: roleTable.body,
      items: state.roles,
      searchText: role => [role.name, role.key, role.description].join(" "),
      isActive: () => !destroyed && current === "permissions",
      append: (rows, { target }) => target.append(...rows.map(renderRow))
    });
    own("permissions", () => pager.destroy());
    await pager.ready;

    if (has("permissions.write") && has("users.read")) {
      const usersResult = await request("/api/admin/users?limit=100");
      if (destroyed || current !== "permissions") return;
      const card = node("div", "", "card border border-gray-200");
      const cardHead = node("div", "", "card-header border-0 pt-5");
      cardHead.append(node("h3", App.t("frontend.core_platform.assign_roles_to_user"), "card-title fw-bold"));
      const cardBody = node("div", "", "card-body pt-2");
      const formAssign = document.createElement("form");
      const grid = node("div", "", "row g-4 align-items-end");
      const select = document.createElement("select");
      select.className = "form-select";
      select.required = true;
      select.append(node("option", App.t("frontend.core_platform.choose_user")));
      select.firstElementChild.value = "";
      for (const user of usersResult.items) {
        const option = node("option", (user.name || user.username || user.email) + " · " + user.email);
        option.value = user._id;
        option.dataset.roles = JSON.stringify(user.permissions?.roles || []);
        select.append(option);
      }
      grid.append(field(App.t("notifications.user_sender"), select, "col-lg-6"));
      const rolesWrap = node("div", "", "col-lg-6");
      rolesWrap.append(node("label", App.t("frontend.core_platform.custom_roles"), "form-label fw-semibold"));
      const roleSelect = document.createElement("select");
      roleSelect.className = "form-select";
      roleSelect.multiple = true;
      roleSelect.size = Math.min(6, Math.max(3, state.roles.length || 3));
      for (const role of state.roles) {
        const option = node("option", role.name + " · " + role.key);
        option.value = role.key;
        roleSelect.append(option);
      }
      rolesWrap.append(
        roleSelect,
        node("div", App.t("frontend.core_platform.hold_ctrl_to_select_multiple_roles"), "form-text")
      );
      grid.append(rolesWrap);
      formAssign.append(grid);
      const actions = node("div", "", "d-flex justify-content-end mt-4");
      const save = node("button", App.t("frontend.core_platform.save_assignment"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(save);
      formAssign.append(actions);
      select.addEventListener("change", () => {
        const selected = JSON.parse(select.selectedOptions[0]?.dataset.roles || "[]");
        for (const option of roleSelect.options) option.selected = selected.includes(option.value);
      });
      formAssign.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await request("/api/admin/core/permissions/users/" + encodeURIComponent(select.value), {
            method: "PATCH",
            body: { roles: [...roleSelect.selectedOptions].map(option => option.value) }
          });
          App.toast(App.t("frontend.core_platform.user_roles_updated"));
          await show("permissions");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });
      formAssign.dataset.editModal = "admin.edit";
      cardBody.append(formAssign);
      card.append(cardHead, cardBody);
      host.append(card);
    }
  }

  async function renderJobs() {
    const card = node("div", "", "card border border-gray-200 mb-6");
    const cardHead = node("div", "", "card-header border-0 pt-5");
    const title = node("div", "", "card-title");
    title.append(node("h3", App.t("frontend.core_platform.background_queue"), "fw-bold mb-0"));
    const tools = node("div", "", "card-toolbar gap-2");
    const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    const testJob = node("button", App.t("frontend.core_platform.test_queue"), "btn btn-sm btn-primary");
    testJob.hidden = !has("jobs.write");
    const archived = new URLSearchParams(location.search).get("archived") === "true";
    const archiveLink = node(
      "a",
      archived ? App.t("admin_ops.all_jobs") : App.t("admin_roadmap.job_archived"),
      "btn btn-sm btn-light"
    );
    archiveLink.href = "/admin?tab=core&coreTab=jobs" + (archived ? "" : "&archived=true");
    tools.append(archiveLink, refresh, testJob);
    cardHead.append(title, tools);
    const cardBody = node("div", "", "card-body pt-0");
    const jobTable = tableShell([
      App.t("frontend.core_platform.job"),
      App.t("login_security.state"),
      App.t("frontend.core_platform.attempts"),
      App.t("frontend.core_platform.run_at"),
      App.t("frontend.core_platform.last_error"),
      App.t("login_security.actions")
    ]);
    jobTable.table.dataset.ui3CoreJobs = "1";
    cardBody.append(jobTable.wrap);
    card.append(cardHead, cardBody);
    host.append(card);

    let jobInfinite = null;
    let eventInfinite = null;
    const jobSearch = input("search");
    jobSearch.maxLength = 120;
    jobSearch.placeholder = App.t("table_presentation.search_jobs");
    jobSearch.setAttribute("aria-label", jobSearch.placeholder);
    tools.prepend(jobSearch);
    const reloadJobs = () => jobInfinite.reload({ q: jobSearch.value.trim() });

    const statusColor = status =>
      ({
        completed: "success",
        failed: "danger",
        running: "primary",
        retry: "warning",
        queued: "info",
        cancelled: "secondary"
      })[status] || "secondary";

    const addJob = (job, target) => {
      const tr = node("tr");
      const name = node("td");
      name.append(node("div", job.name, "fw-bold"), node("small", String(job._id), "text-muted"));
      tr.append(name);
      const statusCell = node("td");
      statusCell.append(
        badge(job.archivedAt ? App.t("admin_roadmap.job_archived") : job.status, statusColor(job.status))
      );
      tr.append(statusCell, node("td", job.attempts + " / " + job.maxAttempts), node("td", fmt(job.runAt)));
      tr.append(node("td", job.lastError || "—", job.lastError ? "text-danger fs-7" : "text-muted"));
      const actions = node("td");
      const items = [];
      if (has("jobs.write") && !job.archivedAt && ["failed", "cancelled"].includes(job.status)) {
        items.push({
          label: App.t("frontend.core_platform.retry"),
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/retry", { method: "POST" });
              App.toast(App.t("frontend.core_platform.job_queued"));
              await reloadJobs();
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      if (has("jobs.write") && ["queued", "retry"].includes(job.status)) {
        items.push({
          label: App.t("common.cancel"),
          danger: true,
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/cancel", { method: "POST" });
              App.toast(App.t("frontend.core_platform.job_cancelled"));
              await reloadJobs();
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      if (items.length) actions.append(App.actionMenu(items, { label: App.t("login_security.actions") }));
      if (has("jobs.write") && job.status === "failed") {
        const restore = Boolean(job.archivedAt);
        const control = node(
          "button",
          App.t(restore ? "admin_roadmap.job_restore" : "common.delete"),
          restore ? "btn btn-sm btn-light-primary" : "btn btn-sm btn-light-danger ms-2"
        );
        control.dataset.jobArchive = String(job._id);
        control.addEventListener("click", async () => {
          control.disabled = true;
          try {
            const message = App.t(restore ? "admin_roadmap.job_restore_confirm" : "admin_roadmap.job_delete_confirm", {
              job: job.name + " (" + job._id + ")"
            });
            if (!(await App.confirm(message)) || !(await App.ensureRecentAuth()) || destroyed || current !== "jobs")
              return;
            await request("/api/admin/core/jobs/" + job._id + (restore ? "/restore" : ""), {
              method: restore ? "POST" : "DELETE"
            });
            App.toast(App.t(restore ? "admin_roadmap.job_restored" : "admin_roadmap.job_deleted"));
            await reloadJobs();
          } catch (error) {
            App.toast(error.message, true);
            if (!destroyed && current === "jobs") await reloadJobs().catch(() => {});
          } finally {
            control.disabled = false;
          }
        });
        actions.append(control);
      }
      if (!actions.children.length) actions.textContent = "—";
      tr.append(actions);
      target.append(tr);
    };

    const failedOnly = !archived && new URLSearchParams(location.search).get("status") === "failed";
    if (failedOnly) {
      const allJobs = node("a", App.t("admin_ops.all_jobs"), "btn btn-sm btn-light");
      allJobs.href = "/admin?tab=core&coreTab=jobs";
      tools.prepend(allJobs);
      title.append(node("span", App.t("admin_ops.signal_failedJobs"), "badge badge-light-danger ms-2 text-wrap"));
    }
    jobInfinite = App.ui.dataTable({
      tableId: "admin.jobs",
      target: jobTable.body,
      mode: "page",
      isActive: () => !destroyed && current === "jobs",
      fetchPage: ({ page, limit, query, signal }) => {
        const params = new URLSearchParams({ page, limit });
        if (query.q) params.set("q", query.q);
        if (failedOnly) params.set("status", "failed");
        if (archived) params.set("archived", "true");
        params.set("includeTotal", "1");
        return request("/api/admin/core/jobs?" + params, { signal });
      },
      append: (items, { target }) => items.forEach(item => addJob(item, target)),
      onError: error => {
        if (!destroyed && current === "jobs" && error?.name !== "AbortError") App.toast(error.message, true);
      }
    });
    let jobSearchTimer;
    const scheduleJobSearch = (delay = 300) => {
      clearTimeout(jobSearchTimer);
      jobSearchTimer = setTimeout(() => {
        if (!destroyed && current === "jobs") void reloadJobs();
      }, delay);
    };
    jobSearch.oninput = () => scheduleJobSearch();
    jobSearch.onsearch = () => scheduleJobSearch(0);
    activeCleanup = () => {
      clearTimeout(jobSearchTimer);
      jobInfinite?.destroy();
      eventInfinite?.destroy();
    };
    await jobInfinite.ready;
    if (destroyed || current !== "jobs") return;

    refresh.addEventListener("click", () => reloadJobs().catch(error => App.toast(error.message, true)));
    testJob.addEventListener("click", async () => {
      try {
        await request("/api/admin/core/jobs/test", {
          method: "POST",
          body: { message: App.t("frontend.core_platform.queue_test") + new Date().toISOString() }
        });
        App.toast(App.t("frontend.core_platform.test_job_created"));
        await reloadJobs();
      } catch (error) {
        App.toast(error.message, true);
      }
    });

    const eventCard = node("div", "", "card card-flush border border-gray-200");
    const eventHead = node("div", "", "card-header border-0 pt-5");
    const eventTitle = node("div", "", "card-title flex-column align-items-start");
    eventTitle.append(
      node("h3", App.t("frontend.core_platform.event_timeline"), "fw-bold mb-1"),
      node(
        "div",
        App.t("frontend.core_platform.search_by_event_request_correlation_id_actor_and_resource_jump_to"),
        "text-gray-600 fs-7"
      )
    );
    const eventRefresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    eventHead.append(eventTitle, eventRefresh);
    const eventBody = node("div", "", "card-body pt-0");

    const eventForm = document.createElement("form");
    eventForm.className = "row g-3 mb-5";
    const eventFilters = {
      q: input("search"),
      name: input(),
      source: input(),
      requestId: input(),
      correlationId: input(),
      actor: input(),
      resourceType: input(),
      resourceId: input(),
      from: input("datetime-local"),
      to: input("datetime-local")
    };
    eventFilters.q.placeholder = App.t("frontend.core_platform.search_event_id_resource");
    eventFilters.name.placeholder = "incident.status.updated";
    eventFilters.source.placeholder = "incidents";
    eventFilters.requestId.placeholder = App.t("frontend.core_platform.request_id");
    eventFilters.correlationId.placeholder = App.t("frontend.core_platform.correlation_id");
    eventFilters.actor.placeholder = App.t("frontend.core_platform.user_objectid");
    eventFilters.resourceType.placeholder = "incident, system-task";
    eventFilters.resourceId.placeholder = App.t("frontend.core_platform.resource_id");
    eventForm.append(
      field(App.t("frontend.core_platform.quick_search"), eventFilters.q, "col-12 col-xl-4"),
      field(App.t("frontend.core_platform.event_name"), eventFilters.name, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.source"), eventFilters.source, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.request_id"), eventFilters.requestId, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.correlation_id"), eventFilters.correlationId, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.actor"), eventFilters.actor, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.resource_type"), eventFilters.resourceType, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.resource_id_2"), eventFilters.resourceId, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.from"), eventFilters.from, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.to"), eventFilters.to, "col-md-6 col-xl-3")
    );
    const eventFilterActions = node("div", "", "col-12 d-flex flex-wrap gap-2");
    const eventApply = node("button", App.t("frontend.core_platform.apply_filters"), "btn btn-sm btn-primary");
    eventApply.type = "submit";
    const eventReset = node("button", App.t("frontend.audit_log.clear_filters"), "btn btn-sm btn-light");
    eventReset.type = "button";
    eventFilterActions.append(eventApply, eventReset);
    eventForm.append(eventFilterActions);

    const eventRetention = node("div");
    const eventTable = tableShell([
      App.t("frontend.core_platform.event"),
      App.t("frontend.core_platform.actor_resource"),
      App.t("frontend.core_platform.correlation"),
      App.t("frontend.core_platform.payload"),
      App.t("login_security.time"),
      App.t("frontend.core_platform.links")
    ]);
    eventTable.table.dataset.ui3CoreEvents = "1";
    eventBody.append(eventForm, eventRetention, eventTable.wrap);
    eventCard.append(eventHead, eventBody);
    host.append(eventCard);

    const eventQuery = (page, limit) => {
      const query = new URLSearchParams({ page: String(page), limit: String(limit), includeTotal: "1" });
      for (const [key, control] of Object.entries(eventFilters)) {
        if (!control.value.trim()) continue;
        const value =
          control.type === "datetime-local" || control.dataset.uiDate === "datetime"
            ? new Date(control.value).toISOString()
            : control.value.trim();
        query.set(key, value);
      }
      return query;
    };
    const eventLink = (label, url) => ({
      label,
      action: () => App.navigate(url).catch(() => location.assign(url))
    });
    const renderEventSummary = result => {
      const retention = result.retention || {};
      eventRetention.replaceChildren(
        summary([
          [App.t("frontend.core_platform.filtered_events"), result.total, "primary"],
          [App.t("frontend.core_platform.retention"), String(retention.days || 0) + "d", "info"],
          [
            App.t("frontend.core_platform.pending_retention"),
            retention.expiring || 0,
            retention.expiring ? "warning" : "success"
          ],
          [
            App.t("frontend.core_platform.oldest_event"),
            retention.oldestAt ? fmt(retention.oldestAt) : "—",
            "secondary"
          ]
        ])
      );
    };
    const appendEvents = (items, target) => {
      for (const item of items) {
        const tr = node("tr");
        const identity = node("td");
        identity.append(
          node("div", item.name, "fw-bold text-gray-900"),
          node("div", item.source || "core", "text-gray-600 fs-8")
        );

        const relation = node("td");
        const actorName = item.actor?.name || item.actor?.email || "";
        if (actorName) relation.append(node("div", actorName, "fw-semibold"));
        else relation.append(node("div", App.t("admin.system"), "text-gray-600"));
        if (item.resource?.type || item.resource?.id)
          relation.append(
            node(
              "code",
              (item.resource?.type || "resource") + (item.resource?.id ? ":" + item.resource.id : ""),
              "fs-8"
            )
          );

        const correlation = node("td");
        correlation.append(
          node("div", item.requestId ? "REQ " + item.requestId : "REQ —", "font-monospace fs-8 text-break"),
          node(
            "div",
            item.correlationId ? "COR " + item.correlationId : "COR —",
            "font-monospace fs-8 text-gray-600 text-break"
          )
        );

        const payload = node("td");
        const details = document.createElement("details");
        const payloadSummary = node(
          "summary",
          App.t("frontend.core_platform.view_payload"),
          "text-primary cursor-pointer fs-7"
        );
        const pre = node("pre", JSON.stringify(item.payload || {}, null, 2), "bg-light rounded p-3 mt-2 mb-0 fs-8");
        pre.style.whiteSpace = "pre-wrap";
        pre.style.maxWidth = "420px";
        pre.style.maxHeight = "260px";
        pre.style.overflow = "auto";
        details.append(payloadSummary, pre);
        payload.append(details);

        const links = [];
        if (item.requestId)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_audit_for_request_id"),
              "/admin?tab=audit&requestId=" + encodeURIComponent(item.requestId)
            )
          );
        if (item.resource?.type === "incident" && item.resource.id)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_incident"),
              "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(item.resource.id)
            )
          );
        if (item.resource?.type === "system-task" && item.resource.id)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_system_task"),
              "/admin?tab=tasks&task=" + encodeURIComponent(item.resource.id)
            )
          );
        const actions = node("td");
        actions.append(links.length ? App.actionMenu(links, { label: App.t("frontend.core_platform.open") }) : "—");
        tr.append(identity, relation, correlation, payload, node("td", fmt(item.createdAt), "text-nowrap"), actions);
        target.append(tr);
      }
    };
    eventInfinite = App.ui.dataTable({
      tableId: "admin.events",
      target: eventTable.body,
      mode: "page",
      isActive: () => !destroyed && current === "jobs",
      fetchPage: ({ page, limit, signal }) => request("/api/admin/core/events?" + eventQuery(page, limit), { signal }),
      append: (items, { result, target }) => {
        renderEventSummary(result);
        appendEvents(items, target);
      },
      onError: error => {
        if (!destroyed && current === "jobs" && error?.name !== "AbortError") App.toast(error.message, true);
      }
    });
    const reloadEvents = () => eventInfinite.reload();
    eventForm.addEventListener("submit", event => {
      event.preventDefault();
      reloadEvents().catch(error => App.toast(error.message, true));
    });
    eventReset.addEventListener("click", () => {
      eventForm.reset();
      reloadEvents().catch(error => App.toast(error.message, true));
    });
    eventRefresh.addEventListener("click", () => reloadEvents().catch(error => App.toast(error.message, true)));
    await eventInfinite.ready;
  }

  async function renderModules(force = false) {
    const state = await request("/api/admin/core/modules" + (force ? "?force=1" : ""));
    if (destroyed || current !== "modules") return;

    const statusColor = status =>
      ({
        healthy: "success",
        degraded: "danger",
        disabled: "secondary"
      })[status] || "secondary";
    const statusLabel = status =>
      ({
        healthy: App.t("frontend.core_platform.healthy"),
        degraded: App.t("frontend.core_platform.degraded"),
        disabled: App.t("frontend.core_platform.disabled")
      })[status] || status;
    const byId = new Map(state.items.map(item => [item.id, item]));
    const recoveryState = new Map((state.autoRecovery?.items || []).map(item => [item.moduleId, item]));
    const recoveryPolicy = new Map((state.autoRecovery?.safePolicies || []).map(item => [item.moduleId, item]));
    const recoveryLabel = value =>
      ({
        healthy: App.t("frontend.core_platform.ready"),
        observing: App.t("frontend.core_platform.observing"),
        blocked: App.t("frontend.core_platform.blocked_by_dependency"),
        cooldown: "Cooldown",
        recovering: App.t("frontend.core_platform.recovering"),
        circuit_open: App.t("frontend.core_platform.circuit_open")
      })[value] || value;
    const recoveryColor = value =>
      ({
        healthy: "success",
        observing: "warning",
        blocked: "secondary",
        cooldown: "info",
        recovering: "primary",
        circuit_open: "danger"
      })[value] || "secondary";
    const reasonLabel = reason => {
      if (!reason) return "";
      if (reason.startsWith("dependency:")) {
        const [, id, status] = reason.split(":");
        return App.t("frontend.core_platform.dependency_issue") + id + " (" + status + ")";
      }
      return (
        {
          database_disconnected: App.t("frontend.core_platform.mongodb_disconnected"),
          config_not_loaded: App.t("frontend.core_platform.config_not_loaded"),
          permissions_empty: App.t("frontend.core_platform.no_permission_grants"),
          no_job_handlers: App.t("frontend.core_platform.no_job_handlers"),
          migration_failed: App.t("frontend.core_platform.migration_failed"),
          migration_drift: App.t("frontend.core_platform.migration_checksum_drift"),
          storage_driver_unsupported: App.t("frontend.core_platform.storage_driver_is_not_supported"),
          storage_unavailable: App.t("frontend.core_platform.storage_unavailable"),
          retention_invalid: App.t("frontend.core_platform.invalid_retention_config"),
          realtime_not_initialized: App.t("frontend.core_platform.realtime_not_initialized"),
          disabled_by_config: App.t("frontend.core_platform.disabled_by_configuration"),
          smtp_not_configured: App.t("frontend.core_platform.smtp_is_not_configured"),
          addon_errors_present: App.t("frontend.core_platform.one_or_more_addons_report_errors"),
          addon_disabled: App.t("frontend.core_platform.addon_is_disabled"),
          core_incompatible: App.t("frontend.core_platform.incompatible_with_current_core"),
          addon_last_error: App.t("frontend.core_platform.addon_has_a_recorded_error"),
          health_check_failed: App.t("frontend.core_platform.health_check_failed"),
          circuit_open: App.t("frontend.core_platform.circuit_breaker_is_open")
        }[reason] || reason
      );
    };
    const detailText = details => {
      if (!details || typeof details !== "object") return "—";
      const preferred = [
        "enabled",
        "total",
        "failed",
        "drift",
        "pending",
        "handlers",
        "connections",
        "groups",
        "keys",
        "driver",
        "host",
        "port",
        "permissions",
        "native",
        "homepage",
        "lastError",
        "entries",
        "namespaces",
        "hitRate",
        "policies",
        "circuits"
      ];
      const entries = [];
      for (const key of preferred) {
        if (!Object.hasOwn(details, key) || details[key] === "" || details[key] == null) continue;
        entries.push(key + ": " + String(details[key]));
      }
      return entries.length ? entries.join(" · ") : "—";
    };

    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
    const meta = node("div");
    meta.append(
      node("div", App.t("frontend.core_platform.core_v") + state.coreVersion, "fw-bold text-gray-900"),
      node("div", App.t("frontend.core_platform.checked_at") + fmt(state.checkedAt), "text-muted fs-8")
    );
    const refresh = node("button", App.t("frontend.core_platform.recheck"), "btn btn-sm btn-light-primary");
    refresh.type = "button";
    refresh.addEventListener("click", async () => {
      refresh.disabled = true;
      try {
        cleanup();
        host.replaceChildren();
        await renderModules(true);
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        refresh.disabled = false;
      }
    });
    toolbar.append(meta, refresh);
    host.append(toolbar);

    host.append(
      summary([
        [App.t("frontend.core_platform.total_modules"), state.summary.total, "primary"],
        [App.t("frontend.core_platform.healthy"), state.summary.healthy, "success"],
        [
          App.t("frontend.core_platform.degraded"),
          state.summary.degraded,
          state.summary.degraded ? "danger" : "success"
        ],
        [App.t("frontend.core_platform.disabled"), state.summary.disabled, "secondary"]
      ])
    );

    const recovery = state.autoRecovery || {};
    const circuits = (recovery.items || []).filter(item => item.state === "circuit_open").length;
    const recovering = (recovery.items || []).filter(item => item.state === "recovering").length;
    host.append(
      node(
        "div",
        recovery.enabled
          ? App.t("frontend.core_platform.auto_recovery_is_enabled_only_low_risk_policies_may_run_automatic", {
              value: recovery.safePolicies?.length || 0,
              value2: recovery.failuresRequired || 0,
              value3: Math.round((recovery.cooldownSeconds || 0) / 60),
              value4: recovery.circuitOpenMinutes || 0,
              value5: recovery.maxFailuresInWindow || 0,
              recovering: recovering,
              circuits: circuits
            })
          : App.t("frontend.core_platform.auto_recovery_is_disabled_module_registry_still_monitors_health_b"),
        circuits ? "alert alert-light-danger mb-6" : "alert alert-light-info mb-6"
      )
    );

    if (state.summary.criticalDegraded) {
      host.append(
        node(
          "div",
          App.t("frontend.core_platform.critical_core_module_s_are_degraded_inspect_dependency_reason_bef", {
            criticalDegraded: state.summary.criticalDegraded
          }),
          "alert alert-light-danger mb-6"
        )
      );
    } else {
      host.append(
        node(
          "div",
          App.t("frontend.core_platform.the_registry_never_restarts_disables_modules_auto_recovery_may_ca"),
          "alert alert-light-primary mb-6"
        )
      );
    }

    const shell = tableShell([
      App.t("frontend.core_platform.module"),
      App.t("frontend.core_platform.type"),
      App.t("login_security.state"),
      App.t("frontend.core_platform.version"),
      App.t("frontend.core_platform.dependencies"),
      App.t("frontend.core_platform.dependents"),
      "Auto-Recovery",
      App.t("login_security.details")
    ]);

    const renderRow = item => {
      const tr = node("tr");
      const identity = node("td");
      const nameLine = node("div", "", "d-flex align-items-center flex-wrap gap-2");
      nameLine.append(node("span", item.name, "fw-bold text-gray-900"));
      if (item.critical) nameLine.append(badge(App.t("frontend.core_platform.critical"), "danger"));
      identity.append(nameLine, node("code", item.id, "fs-8 text-muted"));
      tr.append(identity);

      const typeCell = node("td");
      typeCell.append(badge(item.type === "addon" ? "Addon" : "Core", item.type === "addon" ? "info" : "primary"));
      tr.append(typeCell);

      const stateCell = node("td");
      stateCell.append(badge(statusLabel(item.status), statusColor(item.status)));
      if (item.reason) stateCell.append(node("div", reasonLabel(item.reason), "fs-8 text-muted mt-1"));
      tr.append(stateCell);

      const versionCell = node("td");
      versionCell.append(node("div", item.version || "—", "fw-semibold font-monospace fs-7"));
      if (item.coreRange) {
        versionCell.append(
          node(
            "div",
            "core " + item.coreRange + (item.compatible === false ? " · incompatible" : ""),
            item.compatible === false ? "text-danger fs-8" : "text-muted fs-8"
          )
        );
      }
      tr.append(versionCell);

      const dependencies = node("td");
      if (item.dependencies?.length) {
        const wrap = node("div", "", "d-flex flex-wrap gap-1");
        for (const id of item.dependencies) {
          const dependency = byId.get(id);
          wrap.append(badge(id, dependency ? statusColor(dependency.status) : "warning"));
        }
        dependencies.append(wrap);
      } else dependencies.append("—");
      tr.append(dependencies);

      const dependents = node("td");
      if (item.dependents?.length) {
        dependents.append(
          badge(String(item.dependents.length), "info"),
          node(
            "div",
            item.dependents.slice(0, 4).join(", ") + (item.dependents.length > 4 ? "…" : ""),
            "text-muted fs-8 mt-1 text-break"
          )
        );
      } else dependents.append("—");
      tr.append(dependents);

      const recoveryCell = node("td");
      const policy = recoveryPolicy.get(item.id);
      const recoveryItem = recoveryState.get(item.id);
      if (!policy) {
        recoveryCell.append(node("span", App.t("frontend.core_platform.manual_only"), "text-muted fs-8"));
      } else {
        recoveryCell.append(
          badge(
            recoveryItem ? recoveryLabel(recoveryItem.state) : App.t("frontend.core_platform.ready"),
            recoveryItem ? recoveryColor(recoveryItem.state) : "success"
          )
        );
        recoveryCell.append(node("div", policy.tool, "font-monospace text-muted fs-8 mt-1"));
        if (recoveryItem?.circuitOpenUntil)
          recoveryCell.append(
            node(
              "div",
              App.t("frontend.core_platform.open_until") + fmt(recoveryItem.circuitOpenUntil),
              "text-danger fs-8 mt-1"
            )
          );
      }
      tr.append(recoveryCell);

      const details = node("td", detailText(item.details), "text-muted fs-8");
      tr.append(details);
      return tr;
    };

    host.append(shell.wrap);
    const pager = App.ui.snapshotTable({
      tableId: "admin.core-modules",
      target: shell.body,
      items: state.items,
      searchText: item =>
        [item.name, item.id, item.version, statusLabel(item.status), reasonLabel(item.reason)].join(" "),
      isActive: () => !destroyed && current === "modules",
      append: (rows, { target }) => target.append(...rows.map(renderRow))
    });
    own("modules", () => pager.destroy());
    await pager.ready;
  }

  async function renderCache() {
    const generation = storageGeneration;
    const isActive = () => !destroyed && current === "cache" && generation === storageGeneration && host.isConnected;
    const state = await request("/api/admin/core/cache");
    if (!isActive()) return;

    const ttl = value => {
      const ms = Number(value) || 0;
      if (!ms) return App.t("frontend.core_platform.no_expiry");
      if (ms < 1000) return ms + " ms";
      if (ms < 60000) return Math.round(ms / 1000) + "s";
      if (ms < 3600000) return Math.round(ms / 60000) + "m";
      return Math.round((ms / 3600000) * 10) / 10 + "h";
    };

    const redis = state.distributed || {};
    const driverLabel =
      state.driver === "redis"
        ? state.fallback
          ? App.t("frontend.core_platform.redis_memory_fallback")
          : App.t("frontend.core_platform.redis_shared_cache")
        : App.t("frontend.core_platform.local_memory");
    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
    const info = node("div");
    info.append(node("h3", App.t("frontend.core_platform.cache_groups"), "fs-4 fw-bold mb-0"));
    toolbar.append(info);

    if (has("cache.write")) {
      const rebuildAll = node("button", App.t("frontend.core_platform.rebuild_all"), "btn btn-sm btn-primary");
      rebuildAll.type = "button";
      rebuildAll.addEventListener("click", async () => {
        if (rebuildAll.disabled || !isActive()) return;
        rebuildAll.disabled = true;
        try {
          if (!(await App.confirm(App.t("frontend.core_platform.clear_and_rebuild_all_core_caches"))) || !isActive())
            return;
          const result = await request("/api/admin/core/cache/rebuild", { method: "POST", body: {} });
          App.toast(
            App.t("frontend.core_platform.cache_groups_reloaded", { count: result.result?.reloaded?.length || 0 })
          );
          if (isActive()) await show("cache");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          rebuildAll.disabled = false;
        }
      });
      toolbar.append(rebuildAll);
    }
    host.append(toolbar);

    host.append(
      summary([
        [App.t("frontend.core_platform.driver"), driverLabel, "primary"],
        [
          "Redis",
          redis.configured
            ? redis.connected
              ? App.t("frontend.core_platform.cc4_online")
              : App.t("frontend.core_platform.memory_fallback")
            : App.t("activity.disabled"),
          redis.connected ? "success" : redis.configured ? "warning" : "secondary"
        ],
        [App.t("frontend.core_platform.l1_entries"), state.totalEntries, "info"],
        [
          App.t("frontend.core_platform.l1_hit_rate"),
          state.hitRate == null ? "—" : state.hitRate + "%",
          state.hitRate == null || state.hitRate >= 50 ? "success" : "warning"
        ]
      ])
    );

    const cacheNote = redis.configured
      ? App.t("frontend.core_platform.redis_l2_hit_miss_writes_invalidations_latency_ms_there_are_l1_na", {
          value: redis.hits || 0,
          value2: redis.misses || 0,
          value3: redis.writes || 0,
          value4: redis.invalidations || 0,
          value5: redis.latencyMs ?? "—",
          namespaces: state.namespaces
        })
      : App.t("frontend.core_platform.using_memory_only_with_namespaces_enable_cache_driver_redis_to_sh", {
          namespaces: state.namespaces
        });
    host.append(node("div", cacheNote, "alert alert-light-primary mb-6"));

    const shell = tableShell([
      App.t("frontend.core_platform.cache_group"),
      App.t("frontend.core_platform.entries"),
      "TTL",
      App.t("frontend.core_platform.limit"),
      App.t("frontend.core_platform.hits_misses"),
      App.t("frontend.core_platform.hit_rate"),
      App.t("frontend.core_platform.evict_expire"),
      App.t("login_security.actions")
    ]);

    const renderRow = item => {
      const tr = node("tr");
      tr.append(
        node("td", item.namespace, "fw-bold font-monospace"),
        node("td", String(item.entries)),
        node("td", ttl(item.ttlMs), "text-nowrap"),
        node("td", String(item.maxEntries)),
        node("td", item.hits + " / " + item.misses, "text-nowrap"),
        node("td", item.hitRate == null ? "—" : item.hitRate + "%"),
        node("td", item.evictions + " / " + item.expirations, "text-nowrap")
      );
      const actions = node("td");
      if (has("cache.write")) {
        actions.append(
          App.actionMenu(
            [
              {
                label: App.t("frontend.core_platform.rebuild_namespace"),
                action: async () => {
                  if (rebuildingGroups.has(item.namespace) || !isActive()) return;
                  rebuildingGroups.add(item.namespace);
                  try {
                    const result = await request("/api/admin/core/cache/rebuild", {
                      method: "POST",
                      body: { namespace: item.namespace }
                    });
                    App.toast(
                      result.result?.reloaded
                        ? App.t("frontend.core_platform.cache_cleared_and_reloaded")
                        : App.t("frontend.core_platform.cache_cleared_it_will_refill_on_demand")
                    );
                    if (isActive()) await show("cache");
                  } catch (error) {
                    App.toast(error.message, true);
                  } finally {
                    rebuildingGroups.delete(item.namespace);
                  }
                }
              }
            ],
            { label: App.t("login_security.actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      return tr;
    };

    const rebuildingGroups = new Set();
    host.append(shell.wrap);
    const pager = App.ui.snapshotTable({
      tableId: "admin.core-cache-namespaces",
      target: shell.body,
      items: state.items || [],
      searchText: item => item.namespace,
      isActive,
      append: (items, { target }) => target.append(...items.map(renderRow))
    });
    let stopMonitor, stopInspector;
    own("cache", () => {
      pager.destroy();
      stopMonitor?.();
      stopInspector?.();
    });
    await Promise.all([
      loadScript("/api/admin/assets/js/admin-cache-monitor.js"),
      loadScript("/api/admin/assets/js/admin-operations-tools.js")
    ]);
    if (isActive()) {
      stopMonitor = window.renderAdminCacheMonitor(host, vi, isActive);
      const inspectHost = node("div");
      host.append(inspectHost);
      stopInspector = await window.renderAdminOperationsTool(inspectHost, {
        kind: "redis",
        has,
        isAdmin: root?.dataset.adminRole === "admin",
        alive: isActive
      });
      if (!isActive()) stopInspector?.();
    }
  }

  async function renderRepair() {
    await loadScript("/api/admin/assets/js/repair-center.js");
    own("repair", await window.renderRepairCenter(host, { has, fmt, alive: () => !destroyed && current === "repair" }));
  }

  async function renderStorage() {
    const generation = storageGeneration;
    const isActive = () => !destroyed && current === "storage" && generation === storageGeneration;
    const pagers = new Map();
    function mountStorageTable(tableId, target, options) {
      pagers.get(tableId)?.destroy();
      pagers.set(tableId, App.ui.snapshotTable({ tableId, target, isActive, ...options }));
    }
    let filePager;
    let fileScope = 0;
    const settings = await request("/api/admin/core/storage/settings");
    const state = await request("/api/admin/core/storage").catch(e => {
      App.toast(e.message, true);
      return { driver: settings.driver, files: "—", bytes: null, namespaces: [] };
    });
    if (destroyed || current !== "storage" || generation !== storageGeneration) return;

    host.append(
      summary([
        [App.t("frontend.core_platform.storage_driver"), state.driver, "primary"],
        [App.t("frontend.core_platform.total_files"), state.files, "info"],
        [App.t("frontend.core_platform.upload_size"), bytes(state.bytes), "success"],
        [
          App.t("frontend.core_platform.disk_used"),
          state.disk?.usedPercent == null ? "—" : state.disk.usedPercent + "%",
          state.disk?.usedPercent >= 90 ? "danger" : state.disk?.usedPercent >= 80 ? "warning" : "success"
        ]
      ])
    );

    const form = node("form", "", "card mb-6");
    const body = node("div", "", "card-body");
    body.append(node("h3", App.t("frontend.core_platform.object_storage_s3_r2_minio"), "fs-4 mb-5"));
    body.append(
      node(
        "p",
        App.t("frontend.core_platform.copy_retains_local_files_and_verifies_checksums_s3_keeps_uploads_"),
        "text-muted text-break"
      )
    );
    const grid = node("div", "", "row g-5");
    const inputs = {};
    for (const [field, label] of [
      ["driver", "Driver"],
      ["endpoint", "Endpoint"],
      ["region", "Region"],
      ["bucket", "Bucket"],
      ["prefix", "Prefix"],
      ["accessKey", App.t("frontend.core_platform.access_key")],
      ["secretKey", App.t("frontend.core_platform.secret_key")]
    ]) {
      const wrap = node("div", "", "col-12 col-lg-6"),
        labelEl = node("label", label, "form-label fw-semibold");
      const input = node(field === "driver" ? "select" : "input", "", "form-control");
      input.id = "storage-setting-" + field;
      labelEl.htmlFor = input.id;
      input.dataset.storageSetting = field;
      if (field === "driver")
        for (const name of ["local", "s3"]) {
          const option = node("option", name);
          option.value = name;
          input.append(option);
        }
      else {
        input.type = ["accessKey", "secretKey"].includes(field) ? "password" : "text";
        if (input.type === "password") {
          input.autocomplete = "new-password";
          input.placeholder = settings[field + "Configured"]
            ? App.t("frontend.core_platform.configured_blank_keeps_existing")
            : "";
        }
      }
      input.value = settings[field] || "";
      input.disabled = !has("storage.write");
      inputs[field] = input;
      wrap.append(labelEl, input);
      grid.append(wrap);
    }
    body.append(grid);
    const actions = node("div", "", "d-flex flex-wrap gap-3 mt-6");
    const save = node("button", App.t("frontend.addon_manager.save_settings"), "btn btn-sm btn-primary");
    save.type = "submit";
    save.dataset.storageSave = "1";
    save.disabled = !has("storage.write");
    actions.append(save);
    if (has("storage.write"))
      actions.append(
        App.actionMenu(
          [
            {
              label: App.t("frontend.core_platform.test_read_write_delete"),
              action: async () => {
                try {
                  await request("/api/admin/core/storage/test", { method: "POST", body: {} });
                  App.toast(App.t("frontend.core_platform.connection_and_read_write_delete_passed"));
                } catch (e) {
                  App.toast(e.message, true);
                }
              }
            },
            {
              label: App.t("frontend.core_platform.preview_and_copy_local"),
              action: async () => {
                try {
                  const preview = await request("/api/admin/core/storage/copy-preview");
                  if (
                    !(await App.confirm(
                      App.t("frontend.core_platform.copy") +
                        preview.files +
                        App.t("frontend.core_platform.files_retain_local_do_not_overwrite_conflicts")
                    ))
                  )
                    return;
                  const job = await request("/api/admin/core/storage/copy", {
                    method: "POST",
                    body: { version: preview.version }
                  });
                  App.toast(
                    App.t("frontend.core_platform.copy_queued_track_it_in_background_queue_system_tasks_id") + job._id
                  );
                } catch (e) {
                  App.toast(e.message, true);
                }
              }
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
    body.append(actions);
    form.append(body);
    host.append(form);
    form.dataset.editModal = "admin.edit";
    let dirty = false;
    form.addEventListener("input", () => {
      dirty = true;
    });
    form.addEventListener("change", () => {
      dirty = true;
    });
    const refreshStorage = () => {
      if (!destroyed && current === "storage") {
        if (dirty) refreshLifecycle().catch(e => App.toast(e.message, true));
        else if (!has("storage.write") || !save.disabled) show("storage");
      }
    };
    App.socket?.on("core:storage", refreshStorage);
    App.socket?.on("connect", refreshStorage);
    activeCleanup = () => {
      filePager?.destroy();
      for (const pager of pagers.values()) pager.destroy();
      App.socket?.off("core:storage", refreshStorage);
      App.socket?.off("connect", refreshStorage);
    };
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!has("storage.write")) return;
      if (
        inputs.driver.value !== settings.driver &&
        !(await App.confirm(App.t("frontend.core_platform.change_storage_driver_connection_checks_run_before_saving")))
      )
        return;
      save.disabled = true;
      try {
        await request("/api/admin/core/storage/settings", {
          method: "PUT",
          body: {
            version: settings.version,
            ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]))
          }
        });
        App.toast(App.t("frontend.core_platform.storage_saved"));
        await show("storage");
      } catch (e) {
        App.toast(e.message, true);
        save.disabled = false;
      } finally {
        inputs.accessKey.value = "";
        inputs.secretKey.value = "";
      }
    });

    const lifecycleHost = node("div", "", "mb-6");
    lifecycleHost.dataset.storageLifecycle = "1";
    host.append(lifecycleHost);
    const lifecycleLabels = {
      scan: "frontend.core_platform.lifecycle_scan",
      migration: "frontend.core_platform.lifecycle_migration",
      purge: "frontend.core_platform.lifecycle_purge",
      public_media: "frontend.core_platform.lifecycle_public_media",
      private_files: "frontend.core_platform.lifecycle_private_files",
      addon_data: "frontend.core_platform.lifecycle_addon_data",
      custom_assets: "frontend.core_platform.lifecycle_custom_assets",
      local: "frontend.core_platform.lifecycle_local",
      shared: "frontend.core_platform.lifecycle_shared",
      shared_asserted: "frontend.core_platform.lifecycle_shared_asserted",
      blocked: "frontend.core_platform.lifecycle_blocked",
      draft: "frontend.core_platform.lifecycle_draft",
      running: "frontend.core_platform.lifecycle_running",
      failed: "frontend.core_platform.lifecycle_failed",
      scanned: "frontend.core_platform.lifecycle_scanned",
      copied: "frontend.core_platform.lifecycle_copied",
      committing: "frontend.core_platform.lifecycle_committing",
      committed: "frontend.core_platform.lifecycle_committed",
      rolling_back: "frontend.core_platform.lifecycle_rolling_back",
      rolled_back: "frontend.core_platform.lifecycle_rolled_back",
      purged: "frontend.core_platform.lifecycle_purged"
    };
    const lifecycleLabel = value => (lifecycleLabels[value] ? App.t(lifecycleLabels[value]) : value);
    async function lifecycleRequest(path, body) {
      return request("/api/admin/core/storage/lifecycle" + path, { method: "POST", body });
    }
    async function refreshLifecycle() {
      const result = await request("/api/admin/core/storage/lifecycle");
      if (destroyed || current !== "storage" || generation !== storageGeneration) return;
      // Keep controls connected so realtime updates cannot close an open Bootstrap menu.
      const existingControls = lifecycleHost.querySelector("[data-lifecycle-controls]");
      const card = lifecycleHost.firstElementChild || node("div", "", "card");
      const body = card.firstElementChild || node("div", "", "card-body");
      if (!existingControls) {
        body.append(node("h3", App.t("frontend.core_platform.lifecycle_title"), "fs-4 mb-4"));
        body.append(node("p", App.t("frontend.core_platform.lifecycle_help"), "text-muted text-break"));
      }
      const classes = tableShell([
        App.t("frontend.core_platform.lifecycle_resource"),
        App.t("frontend.core_platform.storage_driver"),
        App.t("frontend.core_platform.status")
      ]);
      const classificationRow = item => {
        const tr = node("tr");
        tr.append(
          node("td", lifecycleLabel(item.id)),
          node("td", item.backend),
          node("td", lifecycleLabel(item.state))
        );
        return tr;
      };
      classes.wrap.dataset.lifecycleClasses = "1";
      const priorClasses = body.querySelector("[data-lifecycle-classes]");
      if (priorClasses) priorClasses.replaceWith(classes.wrap);
      else body.append(classes.wrap);
      const controls = [
        {
          label: App.t("frontend.core_platform.lifecycle_refresh"),
          action: () => refreshLifecycle().catch(e => App.toast(e.message, true))
        }
      ];
      async function createPlan(kind) {
        try {
          const target = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
          if (kind === "migration" && !(await App.confirm(App.t("frontend.core_platform.lifecycle_prepare_confirm"))))
            return;
          const plan = await lifecycleRequest(kind === "purge" ? "/purge-preview" : "/plans", {
            kind,
            version: settings.version,
            ...(kind === "migration" ? { target } : {})
          });
          if (kind === "scan") await lifecycleRequest("/" + plan.id + "/run", {});
          if (kind === "migration") {
            inputs.accessKey.value = "";
            inputs.secretKey.value = "";
          }
          App.toast(App.t("frontend.core_platform.lifecycle_created", { id: plan.id }));
          await refreshLifecycle();
        } catch (e) {
          App.toast(e.message, true);
        }
      }
      if (has("storage.write"))
        controls.push(
          { label: App.t("frontend.core_platform.lifecycle_scan"), action: () => createPlan("scan") },
          { label: App.t("frontend.core_platform.lifecycle_prepare"), action: () => createPlan("migration") },
          { label: App.t("frontend.core_platform.lifecycle_purge_preview"), action: () => createPlan("purge") }
        );
      const controlMenu = existingControls || App.actionMenu(controls, { label: App.t("login_security.actions") });
      controlMenu.dataset.lifecycleControls = "1";
      if (!existingControls) {
        // Keep actions above the classification table: large tables previously
        // pushed the dropdown below the viewport, where overlays could intercept clicks.
        controlMenu.classList.add("mb-4");
        body.insertBefore(controlMenu, classes.wrap);
      }
      const plans = tableShell([
        App.t("frontend.core_platform.lifecycle_manifest"),
        App.t("frontend.core_platform.status"),
        App.t("frontend.core_platform.files"),
        App.t("frontend.core_platform.lifecycle_progress"),
        App.t("login_security.actions")
      ]);
      const planRow = plan => {
        const tr = node("tr"),
          info = node("td", "", "text-break");
        info.append(node("div", lifecycleLabel(plan.kind), "fw-bold"), node("div", plan.id, "fs-7 font-monospace"));
        info.append(node("div", plan.manifestHash || "—", "fs-8 font-monospace"));
        info.append(node("div", App.t("frontend.core_platform.lifecycle_counts", plan.counts), "fs-7 text-muted"));
        if (plan.target)
          info.append(
            node(
              "div",
              plan.target.driver + " · " + (plan.target.bucket || "") + " · " + (plan.target.prefix || ""),
              "fs-7"
            )
          );
        const status = node("td", lifecycleLabel(plan.status));
        if (plan.error) status.append(node("div", App.t(plan.error), "fs-7 text-danger"));
        tr.append(
          info,
          status,
          node("td", String(plan.files) + " · " + bytes(plan.bytes)),
          node("td", String(plan.verified) + "/" + plan.files)
        );
        const actions = node("td"),
          menu = [];
        async function act(operation) {
          try {
            let confirmation = "",
              manifestHash = "";
            if (operation !== "run" || plan.kind === "purge") {
              const value = await App.prompt(App.t("frontend.core_platform.lifecycle_confirm_id", { id: plan.id }), "");
              if (value == null) return;
              if (value !== plan.id) {
                App.toast(App.t("storage.confirm_manifest"), true);
                return;
              }
              confirmation = plan.id;
              manifestHash = plan.manifestHash;
            }
            await lifecycleRequest("/" + plan.id + "/" + operation, { confirmation, manifestHash });
            App.toast(App.t("frontend.core_platform.lifecycle_accepted"));
            if (operation === "commit" || operation === "rollback") await show("storage");
            else await refreshLifecycle();
          } catch (e) {
            App.toast(e.message, true);
          }
        }
        if (has("storage.write")) {
          if (["draft", "failed", "running"].includes(plan.status))
            menu.push({
              label: App.t(
                plan.kind === "purge"
                  ? "frontend.core_platform.lifecycle_delete"
                  : "frontend.core_platform.lifecycle_run"
              ),
              action: () => act("run")
            });
          if (["copied", "committing"].includes(plan.status))
            menu.push({
              label: App.t("frontend.core_platform.lifecycle_commit"),
              action: () => act("commit")
            });
          if (["committed", "rolling_back"].includes(plan.status))
            menu.push({
              label: App.t("frontend.core_platform.lifecycle_rollback"),
              action: () => act("rollback")
            });
        }
        if (menu.length) actions.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
        else actions.textContent = "—";
        tr.append(actions);
        return tr;
      };
      plans.wrap.dataset.lifecyclePlans = "1";
      const priorPlans = body.querySelector("[data-lifecycle-plans]");
      if (priorPlans) priorPlans.replaceWith(plans.wrap);
      else body.append(plans.wrap);
      if (!body.parentNode) card.append(body);
      if (!card.parentNode) lifecycleHost.append(card);
      mountStorageTable("admin.storage-classes", classes.body, {
        items: result.classifications,
        searchText: item => [lifecycleLabel(item.id), lifecycleLabel(item.state)].join(" "),
        append: (items, { target }) => target.append(...items.map(classificationRow))
      });
      mountStorageTable("admin.storage-plans", plans.body, {
        items: result.items,
        searchText: plan =>
          [plan.id, lifecycleLabel(plan.kind), lifecycleLabel(plan.status), plan.manifestHash].join(" "),
        append: (items, { target }) => target.append(...items.map(planRow))
      });
    }
    await refreshLifecycle();
    if (!isActive()) return;

    const namespaceShell = tableShell([
      App.t("frontend.core_platform.namespace"),
      App.t("frontend.core_platform.files"),
      App.t("frontend.core_platform.size"),
      App.t("frontend.core_platform.share"),
      App.t("login_security.actions")
    ]);
    host.append(namespaceShell.wrap);

    const detailsHost = node("div", "", "mt-6");
    host.append(detailsHost);

    async function showFiles(namespace) {
      const scope = ++fileScope;
      const live = () => isActive() && scope === fileScope;
      filePager?.destroy();
      detailsHost.replaceChildren();
      const remote = settings.driver === "s3";
      const result = remote
        ? await request("/api/admin/core/storage/files?" + new URLSearchParams({ namespace, limit: 100 }))
        : null;
      if (!live()) return;
      const card = node("div", "", "card border border-gray-200");
      const body = node("div", "", "card-body p-5");
      body.append(node("h3", App.t("frontend.core_platform.files_in") + namespace, "fs-4 fw-bold mb-4"));
      if (remote)
        body.append(
          node(
            "div",
            App.t("frontend.core_platform.up_to_100_files_are_shown_deletion_remains_in_the_owning_module_t"),
            "text-muted fs-7 mb-4"
          )
        );
      const shell = tableShell([
        App.t("frontend.core_platform.file"),
        App.t("frontend.core_platform.size"),
        App.t("frontend.core_platform.modified"),
        "URL"
      ]);
      const renderRow = item => {
        const tr = node("tr");
        tr.append(
          node("td", item.name, "fw-semibold text-break"),
          node("td", bytes(item.bytes)),
          node("td", fmt(item.modifiedAt), "text-nowrap")
        );
        const urlCell = node("td");
        const link = node("a", item.url, "link-primary text-break fs-7");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        urlCell.append(link);
        tr.append(urlCell);
        return tr;
      };
      body.append(shell.wrap);
      card.append(body);
      detailsHost.append(card);
      const options = {
        target: shell.body,
        isActive: live,
        append: (items, { target }) => target.append(...items.map(renderRow)),
        emptyLabel: App.t("frontend.core_platform.this_namespace_has_no_files")
      };
      filePager = remote
        ? App.ui.snapshotTable({
            ...options,
            tableId: "admin.storage-provider-files",
            items: result.items,
            searchText: item => item.name
          })
        : App.ui.dataTable({
            ...options,
            tableId: "admin.storage-local-files",
            mode: "page",
            search: true,
            fetchPage: ({ page, limit, query, signal, numbered }) =>
              request(
                "/api/admin/core/storage/files?" +
                  new URLSearchParams({
                    namespace,
                    browse: "1",
                    limit,
                    ...query,
                    ...(numbered ? { page } : { cursor: (page - 1) * limit })
                  }),
                { signal }
              )
          });
    }

    const namespaceRow = item => {
      const tr = node("tr");
      const share = state.bytes ? Math.round((item.bytes / state.bytes) * 1000) / 10 : 0;
      tr.append(
        node("td", item.namespace, "fw-bold font-monospace"),
        node("td", String(item.files)),
        node("td", bytes(item.bytes)),
        node("td", share + "%")
      );
      const actions = node("td");
      const open = node("button", App.t("frontend.core_platform.view_files"), "btn btn-sm btn-light-primary");
      open.type = "button";
      open.addEventListener("click", () => showFiles(item.namespace).catch(error => App.toast(error.message, true)));
      actions.append(open);
      tr.append(actions);
      return tr;
    };
    mountStorageTable("admin.storage-namespaces", namespaceShell.body, {
      items: state.namespaces || [],
      searchText: item => item.namespace,
      append: (items, { target }) => target.append(...items.map(namespaceRow))
    });
  }

  async function renderRetention() {
    await loadScript("/api/admin/assets/js/retention-manager.js");
    own(
      "retention",
      await window.renderRetentionManager(host, { has, active: () => !destroyed && current === "retention" })
    );
  }

  async function renderMigrations() {
    const items = await request("/api/admin/core/migrations");
    if (destroyed || current !== "migrations") return;
    const pending = items.filter(item => item.status !== "applied").length;
    const failed = items.filter(item => ["failed", "interrupted"].includes(item.status)).length;
    const drift = items.filter(item => item.drift).length;
    host.append(
      summary([
        [App.t("frontend.core_platform.total_migrations"), items.length],
        [App.t("frontend.core_platform.pending"), pending, "warning"],
        [App.t("frontend.admin_updates.failed"), failed, "danger"],
        [App.t("frontend.core_platform.checksum_drift"), drift, drift ? "danger" : "success"]
      ])
    );

    if (has("migrations.write")) {
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 justify-content-end mb-5");
      const apply = node("button", App.t("frontend.core_platform.apply_pending_migrations"), "btn btn-sm btn-primary");
      const rollback = node(
        "button",
        App.t("frontend.core_platform.rollback_last_migration"),
        "btn btn-sm btn-light-danger"
      );
      toolbar.append(apply, rollback);
      host.append(toolbar);
      apply.addEventListener("click", async () => {
        try {
          await request("/api/admin/core/migrations/apply", { method: "POST", body: {} });
          App.toast(App.t("frontend.core_platform.migrations_applied"));
          await show("migrations");
        } catch (error) {
          App.toast(error.message, true);
        }
      });
      rollback.addEventListener("click", async () => {
        if (!(await App.confirm(App.t("frontend.core_platform.rollback_the_latest_applied_migration")))) return;
        try {
          const last = [...items]
            .filter(
              item =>
                item.status === "applied" ||
                (["failed", "interrupted"].includes(item.status) && item.direction === "down")
            )
            .sort((a, b) => b.id.localeCompare(a.id))[0];
          let confirmation = "";
          if (last && (!last.rollbackSafe || last.status !== "applied")) {
            const expected = (last.status === "applied" ? "ROLLBACK " : "RECOVER ") + last.id;
            confirmation = await App.prompt(
              App.t("frontend.core_platform.stop_workers_and_review_partial_effects_first_enter") + expected
            );
            if (confirmation !== expected) return;
          }
          await request("/api/admin/core/migrations/rollback-last", { method: "POST", body: { confirmation } });
          App.toast(App.t("frontend.core_platform.migration_rolled_back"));
          await show("migrations");
        } catch (error) {
          App.toast(error.message, true);
        }
      });
    }

    const shell = tableShell([
      "Migration",
      App.t("admin.description_label"),
      App.t("login_security.state"),
      App.t("frontend.core_platform.execution"),
      App.t("frontend.core_platform.checksum"),
      App.t("login_security.actions")
    ]);
    const renderRow = item => {
      const tr = node("tr");
      tr.append(node("td", item.id, "fw-bold font-monospace fs-7"), node("td", item.description || "—"));
      const state = node("td");
      state.append(
        badge(
          item.drift ? "drift" : item.status,
          item.drift
            ? "danger"
            : item.status === "applied"
              ? "success"
              : item.status === "failed"
                ? "danger"
                : "warning"
        )
      );
      if (item.error) state.append(node("div", item.error, "text-danger fs-8 mt-1"));
      state.append(node("div", item.compatibility || "unknown", "text-muted fs-8 mt-1"));
      if (item.workerId)
        state.append(node("div", item.workerId + " · " + (item.leaseUntil || ""), "text-muted fs-8 mt-1"));
      tr.append(
        state,
        node("td", item.executionMs ? item.executionMs + " ms" : "—"),
        node("td", item.checksum.slice(0, 12) + "…", "font-monospace fs-8")
      );
      const actions = node("td");
      if (
        has("migrations.write") &&
        !item.drift &&
        ["pending", "failed", "interrupted"].includes(item.status) &&
        item.direction !== "down"
      ) {
        const button = node("button", App.t("frontend.core_platform.apply"), "btn btn-sm btn-light-primary");
        button.addEventListener("click", async () => {
          try {
            let confirmation = "";
            if (item.status !== "pending" || item.compatibility !== "backward-compatible") {
              const expected = (item.status === "pending" ? "MIGRATE " : "RECOVER ") + item.id;
              confirmation = await App.prompt(
                App.t("frontend.core_platform.stop_workers_and_review_partial_effects_first_enter") + expected
              );
              if (confirmation !== expected) return;
            }
            await request("/api/admin/core/migrations/apply", { method: "POST", body: { id: item.id, confirmation } });
            App.toast(App.t("frontend.core_platform.migration_applied"));
            await show("migrations");
          } catch (error) {
            App.toast(error.message, true);
          }
        });
        actions.append(button);
      } else actions.append("—");
      tr.append(actions);
      return tr;
    };
    host.append(shell.wrap);
    const pager = App.ui.snapshotTable({
      tableId: "admin.core-migrations",
      target: shell.body,
      items: items,
      searchText: item => [item.id, item.description, item.status, item.compatibility].join(" "),
      isActive: () => !destroyed && current === "migrations",
      append: (rows, { target }) => target.append(...rows.map(renderRow))
    });
    own("migrations", () => pager.destroy());
    await pager.ready;
  }

  async function renderFeatures() {
    const items = await request("/api/admin/core/features");
    if (destroyed || current !== "features") return;
    host.append(
      summary([
        [App.t("frontend.core_platform.total_flags"), items.length],
        [App.t("frontend.addon_examples.enabled"), items.filter(item => item.enabled).length, "success"],
        [App.t("frontend.addon_manager.disabled"), items.filter(item => !item.enabled).length, "secondary"],
        [
          App.t("frontend.core_platform.partial_rollout"),
          items.filter(item => item.enabled && item.rollout < 100).length,
          "warning"
        ]
      ])
    );

    let editing = null;
    let editFn = null;
    if (has("features.write")) {
      const card = node("div", "", "card border border-gray-200 mb-6");
      const body = node("div", "", "card-body p-5");
      const form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      const key = input();
      key.required = true;
      key.placeholder = "new-profile-ui";
      const name = input();
      name.required = true;
      const description = document.createElement("textarea");
      description.className = "form-control";
      description.rows = 2;
      const rollout = input("number");
      rollout.min = "0";
      rollout.max = "100";
      rollout.value = "100";
      const enabled = input("checkbox");
      enabled.className = "form-check-input";
      const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-8");
      enabledWrap.append(
        enabled,
        node("span", App.t("frontend.core_platform.feature_enabled"), "form-check-label fw-semibold")
      );
      const roles = input();
      roles.placeholder = "admin, moderator, beta-tester";
      roles.dataset.uiTags = "csv";
      const users = document.createElement("textarea");
      users.className = "form-control";
      users.rows = 2;
      users.placeholder = App.t("frontend.core_platform.user_ids_separated_by_newline_or_comma");
      grid.append(
        field("Key", key),
        field(App.t("admin.name"), name),
        field(App.t("admin.description_label"), description, "col-12"),
        field(App.t("frontend.core_platform.rollout"), rollout, "col-md-4"),
        field(App.t("frontend.core_platform.allowed_roles"), roles, "col-md-8"),
        field(App.t("frontend.core_platform.explicit_users"), users, "col-12"),
        (() => {
          const col = node("div", "", "col-12");
          col.append(enabledWrap);
          return col;
        })()
      );
      form.append(grid);
      const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
      const cancel = node("button", App.t("frontend.core_platform.cancel_edit"), "btn btn-sm btn-light d-none");
      cancel.type = "button";
      const save = node("button", App.t("frontend.core_platform.save_flag"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(cancel, save);
      form.append(actions);
      body.append(form);
      card.append(body);
      host.append(card);

      const clear = () => {
        App.editors.close(form);
        editing = null;
        key.disabled = false;
        key.value = "";
        name.value = "";
        description.value = "";
        rollout.value = "100";
        roles.value = "";
        roles.dispatchEvent(new Event("change", { bubbles: true }));
        users.value = "";
        enabled.checked = false;
        cancel.classList.add("d-none");
        save.textContent = App.t("frontend.core_platform.save_flag");
      };
      editFn = item => {
        editing = item;
        key.value = item.key;
        key.disabled = true;
        name.value = item.name || "";
        description.value = item.description || "";
        rollout.value = String(item.rollout ?? 100);
        roles.value = (item.roles || []).join(", ");
        roles.dispatchEvent(new Event("change", { bubbles: true }));
        users.value = (item.users || []).join("\n");
        enabled.checked = item.enabled === true;
        cancel.classList.remove("d-none");
        save.textContent = App.t("frontend.core_platform.update_flag");
        App.editors.open(form, { record: true, title: App.t("admin.edit"), onClose: clear });
      };
      cancel.addEventListener("click", clear);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          const previous = editing;
          const flagKey = previous?.key || key.value.trim();
          const draft = {
            name: name.value.trim(),
            description: description.value.trim(),
            enabled: enabled.checked,
            rollout: Number(rollout.value),
            roles: roles.value
              .split(",")
              .map(value => value.trim())
              .filter(Boolean),
            users: users.value
              .split(/[\n,]+/)
              .map(value => value.trim())
              .filter(Boolean),
            expectedRevision: previous ? (previous.revision ?? 0) : null
          };
          const state = flag => (flag ? App.t(flag.enabled ? "activity.enabled" : "activity.disabled") : "—");
          const fraction = flag => (flag ? flag.rollout + "%" : "—");
          const targets = flag => (flag ? (flag.roles || []).join(", ") || App.t("admin.all") : "—");
          const review = [
            App.t("admin_roadmap.flag_review", { key: flagKey }),
            App.t("admin_roadmap.flag_review_rollout", {
              before: state(previous) + " · " + fraction(previous),
              after: state(draft) + " · " + fraction(draft)
            }),
            App.t("admin_roadmap.flag_review_roles", { before: targets(previous), after: targets(draft) }),
            App.t("admin_roadmap.flag_review_users", {
              before: previous?.users?.length ?? 0,
              after: new Set(draft.users).size
            })
          ].join("\n");
          if (!(await App.confirm(review)) || destroyed || current !== "features") return;
          await request("/api/admin/core/features/" + encodeURIComponent(flagKey), {
            method: "PUT",
            body: draft
          });
          App.toast(App.t("frontend.core_platform.feature_flag_saved"));
          await show("features");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });
    }

    const shell = tableShell([
      App.t("frontend.core_platform.feature"),
      App.t("login_security.state"),
      "Rollout",
      App.t("frontend.core_platform.roles"),
      App.t("addons.public_share_updated"),
      App.t("login_security.actions")
    ]);
    const renderRow = item => {
      const tr = node("tr");
      const identity = node("td");
      identity.append(
        node("div", item.name, "fw-bold"),
        node("code", item.key, "fs-8"),
        node("div", item.description || "", "text-muted fs-8 mt-1")
      );
      tr.append(identity);
      const rollout = node("button", App.t("admin_roadmap.flag_preview"), "btn btn-sm btn-light mt-2");
      rollout.type = "button";
      rollout.addEventListener("click", async () => {
        rollout.disabled = true;
        try {
          const user = has("users.read") ? await App.prompt(App.t("admin_roadmap.flag_account"), "") : "";
          if (user == null || destroyed || current !== "features") return;
          const result = await request(
            "/api/admin/core/features/" +
              encodeURIComponent(item.key) +
              "/preview?userId=" +
              encodeURIComponent(user.trim())
          );
          if (destroyed || current !== "features") return;
          identity.querySelector("[data-flag-preview]")?.remove();
          const output = node("div", "", "border rounded p-2 mt-2 text-break");
          output.dataset.flagPreview = "1";
          output.append(
            node(
              "div",
              App.t(result.enabled ? "activity.enabled" : "activity.disabled") + " · " + result.rollout + "%",
              "fw-semibold"
            )
          );
          if (result.release && result.openOnRelease !== null) {
            const link = node(
              "a",
              App.t("admin_roadmap.flag_release_incidents", { count: result.openOnRelease }),
              "link-primary"
            );
            link.href = "/admin?tab=core&coreTab=incidents&release=" + encodeURIComponent(result.release);
            output.append(link);
          }
          identity.append(output);
        } catch (error) {
          if (!destroyed) App.toast(error.message, true);
        } finally {
          rollout.disabled = false;
        }
      });
      identity.append(rollout);
      const status = node("td");
      status.append(
        badge(
          item.enabled ? App.t("activity.enabled") : App.t("activity.disabled"),
          item.enabled ? "success" : "secondary"
        )
      );
      tr.append(
        status,
        node("td", item.rollout + "%"),
        node("td", (item.roles || []).join(", ") || App.t("admin.all")),
        node("td", fmt(item.updatedAt))
      );
      const actions = node("td");
      if (has("features.write")) {
        actions.append(
          App.actionMenu(
            [
              { label: App.t("admin.edit"), action: () => editFn?.(item) },
              { divider: true },
              {
                label: App.t("admin.delete"),
                danger: true,
                action: async () => {
                  if (!(await App.confirm(App.t("frontend.core_platform.move_this_feature_flag_to_trash")))) return;
                  try {
                    await request("/api/admin/core/features/" + encodeURIComponent(item.key), { method: "DELETE" });
                    App.toast(App.t("frontend.core_platform.feature_flag_moved_to_trash"));
                    await show("features");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: App.t("login_security.actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      return tr;
    };
    host.append(shell.wrap);
    const pager = App.ui.snapshotTable({
      tableId: "admin.core-features",
      target: shell.body,
      items: items,
      searchText: item => [item.name, item.key, item.description, ...(item.roles || [])].join(" "),
      isActive: () => !destroyed && current === "features",
      append: (rows, { target }) => target.append(...rows.map(renderRow))
    });
    own("features", () => pager.destroy());
    await pager.ready;
  }

  async function renderIncidents() {
    const generation = storageGeneration;
    await Promise.all([
      loadScript("/api/admin/assets/js/log-formatter.js"),
      loadScript("/api/admin/assets/js/incident-center.js")
    ]);
    if (destroyed || current !== "incidents" || generation !== storageGeneration) return;
    let center;
    let searchTimer;
    const title = node("h2", App.t("frontend.core_platform.incidents"), "fs-3 mb-0");
    host.append(title);
    const toolbar = node("div", "", "d-flex flex-wrap align-items-end gap-3 mt-4 mb-5");
    const status = document.createElement("select");
    status.className = "form-select form-select-sm w-auto";
    for (const [value, label] of [
      ["", App.t("frontend.core_platform.all_statuses")],
      ["active", App.t("incidents_v2.status_active")],
      ["open", App.t("frontend.core_platform.open_2")],
      ["investigating", App.t("incidents_v2.status_investigating")],
      ["mitigating", App.t("incidents_v2.status_mitigating")],
      ["monitoring", App.t("incidents_v2.status_monitoring")],
      ["resolved", App.t("frontend.core_platform.resolved")],
      ["ignored", App.t("frontend.core_platform.ignored")]
    ]) {
      const option = node("option", label);
      option.value = value;
      status.append(option);
    }
    const severity = document.createElement("select");
    severity.className = "form-select form-select-sm w-auto";
    status.setAttribute("aria-label", App.t("login_security.state"));
    severity.setAttribute("aria-label", App.t("frontend.core_platform.severity"));
    for (const [value, label] of [
      ["", App.t("frontend.core_platform.all_severities")],
      ["critical", App.t("incidents_v2.severity_critical")],
      ["error", App.t("incidents_v2.severity_error")],
      ["warning", App.t("incidents_v2.severity_warning")]
    ]) {
      const option = node("option", label);
      option.value = value;
      severity.append(option);
    }
    const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    const search = input("search");
    search.placeholder = App.t("incidents_v2.search");
    search.setAttribute("aria-label", search.placeholder);
    search.className = "form-control form-control-sm w-200px";
    const extra = {};
    for (const key of ["host", "module", "code", "release", "from", "to"]) {
      const control = input(key === "from" || key === "to" ? "date" : "text");
      control.placeholder = App.t(`incidents_v2.${key}`);
      control.setAttribute("aria-label", control.placeholder);
      control.className = "form-control form-control-sm";
      extra[key] = control;
    }
    const assignment = node("select", "", "form-select form-select-sm w-auto");
    assignment.setAttribute("aria-label", App.t("incidents_v2.assignment_filter"));
    for (const [value, label] of [
      ["", App.t("incidents_v2.assignment_all")],
      ["mine", App.t("incidents_v2.assignment_mine")],
      ["unassigned", App.t("incidents_v2.assignment_unassigned")],
      ["overdue", App.t("incidents_v2.assignment_overdue")]
    ]) {
      const option = node("option", label);
      option.value = value;
      assignment.append(option);
    }
    toolbar.append(
      field(App.t("incidents_v2.assignment_filter"), assignment, "mw-100"),
      field(App.t("login_security.state"), status, "mw-100"),
      field(App.t("frontend.core_platform.severity"), severity, "mw-100"),
      search,
      refresh
    );
    const advanced = node("details", "", "mb-4");
    advanced.append(node("summary", App.t("incidents_v2.filters"), "text-primary"));
    const filterRow = node("div", "", "row g-3 mt-2");
    for (const [key, control] of Object.entries(extra))
      filterRow.append(field(App.t(`incidents_v2.${key}`), control, "col-6 col-lg-4"));
    advanced.append(filterRow);
    host.append(advanced);
    host.append(toolbar);
    const params = new URLSearchParams(location.search);
    const controls = { status, severity, assignment, q: search, ...extra };
    for (const [key, control] of Object.entries(controls)) {
      const value = history.state?.adminIncidentFilters?.[key] ?? params.get(key) ?? "";
      if (control.tagName !== "SELECT" || [...control.options].some(option => option.value === value))
        control.value = value;
    }
    advanced.open = Object.values(extra).some(control => control.value);
    const filters = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));

    const sort = node("select", "", "form-select form-select-sm w-auto");
    sort.setAttribute("aria-label", App.t("admin_roadmap.incident_sort"));
    for (const [value, label] of [
      ["", App.t("admin_roadmap.incident_recent")],
      ["recurrence", App.t("admin_roadmap.incident_most_recurring")],
      ["oldest", App.t("admin_roadmap.incident_oldest")]
    ]) {
      const option = node("option", label);
      option.value = value;
      sort.append(option);
    }
    sort.value = ["recurrence", "oldest"].includes(params.get("order")) ? params.get("order") : "";
    toolbar.append(field(App.t("admin_roadmap.incident_sort"), sort, "mw-100"));
    const summaryHost = node("div");
    host.append(summaryHost);

    const api = "/api/admin/core/incidents";
    const t = (key, vars) => App.t(["admin_roadmap", key].join("."), vars);
    const group = params.get("group") || "";
    const grouped = !group && params.get("view") !== "records";
    const writable = has("incidents.write");
    const controlsHost = node("div", "", "d-flex gap-2 flex-wrap align-items-center mb-3");
    const reviewHost = node("section", "", "mb-4");
    const view = node("a", t(grouped ? "view_records" : "view_groups"), "btn btn-sm btn-light");
    view.href = "/admin?tab=core&coreTab=incidents" + (grouped ? "&view=records" : "");
    controlsHost.append(view);
    if (has("system.read")) {
      const emailSettings = node("a", App.t("frontend.system.system_alert_email"), "btn btn-sm btn-light");
      emailSettings.href = "/admin?tab=logs#system-alert-email";
      controlsHost.append(emailSettings);
    }
    host.append(controlsHost, reviewHost);
    const saveFilters = node("button", t("save_filters"), "btn btn-sm btn-light");
    const useFilters = node("button", t("use_filters"), "btn btn-sm btn-light");
    controlsHost.append(saveFilters, useFilters);
    saveFilters.addEventListener("click", async () => {
      saveFilters.disabled = true;
      try {
        await request("/api/admin/core/operations/workspace", { method: "PUT", body: { incidentFilters: filters() } });
        if (!destroyed && current === "incidents") App.toast(t("filters_saved"));
      } catch (error) {
        if (!destroyed) App.toast(error.message, true);
      } finally {
        saveFilters.disabled = false;
      }
    });
    useFilters.addEventListener("click", async () => {
      useFilters.disabled = true;
      try {
        const saved = await request("/api/admin/core/operations/workspace");
        if (destroyed || current !== "incidents") return;
        const values = saved.incidentFilters || {};
        for (const [key, control] of Object.entries(controls)) control.value = values[key] || "";
        advanced.open = Object.values(extra).some(control => control.value);
        await filterChanged();
      } catch (error) {
        if (!destroyed) App.toast(error.message, true);
      } finally {
        useFilters.disabled = false;
      }
    });

    let selected = new Set(),
      allResults = false,
      visiblePage = [],
      total = 0;
    const statusTarget = node("select", "", "form-select form-select-sm w-auto");
    statusTarget.setAttribute("aria-label", t("bulk_status"));
    for (const value of ["investigating", "monitoring", "resolved", "ignored", "open"]) {
      const option = node("option", App.t(`incidents_v2.status_${value}`));
      option.value = value;
      statusTarget.append(option);
    }
    const selectPage = node("button", t("select_page"), "btn btn-sm btn-light");
    const selectAll = node("button", t("select_filtered"), "btn btn-sm btn-light");
    const clear = node("button", t("clear_selection"), "btn btn-sm btn-light");
    const apply = node("button", t("bulk_update"), "btn btn-sm btn-primary");
    apply.dataset.incidentBulk = "1";
    const counter = node("span", "", "text-muted");
    counter.setAttribute("role", "status");
    const proposal = node("button", t("group_preview"), "btn btn-sm btn-light-primary");
    proposal.dataset.incidentGrouping = "1";
    if (writable) {
      controlsHost.append(proposal, selectPage, selectAll, clear, statusTarget, apply, counter);
    }
    const syncSelection = () => {
      const count = allResults ? total : selected.size;
      counter.textContent = t("selected_count", { count });
      apply.disabled = !count;
      clear.disabled = !count;
      selectPage.disabled = !visiblePage.length;
      selectAll.disabled = !total;
      for (const check of shell.body.querySelectorAll("[data-incident-select]"))
        check.checked = allResults || selected.has(check.value);
    };
    const clearSelection = () => {
      selected.clear();
      allResults = false;
      syncSelection();
    };
    selectPage.addEventListener("click", () => {
      allResults = false;
      visiblePage.forEach(id => selected.add(id));
      syncSelection();
    });
    selectAll.addEventListener("click", () => {
      allResults = true;
      syncSelection();
    });
    clear.addEventListener("click", clearSelection);
    apply.addEventListener("click", async () => {
      apply.disabled = true;
      try {
        const note = await App.prompt(t("bulk_note"), "");
        if (typeof note !== "string" || destroyed || current !== "incidents") return;
        const data = await request(api + "/bulk/preview", {
          method: "POST",
          body: {
            ids: [...selected],
            all: allResults,
            filters: { ...filters(), group },
            status: statusTarget.value,
            note
          }
        });
        const statusLabel = App.t(`incidents_v2.status_${data.status}`);
        if (
          !(await App.confirm(t("bulk_confirm", { count: data.total, status: statusLabel }))) ||
          !(await App.ensureRecentAuth()) ||
          destroyed ||
          current !== "incidents"
        )
          return;
        const result = await request(api + "/bulk/" + data.id + "/apply", { method: "POST" });
        App.toast(t("bulk_result", result));
        clearSelection();
        await reload();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        if (!destroyed && current === "incidents") syncSelection();
      }
    });
    proposal.addEventListener("click", async () => {
      proposal.disabled = true;
      const scope = { ...filters(), group };
      try {
        const result = await request(api + "/grouping/preview", { method: "POST", body: { filters: scope } });
        if (destroyed || current !== "incidents") return;
        reviewHost.replaceChildren(node("h3", t("group_preview"), "fs-5 mt-4"));
        if (!result.groups.length) reviewHost.append(node("p", t("group_empty", { count: result.scanned })));
        for (const item of result.groups) {
          const detail = node("details", "", "border rounded p-3 my-2");
          const label =
            center.displayTitle(item.members[0] || item) +
            " · " +
            t("group_counts", { records: item.records, count: item.count });
          detail.append(node("summary", label, "fw-semibold text-break"));
          const list = node("ul", "", "list-unstyled mt-2 overflow-auto");
          list.style.maxHeight = "12rem";
          for (const member of item.members) {
            const line = node("li", "", "text-break");
            const link = node("a", center.displayTitle(member), "link-primary");
            link.href = "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(member._id);
            line.append(
              link,
              node(
                "span",
                " · " +
                  [
                    member.summaryText,
                    member.host,
                    member.releaseSha?.slice(0, 12),
                    fmt(member.firstSeenAt),
                    fmt(member.lastSeenAt)
                  ]
                    .filter(Boolean)
                    .join(" · ")
              )
            );
            list.append(line);
          }
          const approve = node("button", t("group_approve"), "btn btn-sm btn-primary");
          approve.addEventListener("click", async () => {
            approve.disabled = true;
            try {
              if (
                !(await App.confirm(t("group_confirm", { count: item.records }))) ||
                !(await App.ensureRecentAuth()) ||
                destroyed ||
                current !== "incidents"
              )
                return;
              await request(api + "/grouping/approve", {
                method: "POST",
                body: { filters: scope, key: item.key, revision: item.revision }
              });
              detail.remove();
              App.toast(t("group_done"));
              await reload();
            } catch (error) {
              App.toast(error.message, true);
            } finally {
              approve.disabled = false;
            }
          });
          detail.append(list, approve);
          reviewHost.append(detail);
        }
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        proposal.disabled = false;
      }
    });

    const shell = tableShell([
      App.t("frontend.core_platform.incident"),
      App.t("frontend.core_platform.severity"),
      App.t("login_security.state"),
      App.t("frontend.core_platform.count"),
      App.t("frontend.core_platform.last_seen"),
      App.t("login_security.details"),
      App.t("login_security.actions")
    ]);
    shell.table.dataset.ui3CoreIncidents = "1";
    host.append(shell.wrap);

    const color = value => ({ critical: "danger", error: "warning", warning: "info" })[value] || "secondary";

    const add = (item, target) => {
      const tr = node("tr");
      tr.dataset.incidentId = item._id;
      const focusIncident = new URLSearchParams(location.search).get("focus");
      if (focusIncident && item._id === focusIncident) tr.classList.add("table-active");
      const title = node("td");
      const titleText = center.displayTitle(item);
      if (writable && !item.groupKey) {
        const check = node("input");
        check.type = "checkbox";
        check.className = "form-check-input me-2";
        check.value = item._id;
        check.dataset.incidentSelect = "1";
        check.setAttribute("aria-label", t("select_incident") + " " + titleText);
        check.addEventListener("change", () => {
          if (allResults) return syncSelection();
          if (check.checked) selected.add(item._id);
          else selected.delete(item._id);
          syncSelection();
        });
        title.append(check);
      }
      const titleButton = node("button", titleText, "btn btn-link p-0 fw-bold text-break text-start");
      titleButton.addEventListener("click", () =>
        center.open(item._id, titleButton).catch(error => App.toast(error.message, true))
      );
      title.append(titleButton);
      if (item.summaryText) title.append(node("small", item.summaryText, "d-block text-break"));
      title.append(node("small", item.fingerprint.slice(0, 12) + "…", "d-block text-muted font-monospace"));
      title.append(
        node("small", [item.host, item.module, item.code].filter(Boolean).join(" · "), "d-block text-muted text-break")
      );
      const recurrences = item.recurrences ?? Math.max(0, (item.episode || 1) - 1);
      if (recurrences) title.append(node("small", t("recurrences", { count: recurrences }), "d-block text-warning"));
      tr.append(title);
      const severityCell = node("td");
      severityCell.append(badge(App.t(`incidents_v2.severity_${item.severity}`), color(item.severity)));
      const statusCell = node("td");
      statusCell.append(
        badge(
          App.t(`incidents_v2.status_${item.status}`),
          item.status === "open" ? "danger" : item.status === "resolved" ? "success" : "secondary"
        )
      );
      tr.append(
        severityCell,
        statusCell,
        node("td", String(item.count)),
        node("td", fmt(item.lastSeenAt), "text-nowrap")
      );

      const detailsCell = node("td");
      const detailsButton = node("button", App.t("incidents_v2.open_details"), "btn btn-sm btn-light-primary");
      detailsButton.addEventListener("click", () =>
        center.open(item._id, detailsButton).catch(error => App.toast(error.message, true))
      );
      if (item.groupKey) {
        const link = node("a", t("group_records", { count: item.groupRecords }), "btn btn-sm btn-light-primary");
        link.href = "/admin?tab=core&coreTab=incidents&group=" + encodeURIComponent(item.groupKey);
        detailsCell.append(link);
      } else detailsCell.append(detailsButton);
      tr.append(detailsCell);

      const isMuted = item.mute?.until && new Date(item.mute.until) > new Date();
      if (isMuted) {
        const badge = node(
          "span",
          t("group_muted", { date: fmt(item.mute.until) }),
          "badge badge-light-warning text-wrap"
        );
        if (item.mute.reason) badge.title = item.mute.reason;
        statusCell.append(badge);
      }
      const actions = node("td");
      if (writable && item.groupKey) {
        const split = node("button", t("group_split"), "btn btn-sm btn-light-danger");
        split.addEventListener("click", async () => {
          split.disabled = true;
          try {
            if (
              !(await App.confirm(t("group_split_confirm"))) ||
              !(await App.ensureRecentAuth()) ||
              destroyed ||
              current !== "incidents"
            )
              return;
            await request(api + "/grouping/" + item.groupKey, { method: "DELETE" });
            App.toast(t("group_split_done"));
            await reload();
          } catch (error) {
            App.toast(error.message, true);
          } finally {
            split.disabled = false;
          }
        });
        const mute = node("button", t(isMuted ? "group_unmute" : "group_mute"), "btn btn-sm btn-light-warning");
        mute.dataset.incidentGroupMute = item.groupKey;
        mute.addEventListener("click", async () => {
          mute.disabled = true;
          try {
            let minutes = 0,
              reason = "";
            if (isMuted) {
              if (!(await App.confirm(t("group_unmute_confirm")))) return;
            } else {
              const value = await App.prompt(t("group_mute_duration"), "60");
              if (value == null) return;
              minutes = Number(value);
              if (![15, 60, 240, 1440].includes(minutes)) throw new Error(t("group_mute_duration"));
              reason = await App.prompt(t("group_mute_reason"), "");
              if (reason == null) return;
              if (!reason.trim() || reason.trim().length > 300) throw new Error(t("group_mute_reason"));
            }
            if (!(await App.ensureRecentAuth()) || destroyed || current !== "incidents") return;
            await request(api + "/grouping/" + item.groupKey + "/mute", {
              method: "PUT",
              body: { minutes, reason, revision: item.mute?.revision || 0 }
            });
            App.toast(t("group_mute_saved"));
            await reload();
          } catch (error) {
            App.toast(error.message, true);
          } finally {
            mute.disabled = false;
          }
        });
        const rowActions = node("div", "", "d-flex flex-wrap gap-2");
        rowActions.append(mute, split);
        actions.append(rowActions);
      } else if (writable) {
        const menu = [];
        if (item.status === "open")
          menu.push({
            label: App.t("incidents_v2.status_investigating"),
            action: () => changeIncident(item._id, "investigating")
          });
        if (item.status !== "resolved")
          menu.push({
            label: App.t("frontend.core_platform.resolve"),
            action: () => changeIncident(item._id, "resolved")
          });
        if (item.status !== "ignored")
          menu.push({
            label: App.t("frontend.core_platform.ignore"),
            action: () => changeIncident(item._id, "ignored")
          });
        if (item.status !== "open")
          menu.push({ label: App.t("frontend.core_platform.reopen"), action: () => changeIncident(item._id, "open") });
        if (item.status === "resolved" && has("trash.write"))
          menu.push({
            label: App.t("frontend.trash.move_incident"),
            danger: true,
            action: async () => {
              try {
                if (
                  !(await App.confirm(App.t("frontend.trash.confirm_move_incident"))) ||
                  !(await App.ensureRecentAuth()) ||
                  destroyed ||
                  current !== "incidents"
                )
                  return;
                await request(api + "/" + item._id, { method: "DELETE" });
                App.toast(App.t("frontend.trash.moved_to_trash"));
                await reload();
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          });
        actions.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
      } else actions.append("—");
      tr.append(actions);
      target.append(tr);
    };

    const pager = App.ui.dataTable({
      tableId: "admin.incidents",
      target: shell.body,
      mode: "page",
      query: filters(),
      isActive: () => !destroyed && current === "incidents",
      fetchPage: ({ page, limit, query, signal }) => {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(limit),
          view: grouped ? "groups" : "records",
          group,
          order: sort.value,
          status: query.status || "",
          severity: query.severity || "",
          assignment: query.assignment || "",
          q: query.q || "",
          ...Object.fromEntries(Object.keys(extra).map(key => [key, query[key] || ""]))
        });
        return request("/api/admin/core/incidents?" + params, { signal });
      },
      append: (items, { page, limit, numbered, result, target }) => {
        visiblePage = items.filter(item => !item.groupKey).map(item => item._id);
        total = result.recordTotal ?? result.total;
        summaryHost.replaceChildren(
          summary([
            [App.t("incidents_v2.status_active"), result.summary.open, result.summary.open ? "danger" : "success"],
            [
              App.t("incidents_v2.severity_critical"),
              result.summary.critical,
              result.summary.critical ? "danger" : "success"
            ],
            [App.t("frontend.core_platform.filtered"), result.total, "primary"],
            [
              App.t("frontend.core_platform.loaded"),
              numbered ? items.length : Math.min(page * limit, result.total),
              "info"
            ]
          ])
        );
        items.forEach(item => add(item, target));
      },
      afterRender: syncSelection,
      onError: error => {
        if (!destroyed && current === "incidents" && error?.name !== "AbortError") App.toast(error.message, true);
      }
    });
    const reload = () => pager.reload(filters());
    const filterChanged = () => {
      clearSelection();
      reviewHost.replaceChildren();
      history.replaceState({ ...history.state, adminIncidentFilters: filters() }, "", location.href);
      return reload();
    };

    async function changeIncident(id, next) {
      try {
        await request("/api/admin/core/incidents/" + id, { method: "PATCH", body: { status: next } });
        App.toast(App.t("frontend.core_platform.incident_updated"));
        await reload();
      } catch (error) {
        App.toast(error.message, true);
      }
    }
    center = window.incidentCenterUI({ has, fmt, reload });
    const policyHost = node("div");
    host.append(policyHost);
    own("incidents", () => {
      clearTimeout(searchTimer);
      center.destroy();
      pager.destroy();
    });
    center.policyView(policyHost).catch(error => {
      if (!destroyed && current === "incidents" && generation === storageGeneration) App.toast(error.message, true);
    });
    syncSelection();
    await pager.ready;
    status.addEventListener("change", filterChanged);
    severity.addEventListener("change", filterChanged);
    assignment.addEventListener("change", filterChanged);
    sort.addEventListener("change", filterChanged);
    refresh.addEventListener("click", reload);
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      clearSelection();
      searchTimer = setTimeout(() => filterChanged().catch(error => App.toast(error.message, true)), 350);
    });
    Object.values(extra).forEach(control => control.addEventListener("change", filterChanged));
    const focus = params.get("focus");
    if (focus && /^[a-f0-9]{24}$/.test(focus)) await center.open(focus);
  }

  const own = (id, dispose) => {
    if (destroyed || current !== id || !host.isConnected) dispose?.();
    else activeCleanup = dispose;
  };

  async function show(id) {
    if (destroyed) return;
    cleanup();
    setActive(id);
    const generation = storageGeneration;
    host.replaceChildren();
    try {
      if (id === "management") {
        const generation = storageGeneration;
        await loadScript("/api/admin/assets/js/management.js");
        if (destroyed || current !== id || generation !== storageGeneration) return;
        const managed = node("div");
        host.append(managed);
        const dispose = await window.renderManagement(managed);
        if (destroyed || current !== id || generation !== storageGeneration) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "guide") {
        const available = tabs.filter(([tab]) => tab !== "guide");
        const topic = new URLSearchParams(location.search).get("guide");
        window.renderCorePlatformGuide(host, available, topic);
      } else if (id === "docker") {
        for (const script of [
          "/api/admin/assets/js/log-formatter.js",
          "/api/admin/assets/js/admin-docker.js",
          "/api/admin/assets/js/admin-docker-detail.js",
          "/api/admin/assets/js/admin-docker-operations.js",
          "/api/admin/assets/js/admin-docker-build.js"
        ])
          await loadScript(script);
        if (!destroyed && current === id && host.isConnected)
          own(
            id,
            window.renderDockerInventory(host, {
              canLogs: has("docker.logs"),
              canOperate: has("docker.operate"),
              canDeploy: has("docker.deploy")
            })
          );
      } else if (id === "nginx") {
        await loadScript("/api/admin/assets/js/admin/nginx.js");
        if (destroyed || current !== id || !host.isConnected) return;
        const button =
          moduleContext.button ||
          ((text, onClick, cls = "btn btn-sm btn-light-primary") => {
            const el = node("button", text, cls);
            el.type = "button";
            el.addEventListener("click", onClick);
            return el;
          });
        const instance = window.AdminModuleRegistry.factories.nginx({
          ...moduleContext,
          coreEmbed: true,
          panel: host,
          node,
          button,
          request: moduleContext.request || request,
          loadScript,
          hasGrant: has
        });
        own(id, () => instance.cleanup());
        await instance.views.nginx();
      } else if (id === "vpsCapacity") {
        await loadScript("/api/admin/assets/js/admin-operations-tools.js");
        own(
          id,
          await window.renderAdminOperationsTool(host, {
            kind: "capacity",
            has,
            alive: () => !destroyed && current === id
          })
        );
      } else if (id === "browserStorage") {
        await loadScript("/api/admin/assets/js/admin-browser-storage.js");
        own(id, await window.renderBrowserStorage(host, { has, alive: () => !destroyed && current === id }));
      } else if (id === "githubCenter") {
        await loadScript("/api/admin/assets/js/admin-github-center.js");
        if (destroyed || current !== id || !host.isConnected) return;
        own(id, window.renderGithubCenter(host, { vi, has, loadScript }));
      } else if (id === "codeEditor") {
        own(id, await window.renderCodeEditor(host, () => !destroyed && current === "codeEditor", loadScript));
      } else if (id === "assistant") {
        const dispose = await window.renderAdminAssistant(host, () => !destroyed && current === "assistant");
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "permissions") await renderPermissions();
      else if (id === "credentials") {
        await loadScript("/api/admin/assets/js/keyring-center.js");
        if (destroyed || current !== id || !host.isConnected) return;
        const dispose = await window.renderCredentials(host, vi, has, () => !destroyed && current === "credentials");
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "transfer")
        own(id, await window.renderDataTransfer(host, vi, has, () => !destroyed && current === "transfer"));
      else if (id === "trash")
        own(id, await window.renderTrash(host, vi, has, () => !destroyed && current === "trash"));
      else if (id === "api" || id === "apiMonitor") {
        await loadScript("/api/admin/assets/js/api-monitor.js");
        if (!destroyed && current === id && host.isConnected)
          own(
            id,
            await window.renderApiMonitor(host, vi, has("api.write"), () => !destroyed && current === id, {
              has,
              loadScript,
              initialTab: id === "api" ? "management" : new URLSearchParams(location.search).get("apiTab")
            })
          );
      } else if (id === "webhooks")
        own(id, await window.renderWebhooks(host, vi, has, () => !destroyed && current === "webhooks"));
      else if (id === "jobs") await renderJobs();
      else if (id === "modules") await renderModules();
      else if (id === "cache") await renderCache();
      else if (id === "database") {
        await renderDatabase();
        const stopDatabase = activeCleanup;
        if (has("database.performance.read") && !destroyed && current === id) {
          await loadScript("/api/admin/assets/js/admin-operations-tools.js");
          const inspectHost = node("div");
          host.append(inspectHost);
          const stopPerformance = await window.renderAdminOperationsTool(inspectHost, {
            kind: "database",
            has,
            alive: () => !destroyed && current === id
          });
          own(id, () => {
            stopDatabase?.();
            stopPerformance?.();
          });
        }
      } else if (id === "explorer") {
        const dispose = await window.renderDatabaseExplorer(host, () => !destroyed && current === "explorer", has);
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "loadbalancer") await renderLoadBalancer();
      else if (id === "repair") await renderRepair();
      else if (id === "storage") await renderStorage();
      else if (id === "retention") await renderRetention();
      else if (id === "migrations") await renderMigrations();
      else if (id === "features") await renderFeatures();
      else if (id === "incidents") await renderIncidents();
      else if (id === "tracing") own(id, await window.renderTraceMonitor(host, vi, has("system.write")));
    } catch (error) {
      if (!destroyed && current === id && generation === storageGeneration && host.isConnected) {
        App.toast(error.message, true);
        host.append(
          node("div", App.t("frontend.core_platform.unable_to_load_core_platform_data"), "alert alert-light-danger")
        );
      }
    }
  }

  if (
    !tabs.length &&
    !window.AdminNavigation.available(has, root?.dataset.adminRole).some(item => item.area === "core")
  ) {
    host.append(
      node(
        "div",
        App.t("frontend.core_platform.you_do_not_have_access_to_the_core_platform"),
        "alert alert-light-warning"
      )
    );
  } else {
    const requestedCoreTab = new URLSearchParams(location.search).get("coreTab");
    if (requestedCoreTab && tabs.some(([id]) => id === requestedCoreTab)) await show(requestedCoreTab);
    else window.AdminNavigation.overview(host, window.AdminNavigation.available(has, root?.dataset.adminRole));
  }

  return () => {
    destroyed = true;
    stopInspector?.();
    inspectorHost.remove();
    cleanup();
  };
};
