"use strict";
window.mountVpsFleet = (host, { has, loadScript, alive = () => true } = {}) => {
  const t = key => {
    const full = ["vps", key].join("."),
      value = App.t(full);
    if (value && value !== full) return value;
    const group = key.split(".")[0];
    return ["errors", "events", "manual"].includes(group) ? App.t(["vps", group, "generic"].join(".")) : "—";
  };
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  let disposed = false,
    state = null,
    generation = 0,
    sequence = 0,
    selectedOperation = null,
    selectedNode = null,
    detailGeneration = 0,
    editor = null,
    nodeIds = null,
    operationIds = null,
    liveCursor = 0,
    liveGeneration = 0,
    liveLog = null,
    livePending = null;
  const controllers = new Set(),
    pagers = new Set(),
    menus = new Set(),
    rows = new Map(),
    jobs = new Map();
  const active = () => !disposed && alive() && host.isConnected;
  const api = async (path = "", options = {}) => {
    const controller = new AbortController();
    controllers.add(controller);
    try {
      const data = (
        await App.request("/api/admin/vps" + path, { ...options, signal: options.signal || controller.signal })
      ).data;
      if (!active()) throw new DOMException("Disposed", "AbortError");
      return data;
    } finally {
      controllers.delete(controller);
    }
  };
  const write = (path, body = {}, key = crypto.randomUUID()) =>
    api(path, { method: "POST", headers: { "Idempotency-Key": key }, body });
  const button = (label, work, cls = "btn btn-sm btn-light-primary") => {
    const b = el("button", label, cls);
    b.type = "button";
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        await work();
      } catch (error) {
        if (active() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        if (b.isConnected) b.disabled = false;
      }
    };
    return b;
  };
  const input = (value = "", type = "text") => {
    const n = el("input", "", "form-control");
    n.type = type;
    n.value = value;
    return n;
  };
  const field = (parent, key, control) => {
    const wrap = el("label", "", "d-block mb-4");
    wrap.append(el("span", t(key), "form-label"), control);
    parent.append(wrap);
    control.setAttribute("aria-label", t(key));
    return control;
  };
  const badge = value =>
    el(
      "span",
      t("states." + value),
      "badge text-wrap text-start badge-light-" +
        (["active", "succeeded", "available", "done"].includes(value)
          ? "success"
          : ["failed", "blocked", "cleanup_pending", "unavailable"].includes(value)
            ? "warning"
            : "primary")
    );
  const pretty = data => {
    const n = el("pre", JSON.stringify(data, App.siteTime.jsonReplacer, 2), "bg-light p-4 rounded text-break fs-8");
    n.style.whiteSpace = "pre-wrap";
    n.style.maxHeight = "400px";
    n.style.overflow = "auto";
    return n;
  };
  const card = (title, parent = host) => {
    const box = el("section", "", "card card-bordered mb-6 min-w-0"),
      body = el("div", "", "card-body p-5");
    body.append(el("h3", title, "fs-4 fw-bold mb-4"));
    box.append(body);
    parent.append(box);
    return body;
  };
  const header = card(t("title"));
  header.dataset.vpsManager = "1";
  const summary = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4"),
    metrics = el("div", "", "row g-3 mb-5"),
    toolbar = el("div", "", "d-flex flex-wrap align-items-center gap-3"),
    counters = {};
  for (const [name, color, icon] of [
    ["total", "primary", "abstract-26"],
    ["ready", "success", "shield-tick"],
    ["installing", "info", "setting-2"],
    ["attention", "warning", "information-5"]
  ]) {
    const col = el("div", "", "col-6 col-lg-3");
    const box = el("div", "", "p-4 rounded h-100 bg-light-" + color);
    const line = el("div", "", "d-flex align-items-center justify-content-between gap-2 mb-1");
    const value = el("strong", "—", "fs-2 fw-bold");
    value.dataset.vpsMetric = name;
    counters[name] = value;
    const symbol = el("i", "", "ki-outline ki-" + icon + " fs-2 text-" + color);
    symbol.setAttribute("aria-hidden", "true");
    line.append(value, symbol);
    box.append(line, el("span", t("metrics." + name), "fw-semibold text-gray-700 fs-7"));
    col.append(box);
    metrics.append(col);
  }
  function updateMetrics() {
    if (!state) return;
    const nodes = state.nodes;
    const totals = {
      total: nodes.length,
      ready: nodes.filter(node => routingState(node) === "ready").length,
      installing: state.installing ?? "—",
      attention: nodes.filter(
        node =>
          ["blocked", "failed", "cleanup_pending"].includes(node.state) ||
          (node.state === "active" && ["offline", "stale", "waiting", "unknown"].includes(routingState(node)))
      ).length
    };
    for (const [name, count] of Object.entries(totals))
      if (counters[name].textContent !== String(count)) counters[name].textContent = String(count);
  }
  header.append(summary, metrics, toolbar);
  const refresh = button(t("refresh"), () => load());
  toolbar.append(refresh);
  let closeMap = () => {};
  let detachMap = () => {};
  if (has("system.read") && has("loadbalancer.read") && loadScript) {
    const panel = el("section", "", "mt-5");
    panel.hidden = true;
    panel.dataset.systemMap = "1";
    panel.id = "fleet-system-map";
    panel.setAttribute("aria-label", t("map_title"));
    header.append(panel);
    let stopMap,
      ticket = 0;
    const trigger = button(t("map_title"), async () => {
      if (!panel.hidden) {
        closeMap();
        return;
      }
      const mine = ++ticket;
      await loadScript("/api/admin/assets/js/system-map.js");
      if (!active() || mine !== ticket) return;
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      stopMap = window.mountSystemMap(panel, {
        el,
        button,
        api,
        active,
        close: () => closeMap(true),
        peer: nodeDetail
      });
    });
    trigger.dataset.openSystemMap = "1";
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    toolbar.append(trigger);
    closeMap = focus => {
      ticket++;
      stopMap?.();
      stopMap = null;
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (focus) trigger.focus();
    };
    const revoke = () => {
      closeMap();
      trigger.hidden = true;
      trigger.classList.add("d-none");
    };
    App.socket?.on("permissions:changed", revoke);
    App.socket?.on("auth:session-replaced", revoke);
    detachMap = () => {
      closeMap();
      App.socket?.off("permissions:changed", revoke);
      App.socket?.off("auth:session-replaced", revoke);
    };
    if (new URLSearchParams(location.search).get("systemMap") === "1") trigger.click();
  }

  const auto = input("", "checkbox");
  auto.className = "form-check-input";
  const autoLabel = el("label", "", "form-check form-switch form-check-custom gap-3");
  autoLabel.append(auto, el("span", t("auto_update"), "form-check-label"));
  auto.disabled = true;
  toolbar.append(autoLabel);
  auto.onchange = async () => {
    auto.disabled = true;
    try {
      await write("/settings", { revision: state.cluster.revision, autoUpdate: auto.checked });
      await load();
    } catch (e) {
      auto.checked = state.cluster.autoUpdate;
      App.toast(e.message, true);
    } finally {
      auto.disabled = !has("vps.release");
    }
  };
  if (has("vps.release"))
    toolbar.append(
      button(t("rollout"), async () => {
        if (await App.confirm(t("confirm_rollout"))) openOperation(await write("/rollout"));
      })
    );
  const forms = new Set();
  const connectionForm = (parent, node) => {
    const ui = window.createVpsConnectionForm(
      parent,
      {
        t,
        el,
        button,
        input,
        field,
        write,
        has,
        active,
        snapshot: () => state,
        enroll: operation => {
          enrollment.open = false;
          App.toast(t("accepted"));
          openOperation(operation).catch(error => active() && App.toast(error.message, true));
          // A socket snapshot may already have refreshed both tables.
          if (!state?.operations.some(item => item.id === operation.id))
            api()
              .then(accept)
              .catch(error => active() && App.toast(error.message, true));
        }
      },
      node
    );
    forms.add(ui);
    return ui;
  };
  let enrollment, addForm;
  if (has("vps.provision")) {
    enrollment = el("details", "", "border-top mt-5 pt-5");
    const trigger = el("summary", "", "d-flex gap-3 align-items-center flex-wrap cursor-pointer");
    const action = el("span", t("install_new"), "btn btn-sm btn-primary");
    const icon = el("i", "", "ki-outline ki-plus fs-4");
    icon.setAttribute("aria-hidden", "true");
    action.prepend(icon);
    trigger.append(action, el("span", t("description"), "text-muted fs-7 flex-grow-1"));
    const body = el("div", "", "pt-5");
    enrollment.append(trigger, body);
    header.append(enrollment);
    enrollment.ontoggle = () => {
      icon.classList.toggle("ki-plus", !enrollment.open);
      icon.classList.toggle("ki-minus", enrollment.open);
    };
    addForm = connectionForm(body);
  }
  const detailHost = card(t("operation_detail")),
    nodesHost = card(t("nodes")),
    operationsHost = card(t("operations"));
  detailHost.parentElement.hidden = true;
  detailHost.dataset.vpsDetail = "1";
  const closeDetail = () => {
    detailGeneration++;
    selectedOperation = null;
    selectedNode = null;
    liveGeneration++;
    liveLog = null;
    eventsPager?.destroy();
    pagers.delete(eventsPager);
    eventsPager = null;
    detailHost.parentElement.hidden = true;
    detailHost.replaceChildren();
  };
  function showDetail(title) {
    closeDetail();
    detailHost.parentElement.hidden = false;
    const heading = el("div", "", "d-flex justify-content-between gap-3 align-items-center mb-4");
    heading.append(el("h3", title, "text-break fs-4 mb-0"), button(t("close"), closeDetail, "btn btn-light btn-sm"));
    detailHost.append(heading);
    detailHost.tabIndex = -1;
    detailHost.style.scrollMarginTop = "6rem";
    detailHost.focus({ preventScroll: true });
    detailHost.scrollIntoView({ block: "start" });
  }
  function table(parent, tableId, headers, path, draw) {
    const wrap = el("div", "", "table-responsive"),
      table = el("table", "", "table table-row-bordered align-middle gy-4 mb-0"),
      head = el("thead"),
      tr = el("tr", "", "text-muted fs-7 text-uppercase"),
      body = el("tbody");
    for (const label of headers) tr.append(el("th", t(label)));
    head.append(tr);
    table.append(head, body);
    wrap.append(table);
    parent.append(wrap);
    const pager = App.ui.dataTable({
      tableId,
      target: body,
      mode: "cursor",
      search: true,
      isActive: active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        api(
          path +
            "?" +
            new URLSearchParams({
              limit,
              q: query.q || "",
              ...(numbered ? { page } : cursor ? { cursor } : {})
            }),
          { signal }
        ),
      append: (items, { target }) => items.forEach(item => draw(target, item)),
      beforeRender: () => {
        for (const tr of body.children) {
          if (tr.dataset.vpsNode) {
            const row = rows.get(tr.dataset.vpsNode);
            row?.menu?.destroy?.();
            menus.delete(row?.menu);
            rows.delete(tr.dataset.vpsNode);
          }
          if (tr.dataset.vpsOperation) jobs.delete(tr.dataset.vpsOperation);
        }
      },
      afterRender: () => {
        for (const tr of body.querySelectorAll("[data-vps-node]")) rows.get(tr.dataset.vpsNode).tr = tr;
      },
      onError: error => active() && App.toast(error.message, true)
    });
    pagers.add(pager);
    return pager;
  }
  const appendRow = (body, cells) => {
    const tr = el("tr");
    for (const value of cells) {
      const td = el("td", "", "text-break");
      td.append(value instanceof Node ? value : document.createTextNode(String(value ?? "—")));
      tr.append(td);
    }
    body.append(tr);
    return tr;
  };
  function actions(node) {
    const items = [{ label: t("detail"), action: () => nodeDetail(node.id) }];
    if (has("vps.inspect"))
      items.push({
        label: t("inspect"),
        action: async () => openOperation(await write("/nodes/" + node.id + "/inspect", { revision: node.revision }))
      });
    if (has("vps.configure")) items.push({ label: t("edit"), action: () => editNode(node) });
    if (has("vps.provision"))
      for (const action of ["rebuild", node.maintenance ? "resume" : "drain"])
        items.push({
          label: t(action),
          action: async () => {
            if (await App.confirm(t("confirm_" + action)))
              openOperation(await write("/nodes/" + node.id + "/" + action, { revision: node.revision }));
          }
        });
    if (has("vps.remove"))
      items.push({
        label: t("remove"),
        danger: true,
        action: async () => {
          if (
            await App.confirm(t("confirm_remove") + "\n" + node.label + " · " + node.address + "\n" + node.fingerprint)
          )
            openOperation(await write("/nodes/" + node.id + "/remove", { revision: node.revision, confirm: node.id }));
        }
      });
    const menu = App.actionMenu(items, { label: t("actions") });
    menu.destroy = () =>
      window.bootstrap?.Dropdown?.getInstance(menu.querySelector("[data-bs-toggle=dropdown]"))?.dispose();
    menus.add(menu);
    return menu;
  }
  const nodePager = table(
    nodesHost,
    "admin.vps-nodes",
    ["name", "connection", "state", "release", "actions"],
    "/nodes",
    (body, node) => {
      const connection = el("div", node.address + ":" + node.port),
        release = el("code", node.observed?.release?.sha?.slice(0, 12) || "—"),
        stateCell = el("span");
      renderNodeState(stateCell, node);
      const menu = actions(node);
      const name = el("div");
      renderName(name, node);
      const tr = appendRow(body, [name, connection, stateCell, release, menu]);
      tr.dataset.vpsNode = node.id;
      rows.set(node.id, { tr, node, name, stateCell, release, menu });
    }
  );
  function renderName(target, node) {
    target.replaceChildren(
      el("strong", node.label),
      el("span", t("roles." + node.role) + " · " + t("environments." + node.environment), "text-muted d-block fs-8")
    );
  }
  function routingState(node) {
    if (node.maintenance) return "excluded";
    const routing = node.observed?.routing;
    if (!routing) return "unknown";
    const age = Date.now() - Date.parse(routing.checkedAt);
    if (!(age >= 0 && age < 60000)) return "stale";
    if (routing.excluded) return "excluded";
    if (routing.healthy !== true) return "offline";
    if (node.role === "worker") return "worker";
    return node.state === "active" && node.role === "app" && routing.ready === true ? "ready" : "waiting";
  }
  function renderNodeState(target, node) {
    const health = routingState(node);
    const revision = node.state + ":" + health;
    if (target.dataset.vpsState === revision) return;
    target.dataset.vpsState = revision;
    const tone =
      health === "ready" ? "success" : ["offline", "stale", "waiting"].includes(health) ? "warning" : "muted";
    target.replaceChildren(
      badge(node.state),
      el("span", t("health_states." + health), "d-block fw-semibold fs-8 mt-2 text-" + tone)
    );
  }
  function updateSelectedNode() {
    if (!selectedNode) return;
    const { id, status } = selectedNode;
    const node = state?.nodes.find(item => item.id === id);
    if (node) {
      renderNodeState(status, node);
      if (selectedNode.refresh && selectedNode.snapshot !== state) {
        selectedNode.refresh(node);
        selectedNode.snapshot = state;
      }
    } else if (selectedNode.refresh) closeDetail();
    else if (status.hasChildNodes()) {
      status.replaceChildren();
      delete status.dataset.vpsState;
    }
  }
  function operationName(operation) {
    const node = state?.nodes.find(item => item.id === operation.node);
    return [t("operations_actions." + operation.action), node?.label || operation.node?.slice(-8)]
      .filter(Boolean)
      .join(" · ");
  }
  const operationsPager = table(
    operationsHost,
    "admin.vps-operations",
    ["action", "state", "progress", "started", "actions"],
    "/operations",
    (body, operation) => {
      const status = el("span"),
        progress = el("span", operation.progress + "%"),
        controls = el("div", "", "d-flex flex-wrap gap-2");
      status.append(badge(operation.state));
      controls.append(button(t("detail"), () => openOperation(jobs.get(operation.id).operation)));
      const tr = appendRow(body, [
        operationName(operation),
        status,
        progress,
        operation.startedAt ? App.formatDateTime(operation.startedAt) : "—",
        controls
      ]);
      tr.dataset.vpsOperation = operation.id;
      jobs.set(operation.id, { tr, operation, status, progress });
    }
  );
  let eventsPager = null;
  async function openOperation(operation) {
    showDetail(operationName(operation));
    selectedOperation = operation.id;
    liveCursor = Math.max(0, Number(operation.sequence || 0) - 100);
    liveLog = el("pre", "", "bg-light p-4 rounded fs-8 font-monospace");
    liveLog.style.cssText = "white-space:pre-wrap;overflow:auto;max-height:280px;overflow-wrap:anywhere";
    liveLog.setAttribute("aria-live", "polite");
    liveLog.dataset.vpsLiveLog = "1";
    const progress = el("div", "", "mb-4");
    if (operation.node && ["add", "rebuild", "resume"].includes(operation.action)) {
      const status = el("div", "", "mb-4");
      status.setAttribute("aria-live", "polite");
      detailHost.append(status);
      selectedNode = { id: operation.node, status };
      updateSelectedNode();
    }
    progress.dataset.vpsProgress = "1";
    detailHost.append(progress, el("h4", t("live_log"), "fs-6 mt-5"), liveLog);
    drawProgress(state?.operations.find(item => item.id === operation.id) || operation);
    const logs = el("div");
    detailHost.append(logs);
    eventsPager = table(
      logs,
      "admin.vps-events",
      ["time", "step", "message"],
      "/operations/" + operation.id + "/events",
      (body, item) =>
        appendRow(body, [
          App.formatDateTime(item.at),
          t("steps." + item.step),
          el(
            "span",
            t("events." + item.code) + (Object.keys(item.data || {}).length ? " · " + JSON.stringify(item.data) : "")
          )
        ])
    );
    await Promise.all([eventsPager.ready, resumeLive()]);
  }
  function acceptEvent(item) {
    if (!active() || String(item.operation) !== selectedOperation || !liveLog || item.sequence <= liveCursor) return;
    const bottom = liveLog.scrollHeight - liveLog.scrollTop - liveLog.clientHeight < 32;
    liveCursor = item.sequence;
    const text =
      App.formatDateTime(item.at) +
      " · " +
      t("steps." + item.step) +
      " · " +
      t("events." + item.code) +
      (Object.keys(item.data || {}).length ? " · " + JSON.stringify(item.data) : "");
    const lines = (liveLog.textContent + "\n" + text).trim().split("\n");
    liveLog.textContent = lines.slice(-200).join("\n");
    if (bottom) liveLog.scrollTop = liveLog.scrollHeight;
  }
  async function resumeLive() {
    const token = liveGeneration,
      id = selectedOperation;
    if (!id) return;
    // One bounded catch-up after opening/reconnecting, with durable sequence deduplication.
    for (let page = 0; page < 6 && active() && token === liveGeneration; page++) {
      const result = await api("/operations/" + id + "/events?cursor=" + liveCursor + "&limit=100");
      if (token !== liveGeneration || id !== selectedOperation) return;
      if (result.gap && liveLog) liveLog.textContent += "\n" + t("history_gap");
      for (const event of result.items) acceptEvent(event);
      if (!result.nextCursor) break;
    }
  }
  function onEvent(item) {
    if (String(item.operation) !== selectedOperation || item.sequence <= liveCursor) return;
    if (item.sequence > liveCursor + 1) {
      if (!livePending)
        livePending = resumeLive()
          .catch(() => {})
          .finally(() => {
            livePending = null;
          });
    } else acceptEvent(item);
  }
  function drawProgress(operation) {
    const parent = detailHost.querySelector("[data-vps-progress]");
    if (!parent) return;
    parent.replaceChildren();
    const heading = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-3");
    heading.append(
      badge(operation.state),
      el("strong", operation.progress + "%"),
      el(
        "span",
        operation.currentStep ? t("steps." + operation.currentStep) : t("operations_actions." + operation.action)
      )
    );
    parent.append(heading);
    const bar = el("div", "", "progress h-8px mb-4"),
      fill = el("div", "", "progress-bar bg-primary");
    fill.style.width = operation.progress + "%";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", t("progress"));
    bar.setAttribute("aria-valuenow", String(operation.progress));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.append(fill);
    parent.append(bar);
    const timing = el("p", "", "text-muted fs-7");
    timing.dataset.vpsElapsed = operation.startedAt || "";
    timing.dataset.finishedAt = operation.finishedAt || "";
    timing.dataset.remaining = JSON.stringify(operation.timing?.remainingMs || null);
    parent.append(timing);
    const steps = el("ol", "", "list-unstyled row g-3 mb-4");
    for (const [index, step] of (operation.steps || []).entries()) {
      const li = el("li", "", "col-12 col-lg-4");
      const current = step.id === operation.currentStep;
      const line = el("div", "", "rounded p-3 h-100 " + (current ? "bg-light-primary" : "bg-light"));
      line.append(el("div", index + 1 + ". " + t("steps." + step.id), "fs-7 fw-semibold mb-2"), badge(step.state));
      li.append(line);
      steps.append(li);
    }
    parent.append(steps);
    if (operation.error) {
      parent.append(
        el("div", t("errors." + operation.error.code), "text-warning fw-semibold text-break"),
        el("code", operation.error.code, "text-break"),
        el("p", t("manual." + operation.error.manualAction), "text-gray-700 fs-7 mt-2")
      );
      if (operation.nextAttemptAt)
        parent.append(el("p", t("next_attempt") + " · " + App.formatDateTime(operation.nextAttemptAt), "fs-7"));
      if (operation.result?.rolledBack) parent.append(el("p", t("rolled_back"), "fs-7"));
    }
    const canAct = has(
      { remove: "vps.remove", rollout: "vps.release", inspect: "vps.inspect" }[operation.action] || "vps.provision"
    );
    const controls = el("div", "", "d-flex flex-wrap gap-3");
    parent.append(controls);
    if (
      has("vps.configure") &&
      has("vps.provision") &&
      ["edit_connection_and_retry", "verify_host_identity"].includes(operation.error?.manualAction) &&
      state?.nodes.some(n => n.id === operation.node)
    )
      controls.append(
        button(t("edit"), async () => editNode(await api("/nodes/" + operation.node)), "btn btn-sm btn-primary")
      );
    if (
      canAct &&
      ["blocked", "failed", "cleanup_pending"].includes(operation.state) &&
      operation.error?.manualAction !== "none"
    )
      controls.append(
        button(t("retry"), async () => {
          await write("/operations/" + operation.id + "/retry");
          App.toast(t("accepted"));
        })
      );
    if (canAct && !operation.cancelRequested && ["queued", "running"].includes(operation.state))
      controls.append(
        button(t("cancel"), async () => {
          if (await App.confirm(t("confirm_cancel"))) {
            await write("/operations/" + operation.id + "/cancel");
            App.toast(t("accepted"));
          }
        })
      );
    controls.append(
      button(t("refresh_logs"), () => Promise.all([eventsPager?.refresh(), resumeLive()])),
      button(t("copy_diagnostics"), async () => {
        await App.copyText(JSON.stringify(operation, null, 2), { isActive: active });
      })
    );
  }
  async function nodeDetail(id) {
    const token = ++detailGeneration,
      node = await api("/nodes/" + id);
    if (!active() || token !== detailGeneration) return;
    showDetail(node.label);
    const status = el("div", "", "mb-4"),
      details = el("details", "", "my-4"),
      facts = el("dl", "", "row g-2 fs-7");
    const raw = pretty(node);
    details.append(el("summary", t("technical_details"), "cursor-pointer text-primary mb-3"), raw);
    detailHost.append(status, facts, details);
    function refresh(node) {
      detailHost.querySelector("h3").textContent = node.label;
      raw.textContent = JSON.stringify(node, App.siteTime.jsonReplacer, 2);
      facts.replaceChildren();
      for (const [key, value] of [
        ["connection", node.username + "@" + node.address + ":" + node.port],
        ["role", t("roles." + node.role)],
        ["environment", t("environments." + node.environment)],
        ["release", node.observed?.release?.sha],
        ["last_check", node.observed?.routing?.checkedAt && App.formatDateTime(node.observed.routing.checkedAt)],
        ["fingerprint", node.fingerprint],
        ["technical_code", node.lastError]
      ]) {
        if (value) facts.append(el("dt", t(key), "col-md-4 text-muted"), el("dd", value, "col-md-8 text-break"));
      }
    }
    selectedNode = { id, status, refresh, snapshot: state };
    renderNodeState(status, node);
    refresh(node);
    if (has("vps.inspect"))
      detailHost.append(
        button(t("inspect"), async () => {
          const current = state?.nodes.find(item => item.id === id) || node;
          return openOperation(await write("/nodes/" + id + "/inspect", { revision: current.revision }));
        })
      );
  }
  function editNode(node) {
    if (editor) {
      editor.record?.dispose();
      editor.body.remove();
    }
    const body = el("div");
    host.append(body);
    const ui = connectionForm(body, node);
    const record = App.editors.open(body, {
      record: true,
      title: t("edit"),
      onClose: () => {
        ui.clearSecrets();
        forms.delete(ui);
        body.remove();
        if (editor?.body === body) editor = null;
      }
    });
    editor = { body, record };
    ui.buttons.append(button(t("save"), () => save(false), "btn btn-primary"));
    if (has("vps.provision")) ui.buttons.append(button(t("save_rebuild"), () => save(true), "btn btn-light-primary"));
    async function save(rebuild) {
      if (!ui.validate()) return;
      const data = ui.read();
      if (!(await App.confirm(t(rebuild ? "confirm_rebuild" : "confirm_edit")))) return;
      const result = await api("/nodes/" + node.id, {
        method: "PATCH",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: { ...data, revision: node.revision, rebuild }
      });
      ui.clearSecrets();
      ui.markClean();
      App.editors.close(body);
      await nodePager.refresh();
      if (result.id) openOperation(result);
      App.toast(t("accepted"));
    }
    ui.form.onsubmit = event => {
      event.preventDefault();
      save(false).catch(error => App.toast(error.message, true));
    };
    App.ui?.mount?.(body);
  }
  function accept(data) {
    if (!active() || !data?.cluster) return;
    const next = Number(data.sequence || 0);
    if (next < sequence) return;
    sequence = next;
    const nextNodeIds = (data.nodes || [])
      .map(n => n.id)
      .sort()
      .join(",");
    const nextOperationIds = (data.operations || [])
      .map(n => n.id)
      .sort()
      .join(",");
    if (nodeIds !== null && nodeIds !== nextNodeIds) nodePager.refresh().catch(() => {});
    if (operationIds !== null && operationIds !== nextOperationIds) operationsPager.refresh().catch(() => {});
    nodeIds = nextNodeIds;
    operationIds = nextOperationIds;
    state = data;
    addForm?.update();
    updateMetrics();
    updateSelectedNode();
    summary.replaceChildren(
      badge(data.cluster.state),
      badge(data.worker.state),
      el(
        "span",
        t("github_version") + ": " + (data.cluster.desiredRelease?.sha?.slice(0, 12) || "—"),
        "text-muted fs-7"
      )
    );
    if (data.cluster.releaseSource?.state)
      summary.append(el("span", t("source_states." + data.cluster.releaseSource.state), "badge badge-light"));
    if (data.cluster.releaseSource?.code)
      summary.append(el("code", data.cluster.releaseSource.code, "fs-8 text-break"));
    auto.checked = data.cluster.autoUpdate;
    auto.disabled = !has("vps.release");
    for (const node of data.nodes || []) {
      const row = rows.get(node.id);
      if (row) {
        renderNodeState(row.stateCell, node);
        row.release.textContent = node.observed?.release?.sha?.slice(0, 12) || "—";
        const changedActions = row.node.maintenance !== node.maintenance || row.node.revision !== node.revision;
        Object.assign(row.node, node);
        if (changedActions) {
          row.menu?.destroy?.();
          menus.delete(row.menu);
          row.menu = actions(row.node);
          row.tr.lastElementChild.replaceChildren(row.menu);
        }
        renderName(row.name, node);
        row.tr.children[1].textContent = node.address + ":" + node.port;
      }
    }
    for (const operation of data.operations || []) {
      const row = jobs.get(operation.id);
      if (row) {
        row.operation = operation;
        row.tr.firstElementChild.textContent = operationName(operation);
        row.tr.children[3].textContent = operation.startedAt ? App.formatDateTime(operation.startedAt) : "—";
        row.status.replaceChildren(badge(operation.state));
        row.progress.textContent = operation.progress + "%";
      }
      if (operation.id === selectedOperation) drawProgress(operation);
    }
  }
  async function load(initial = false) {
    const data = await api();
    accept(data);
    await Promise.all(
      initial ? [nodePager.ready, operationsPager.ready] : [nodePager.refresh(), operationsPager.refresh()]
    );
  }
  const watch = () => {
    resumeLive().catch(() => {});
    const token = ++generation;
    App.socket?.emit("vps:watch", { enabled: true, generation: token }, response => {
      if (active() && response?.generation === generation && response.enabled) accept(response.data);
    });
  };
  App.socket?.on("vps:event", onEvent);
  App.socket?.on("vps:fleet", accept);
  App.socket?.on("connect", watch);
  watch();
  load(true).catch(error => active() && App.toast(error.message, true));
  const tick = setInterval(() => {
    updateMetrics();
    updateSelectedNode();
    for (const row of rows.values()) renderNodeState(row.stateCell, row.node);
    for (const n of host.querySelectorAll("[data-vps-elapsed]")) {
      const start = Date.parse(n.dataset.vpsElapsed),
        end = Date.parse(n.dataset.finishedAt) || Date.now();
      const elapsed = Number.isFinite(start) ? Math.max(0, Math.floor((end - start) / 1000)) : 0;
      const remaining = JSON.parse(n.dataset.remaining || "null");
      n.textContent =
        t("elapsed") +
        ": " +
        Math.floor(elapsed / 60) +
        "m " +
        (elapsed % 60) +
        "s · " +
        t("remaining") +
        ": " +
        (remaining
          ? Math.ceil(remaining.low / 60000) + "–" + Math.ceil(remaining.high / 60000) + "m"
          : t("eta_unknown"));
    }
  }, 1000);
  const unguard = App.addNavigationGuard?.(
    () => !active() || ![...forms].some(f => f.form.isConnected && f.isDirty()) || App.confirm(t("discard_form"))
  );
  App.ui?.mount?.(host);
  return () => {
    disposed = true;
    generation++;
    detailGeneration++;
    liveGeneration++;
    clearInterval(tick);
    detachMap();
    for (const ui of forms) {
      ui.clearSecrets();
      ui.destroy?.();
    }
    unguard?.();
    controllers.forEach(c => c.abort());
    pagers.forEach(p => p.destroy());
    menus.forEach(m => m.destroy?.());
    App.socket?.off("vps:event", onEvent);
    App.socket?.off("vps:fleet", accept);
    App.socket?.off("connect", watch);
    App.socket?.emit("vps:watch", { enabled: false, generation });
    if (editor) {
      editor.record?.dispose();
      editor.body.remove();
    }
    host.replaceChildren();
  };
};
