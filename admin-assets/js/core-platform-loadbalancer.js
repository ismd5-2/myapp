"use strict";

window.renderCoreLoadBalancer = async ({
  badge,
  field,
  fmt,
  has,
  host,
  input,
  loadScript,
  node,
  request,
  tableShell,
  isActive,
  onCleanup
}) => {
  await Promise.all([
    loadScript("/api/admin/assets/js/vps-fleet.js"),
    (has("vps.provision") || has("vps.configure")) && loadScript("/api/admin/assets/js/vps-enrollment.js")
  ]);
  if (!isActive()) return;
  const managed = node("div");
  host.append(managed);
  const disposeFleet = window.mountVpsFleet(managed, {
    has,
    loadScript,
    alive: isActive
  });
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
  const valid = () => !disposed && isActive();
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
  const buttons = node("div", "", "col-12 d-flex flex-wrap gap-3");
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
  onCleanup(() => {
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
  });
  subscribe();
  await load();
};
