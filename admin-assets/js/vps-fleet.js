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
  const write = (path, body = {}) =>
    api(path, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body });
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
      "badge badge-light-" +
        (["active", "succeeded", "available"].includes(value)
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
    description = el("p", t("description"), "text-muted fs-7");
  header.append(summary, description);
  const toolbar = el("div", "", "d-flex flex-wrap gap-3");
  header.append(toolbar);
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
        peer: async id => {
          await nodeDetail(id);
          if (active() && !detailHost.hidden) detailHost.scrollIntoView({ block: "nearest" });
        }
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
  const enrollment = el("details", "", "card card-bordered mb-6"),
    enrollmentSummary = el("summary", t("add"), "card-header align-items-center fw-bold fs-5 p-5"),
    enrollmentBody = el("div", "", "card-body");
  enrollment.append(enrollmentSummary, enrollmentBody);
  if (has("vps.provision")) host.append(enrollment);
  const forms = new Set();
  function connectionForm(parent, value = {}) {
    const form = el("form"),
      grid = el("div", "", "row g-4"),
      controls = {};
    form.append(grid);
    parent.append(form);
    const add = (key, control) => {
      const col = el("div", "", ["private_key", "fingerprint"].includes(key) ? "col-12" : "col-12 col-lg-6");
      grid.append(col);
      controls[key] = field(col, key, control);
      control.dataset.vpsField = key;
    };
    add("label", input(value.label || ""));
    add("address", input(value.address || ""));
    controls.address.required = true;
    add("port", input(value.port || 22, "number"));
    controls.port.min = "1";
    controls.port.max = "65535";
    add("username", input(value.username || "root"));
    controls.username.autocomplete = "off";
    const auth = el("select", "", "form-select");
    for (const key of ["password", "private_key"]) {
      const option = el("option", t(key));
      option.value = key;
      auth.append(option);
    }
    add("authentication", auth);
    const role = el("select", "", "form-select");
    for (const key of ["app", "worker"]) {
      const option = el("option", t("roles." + key));
      option.value = key;
      role.append(option);
    }
    role.value = value.role || "app";
    add("role", role);
    add("password", input("", "password"));
    controls.password.autocomplete = "new-password";
    const key = el("textarea", "", "form-control font-monospace fs-8");
    key.rows = 5;
    add("private_key", key);
    add("passphrase", input("", "password"));
    add("sudo_password", input("", "password"));
    add("fingerprint", input(value.fingerprint || ""));
    controls.fingerprint.placeholder = "SHA256:…";
    const credentialFields = ["password", "private_key", "passphrase", "sudo_password"];
    auth.onchange = () => {
      for (const key of ["password", "private_key", "passphrase"]) {
        controls[key].closest(".col-12").hidden = auth.value === "password" ? key !== "password" : key === "password";
      }
    };
    auth.onchange();
    const help = el("p", t("bootstrap_help"), "text-muted fs-7 mt-4");
    form.append(help);
    const buttons = el("div", "", "d-flex flex-wrap gap-3 mt-5");
    form.append(buttons);
    const probe = button(t("observe_fingerprint"), async () => {
      const result = await write("/fingerprint", {
        address: controls.address.value.trim(),
        port: Number(controls.port.value || 22)
      });
      controls.fingerprint.value = result.fingerprint;
      App.toast(t("fingerprint_observed"));
    });
    buttons.append(probe);

    const read = () => ({
      label: controls.label.value.trim(),
      address: controls.address.value.trim(),
      port: Number(controls.port.value || 22),
      username: controls.username.value.trim(),
      role: controls.role.value,
      fingerprint: controls.fingerprint.value.trim(),
      ...(controls.authentication.value === "password"
        ? { password: controls.password.value }
        : { privateKey: controls.private_key.value, passphrase: controls.passphrase.value }),
      sudoPassword: controls.sudo_password.value
    });
    let baseline = JSON.stringify(read());
    const controller = {
      form,
      controls,
      buttons,
      read,
      isDirty: () => JSON.stringify(read()) !== baseline,
      markClean: () => {
        baseline = JSON.stringify(read());
      },
      clearSecrets: () =>
        credentialFields.forEach(k => {
          controls[k].value = "";
        })
    };
    forms.add(controller);
    return controller;
  }
  const addForm = connectionForm(enrollmentBody);
  const addSubmit = button(
    t("install_join"),
    async () => {
      if (!addForm.form.reportValidity()) return;
      const data = addForm.read();
      if (!data.fingerprint) {
        App.toast(t("fingerprint_required"), true);
        return;
      }
      if (!(await App.confirm(t("confirm_enroll") + "\n" + data.address + ":" + data.port + "\n" + data.fingerprint)))
        return;
      const operation = await write("/nodes", data);
      addForm.clearSecrets();
      addForm.markClean();
      enrollment.open = false;
      await nodePager.refresh();
      openOperation(operation);
      App.toast(t("accepted"));
    },
    "btn btn-primary"
  );
  addForm.buttons.append(addSubmit);
  addForm.form.onsubmit = event => {
    event.preventDefault();
    addSubmit.click();
  };
  const nodesHost = card(t("nodes")),
    operationsHost = card(t("operations")),
    detailHost = card(t("operation_detail"));
  detailHost.hidden = true;
  detailHost.dataset.vpsDetail = "1";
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
      const tr = appendRow(body, [node.label, connection, stateCell, release, menu]);
      tr.dataset.vpsNode = node.id;
      rows.set(node.id, { tr, node, stateCell, release, menu });
    }
  );
  function renderNodeState(target, node) {
    const routing = node.observed?.routing;
    const fresh = routing && Date.now() - new Date(routing.checkedAt).getTime() < 60000;
    const health = !routing
      ? ""
      : !fresh
        ? "stale"
        : routing.healthy
          ? routing.excluded
            ? "excluded"
            : "healthy"
          : "offline";
    const revision = node.state + ":" + health;
    if (target.dataset.vpsState === revision) return;
    target.dataset.vpsState = revision;
    target.replaceChildren(badge(node.state));
    if (routing) {
      target.append(el("span", t("health_states." + health), "d-block text-muted fs-8 mt-1"));
    }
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
      controls.append(button(t("detail"), () => openOperation(operation)));
      const tr = appendRow(body, [
        t("operations_actions." + operation.action),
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
    selectedOperation = operation.id;
    liveGeneration++;
    liveCursor = Math.max(0, Number(operation.sequence || 0) - 100);
    liveLog = el("pre", "", "bg-light p-4 rounded fs-8 font-monospace");
    liveLog.style.cssText = "white-space:pre-wrap;overflow:auto;max-height:280px;overflow-wrap:anywhere";
    liveLog.setAttribute("aria-live", "polite");
    liveLog.dataset.vpsLiveLog = "1";
    detailHost.hidden = false;
    eventsPager?.destroy();
    pagers.delete(eventsPager);
    detailHost.replaceChildren(el("h3", t("operation_detail"), "fs-4"));
    const progress = el("div", "", "mb-4");
    progress.dataset.vpsProgress = "1";
    detailHost.append(progress, el("h4", t("live_log"), "fs-6 mt-5"), liveLog);
    drawProgress(operation);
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
      el("span", t("steps." + operation.currentStep))
    );
    parent.append(heading);
    const bar = el("div", "", "progress h-8px mb-4"),
      fill = el("div", "", "progress-bar bg-primary");
    fill.style.width = operation.progress + "%";
    bar.setAttribute("role", "progressbar");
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
    const steps = el("ol", "", "ps-5 mb-4");
    for (const step of operation.steps || []) {
      const li = el("li", "", "mb-2");
      li.append(el("span", t("steps." + step.id) + " · "), badge(step.state));
      steps.append(li);
    }
    parent.append(steps);
    if (operation.error) {
      parent.append(
        el("p", t("errors." + operation.error.code), "text-warning fw-semibold text-break"),
        el("p", t("manual." + operation.error.manualAction), "text-muted fs-7")
      );
    }
    const controls = el("div", "", "d-flex flex-wrap gap-3");
    parent.append(controls);
    if (
      has("vps.provision") &&
      ["blocked", "failed", "cleanup_pending"].includes(operation.state) &&
      operation.error?.manualAction !== "none"
    )
      controls.append(
        button(t("retry"), async () => {
          await write("/operations/" + operation.id + "/retry");
          App.toast(t("accepted"));
        })
      );
    if (has("vps.provision") && ["queued", "running"].includes(operation.state))
      controls.append(
        button(t("cancel"), async () => {
          if (await App.confirm(t("confirm_cancel"))) await write("/operations/" + operation.id + "/cancel");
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
    detailHost.hidden = false;
    selectedOperation = null;
    liveGeneration++;
    liveLog = null;
    eventsPager?.destroy();
    pagers.delete(eventsPager);
    eventsPager = null;
    detailHost.replaceChildren(el("h3", node.label, "fs-4"), pretty(node));
    if (has("vps.inspect"))
      detailHost.append(
        button(t("inspect"), async () =>
          openOperation(await write("/nodes/" + node.id + "/inspect", { revision: node.revision }))
        )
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
        forms.delete(ui);
        body.remove();
        if (editor?.body === body) editor = null;
      }
    });
    editor = { body, record };
    ui.buttons.append(button(t("save"), () => save(false), "btn btn-primary"));
    if (has("vps.provision")) ui.buttons.append(button(t("save_rebuild"), () => save(true), "btn btn-light-primary"));
    async function save(rebuild) {
      if (!ui.form.reportValidity()) return;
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
        row.tr.firstElementChild.textContent = node.label;
        row.tr.children[1].textContent = node.address + ":" + node.port;
      }
    }
    for (const operation of data.operations || []) {
      const row = jobs.get(operation.id);
      if (row) {
        row.operation = operation;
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
