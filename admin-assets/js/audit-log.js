/** Admin change history and on-demand access to individual audit records. */
window.renderAuditLog = (panel, vi, watchJournal, canReadSystemLogs, canManageAlerts) => {
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    return element;
  };
  let ended = false,
    infinite = null;
  let filters = new URLSearchParams();
  const form = node("form", "", "row g-3 mb-5"),
    inputs = {};
  const heading = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-5");
  heading.append(node("h2", App.t("frontend.audit_log.admin_change_history"), "fs-2 fw-bold mb-0"));
  const statusDot = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  heading.append(statusDot);
  panel.replaceChildren(heading);
  for (const [key, title, type] of [
    ["q", App.t("table_presentation.search_audit"), "search"],
    ["resource", App.t("admin.resource"), "text"],
    ["action", App.t("admin.action"), "text"],
    ["actor", App.t("frontend.audit_log.actor_id"), "text"],
    ["requestId", App.t("frontend.audit_log.request_id"), "text"],
    ["target", App.t("frontend.audit_log.target_key"), "text"],
    ["from", App.t("frontend.audit_log.from"), "datetime-local"],
    ["to", App.t("frontend.audit_log.to"), "datetime-local"]
  ]) {
    const col = node("div", "", "col-12 col-md-4");
    const label = node("label", title, "form-label fs-7"),
      input = node("input", "", "form-control form-control-sm");
    input.type = type;
    input.id = "audit-filter-" + key;
    if (key === "q") input.maxLength = 120;
    if (key === "actor") input.pattern = "[a-fA-F0-9]{24}";
    label.htmlFor = input.id;
    if (key === "resource") input.placeholder = "config, user, addon, smtp, site-settings";
    col.append(label, input);
    form.append(col);
    inputs[key] = input;
  }
  const actions = node("div", "", "col-12 d-flex flex-wrap gap-2");
  const apply = node("button", App.t("frontend.audit_log.filter"), "btn btn-primary btn-sm");
  apply.type = "submit";
  const reset = node("button", App.t("frontend.audit_log.clear_filters"), "btn btn-light btn-sm");
  reset.type = "button";
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-light btn-sm");
  refresh.type = "button";
  refresh.setAttribute("aria-live", "polite");
  actions.append(apply, reset, refresh);
  const t = (key, vars) => App.t(`admin_journal_v2.${key}`, vars);
  const makeButton = (label, handler) => {
    const button = node("button", label, "btn btn-sm btn-light text-wrap text-break");
    button.type = "button";
    button.onclick = handler;
    return button;
  };
  const overdue = makeButton(t("overdue"), () => panelModal(overdue, t("overdue"), showOverdue));
  actions.append(overdue);
  if (canManageAlerts) {
    const settings = makeButton(t("alert_policy"), () => panelModal(settings, t("alert_policy"), showPolicy));
    actions.append(settings);
  }
  form.append(actions);
  const params = new URLSearchParams(location.search);
  const deepRequestId = params.get("requestId");
  const openId = /^[a-f0-9]{24}$/.test(params.get("auditId") || "") ? params.get("auditId") : null;
  if (openId) filters.set("auditId", openId);
  const resource = params.get("journalResource"),
    targetResource = params.get("journalTarget");
  if (["config", "user", "document-template"].includes(resource) && targetResource) {
    filters.set("journalResource", resource);
    filters.set("journalTarget", targetResource);
    inputs.resource.value = resource;
    inputs.target.value = targetResource;
  }
  if (deepRequestId && /^[A-Za-z0-9._:-]{1,160}$/.test(deepRequestId)) {
    inputs.requestId.value = deepRequestId;
    filters.set("requestId", deepRequestId);
  }
  panel.append(form);
  const wrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed align-middle gs-0 gy-4");
  table.style.minWidth = "0";
  table.style.tableLayout = "auto";
  table.classList.add("w-100");
  table.dataset.ui3Audit = "1";
  const head = node("thead"),
    tr = node("tr", "", "text-muted fw-bold fs-7");
  for (const [index, title] of [
    App.t("login_security.time"),
    App.t("admin.actor"),
    App.t("frontend.audit_log.action_target"),
    App.t("login_security.details")
  ].entries()) {
    const th = node("th", title);
    if (index !== 2) th.classList.add("d-none", "d-md-table-cell");
    tr.append(th);
  }
  head.append(tr);
  const body = node("tbody");
  table.append(head, body);
  wrap.append(table);
  panel.append(wrap);
  const active = () => !ended && panel.isConnected;
  let closeModal;
  function panelModal(trigger, title, initialize) {
    closeModal?.();
    const controller = new AbortController();
    const section = node("section", App.t("admin_journals.loading_details"));
    panel.append(section);
    const modal = App.editors.open(section, {
      record: true,
      title,
      trigger,
      onClose: () => {
        controller.abort();
        section.remove();
      }
    });
    closeModal = () => {
      controller.abort();
      modal?.dispose();
    };
    void initialize(section, controller.signal).catch(error => {
      if (!controller.signal.aborted && active()) section.textContent = error.message;
    });
  }
  async function showOverdue(section, signal) {
    const { data } = await App.request("/api/admin/audit/overdue", { signal });
    if (signal.aborted || !active()) return;
    section.replaceChildren(node("p", data.length ? t("overdue_window") : t("overdue_empty")));
    for (const entry of data) {
      const link = node(
        "a",
        entry.action + " · " + App.formatDateTime(entry.createdAt, vi ? "vi-VN" : "en-US"),
        "d-block text-break mb-2"
      );
      link.href = "/admin?tab=audit&auditId=" + encodeURIComponent(entry.id);
      section.append(link);
    }
  }
  async function showPolicy(section, signal) {
    const { data } = await App.request("/api/admin/audit/alert-policy", { signal });
    if (signal.aborted || !active()) return;
    let revision = data.revision;
    const form = node("form", "", "d-flex flex-column gap-4");
    const enabled = node("input", "", "form-check-input me-2");
    enabled.type = "checkbox";
    enabled.checked = data.enabled;
    const toggle = node("label", "", "form-check");
    toggle.append(enabled, t("alert_enabled"));
    form.append(toggle);
    const events = ["admin_role", "deployment_source", "credential_change", "restore_request"];
    const controls = events.map(event => {
      const label = node("label", "", "form-check");
      const box = node("input", "", "form-check-input me-2");
      box.type = "checkbox";
      box.checked = data.events.includes(event);
      box.value = event;
      label.append(box, t("alert_" + event));
      form.append(label);
      return box;
    });
    const members = node("textarea", data.recipients.join("\n"), "form-control");
    members.rows = 3;
    members.value = data.recipients.join("\n");
    const label = node("label", t("alert_recipients"), "form-label");
    label.append(members);
    const button = node("button", App.t("admin.save"), "btn btn-sm btn-primary align-self-start");
    button.type = "submit";
    form.append(label, button);
    const sample = node("select", "", "form-select");
    sample.setAttribute("aria-label", t("test_alert"));
    for (const event of events) {
      const option = node("option", t("alert_" + event));
      option.value = event;
      sample.append(option);
    }
    const tryButton = makeButton(t("test_alert"), async () => {
      tryButton.disabled = true;
      try {
        const answer = await App.request("/api/admin/audit/alert-policy/test", {
          method: "POST",
          body: { event: sample.value },
          signal
        });
        if (!signal.aborted && active()) App.toast(t("test_sent", { count: answer.data.sent }));
      } catch (error) {
        if (!signal.aborted) App.toast(error.message, true);
      } finally {
        tryButton.disabled = false;
      }
    });
    section.replaceChildren(form, sample, tryButton);
    form.onsubmit = async event => {
      event.preventDefault();
      button.disabled = true;
      try {
        const response = await App.request("/api/admin/audit/alert-policy", {
          method: "PUT",
          signal,
          body: {
            enabled: enabled.checked,
            revision,
            events: controls.filter(box => box.checked).map(box => box.value),
            recipients: members.value.split(/[\s,]+/).filter(Boolean)
          }
        });
        if (signal.aborted || !active()) return;
        revision = response.data.revision;
        App.toast(t("policy_saved"));
      } catch (error) {
        if (!signal.aborted) App.toast(error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  }
  const openDetails = new Map();
  const clearDetails = () => {
    for (const close of openDetails.values()) close();
    openDetails.clear();
  };
  function mountChanges(target, items) {
    return App.ui.snapshotTable({
      tableId: "admin.audit-changes",
      target,
      items,
      isActive: () => active() && target.isConnected,
      searchText: item => item.field,
      append: (rows, { target }) => {
        for (const change of rows) {
          const line = node("tr");
          line.append(node("td", change.field));
          for (const data of [change.before, change.after]) {
            const td = node("td");
            const pre = node("pre", value(data), "mb-0 text-break");
            pre.style.whiteSpace = "pre-wrap";
            td.append(pre);
            line.append(td);
          }
          target.append(line);
        }
      }
    });
  }
  const value = data =>
    data === null || data === undefined
      ? "—"
      : typeof data === "string"
        ? App.siteTime.jsonReplacer("", data)
        : JSON.stringify(data, App.siteTime.jsonReplacer, 2);
  function add(item, rowHost) {
    const row = node("tr");
    row.dataset.auditId = item._id;
    const timestamp = App.formatDateTime(item.createdAt, vi ? "vi-VN" : "en-US");
    row.append(node("td", timestamp, "fs-7 text-nowrap d-none d-md-table-cell"));
    const actorInfo = item.actorSnapshot || item.actor;
    const actor = node(
      "td",
      actorInfo?.name || actorInfo?.email || actorInfo?.username || App.t("frontend.audit_log.system_deleted_account"),
      "fs-7 text-break d-none d-md-table-cell"
    );
    if (actorInfo?.id || actorInfo?._id) {
      const small = node("small", actorInfo.email || actorInfo.id || actorInfo._id, "d-block text-muted");
      small.title = actorInfo.id || actorInfo._id;
      actor.append(small);
    }
    row.append(actor);
    const target = node("td", "", "fs-7 text-break");
    const actionLabel =
      window.QuangLogFormatter?.auditAction(item.action, key => App.t(`log_format.${key}`)) || item.action;
    const actionText = node("div", actionLabel, "fw-semibold text-break");
    actionText.title = item.action;
    actionText.style.overflowWrap = "anywhere";
    target.append(actionText);
    const targetText = node("small", item.resource + (item.target ? " · " + item.target : ""), "d-block text-muted");
    targetText.style.overflowWrap = "anywhere";
    targetText.title = item.target || "";
    target.append(targetText);
    const mobileMeta = node(
      "small",
      timestamp +
        " · " +
        (actorInfo?.name ||
          actorInfo?.email ||
          actorInfo?.username ||
          App.t("frontend.audit_log.system_deleted_account")),
      "d-block d-md-none text-muted mt-2"
    );
    target.append(mobileMeta);
    if (item.requestId) target.append(node("small", item.requestId, "d-block text-muted"));
    row.append(target);
    const cell = node("td", "", "d-none d-md-table-cell");
    cell.append(detailDisclosure(item._id));
    const mobileDetails = detailDisclosure(item._id);
    mobileDetails.classList.add("d-md-none", "mt-2");
    target.append(mobileDetails);
    if (openId === item._id)
      (window.matchMedia("(max-width: 767px)").matches ? mobileDetails : cell.firstElementChild).open = true;
    row.append(cell);
    rowHost.append(row);
  }
  function detailDisclosure(id) {
    const details = node("details");
    const content = node("div", "", "mt-3 text-break");
    content.style.overflowWrap = "anywhere";
    details.append(
      node("summary", App.t("frontend.audit_log.view_changes"), "text-primary cursor-pointer fs-7"),
      content
    );
    async function load() {
      if (!active() || !details.isConnected || !details.open) return;
      const controller = new AbortController();
      let pager;
      const close = () => {
        controller.abort();
        pager?.destroy();
        openDetails.delete(details);
      };
      openDetails.get(details)?.();
      openDetails.set(details, close);
      content.replaceChildren(node("p", App.t("admin_journals.loading_details"), "text-muted"));
      try {
        const configKey = filters.get("journalResource") === "config" ? filters.get("journalTarget") : "";
        const suffix = configKey ? "?" + new URLSearchParams({ configKey }) : "";
        const response = await App.request("/api/admin/audit/" + encodeURIComponent(id) + suffix, {
          signal: controller.signal
        });
        if (!active() || !details.isConnected || !details.open || controller.signal.aborted) return;
        content.replaceChildren();
        pager = showDetails(content, response.data);
      } catch (error) {
        if (!active() || !details.isConnected || !details.open || controller.signal.aborted) return;
        const retry = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light");
        retry.type = "button";
        retry.onclick = load;
        content.replaceChildren(node("p", error.message, "text-danger"), retry);
      }
    }
    details.addEventListener("toggle", () => {
      if (details.open) {
        if (!openDetails.has(details)) void load();
      } else {
        openDetails.get(details)?.();
        content.replaceChildren();
      }
    });
    return details;
  }
  function showDetails(content, item) {
    let pager;
    if (item.operation) {
      const operation = item.operation;
      const badge = node("p", t("operation_status", { status: t("status_" + operation.status) }), "fw-semibold mb-2");
      content.append(badge);
      if (operation.receipt) {
        const receipt = operation.receipt;
        const status = receipt.workflowConclusion || "pending";
        const label = App.t(`update_management.labels.${status}`);
        content.append(
          node(
            "p",
            App.t("recovery_center.receipt", {
              workflow: label === "update_management.labels." + status ? status : label,
              activation: App.t(["recovery_center", receipt.activation].join(".")),
              at: receipt.observedAt ? App.formatDateTime(receipt.observedAt, vi ? "vi-VN" : "en-US") : ""
            }),
            "fw-semibold text-break my-2"
          )
        );
        if (receipt.coordinator)
          content.append(
            node(
              "p",
              receipt.activation === "verified"
                ? App.t("recovery_center.verified_pending")
                : App.t("recovery_center.unverified_pending"),
              "text-warning-emphasis fw-semibold"
            )
          );
      }
      const facts = [
        ["task_started", operation.startedAt && App.formatDateTime(operation.startedAt, vi ? "vi-VN" : "en-US")],
        ["task_finished", operation.finishedAt && App.formatDateTime(operation.finishedAt, vi ? "vi-VN" : "en-US")],
        ["task_stage", operation.stage],
        ["task_error", operation.errorCode],
        ["node", operation.nodeId],
        ["baseline_sha", operation.baselineSha],
        ["target_sha", operation.targetSha],
        ["runtime_sha", operation.runtimeSha]
      ];
      for (const [label, value] of facts)
        if (value) content.append(node("small", t(label) + " " + value, "d-block text-break"));
      if (operation.taskId) {
        const link = node("a", t("open_task"), "btn btn-sm btn-light-primary mb-3");
        link.href = "/admin?tab=tasks&task=" + encodeURIComponent(operation.taskId);
        content.append(link);
      }
    }
    if (item.changes?.length) {
      const changeWrap = node("div", "", "table-responsive"),
        changes = node("table", "", "table table-sm table-bordered fs-7");
      const titleRow = node("tr");
      for (const title of [
        App.t("frontend.audit_log.field"),
        App.t("frontend.audit_log.before"),
        App.t("frontend.audit_log.after")
      ])
        titleRow.append(node("th", title));
      const changeHead = node("thead");
      changeHead.append(titleRow);
      changes.append(changeHead);
      const target = changes.createTBody();
      changeWrap.append(changes);
      content.append(changeWrap);
      pager = mountChanges(target, item.changes);
    } else
      content.append(
        node(
          "p",
          App.t("frontend.audit_log.no_before_after_values_legacy_entry_non_mutating_action_or_unchan"),
          "text-muted fs-7"
        )
      );
    if (item.metadata) {
      content.append(node("h4", App.t("frontend.audit_log.additional_information"), "fs-7"));
      const pre = node("pre", value(item.metadata), "text-break fs-7");
      pre.style.whiteSpace = "pre-wrap";
      content.append(pre);
    }
    content.append(
      node(
        "small",
        App.t("admin_journals.audit_context", {
          ip: item.ip || "—",
          requestId: item.requestId || "—"
        }),
        "text-muted d-block"
      )
    );
    content.append(node("small", t("record_id") + " " + item._id, "text-muted d-block"));
    if (item.deviceLabel) content.append(node("small", item.deviceLabel, "text-muted d-block text-break"));
    if (item.requestId && canReadSystemLogs) {
      const link = node("a", App.t("admin_journals.related_system"), "btn btn-sm btn-light-primary mt-2");
      link.href = "/admin?tab=logs&requestId=" + encodeURIComponent(item.requestId);
      content.append(link);
    }
    return pager;
  }
  const reload = () => {
    if (!active()) return Promise.resolve();
    refresh.textContent = App.t("login_security.refresh");
    return infinite?.reload(Object.fromEntries(filters)) || Promise.resolve();
  };
  function filter() {
    const next = new URLSearchParams();
    for (const [key, input] of Object.entries(inputs))
      if (input.value.trim()) {
        if (key === "from" || key === "to") {
          const date = new Date(App.siteTime.parseInput(input.value));
          if (!Number.isFinite(date.getTime())) return;
          next.set(key, date.toISOString());
        } else next.set(key, input.value.trim());
      }
    if (next.has("from") && next.has("to") && next.get("from") > next.get("to")) {
      App.toast(App.t("admin_p0.log_invalid_range"), true);
      return;
    }
    const url = new URL(location.href);
    for (const key of ["requestId", "auditId", "journalResource", "journalTarget"]) url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
    filters = next;
    void reload();
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    filter();
  });
  reset.addEventListener("click", () => {
    for (const input of Object.values(inputs)) input.value = "";
    filter();
  });
  refresh.addEventListener("click", reload);
  infinite = window.App.ui.dataTable({
    tableId: "admin.audit",
    target: body,
    mode: "cursor",
    query: Object.fromEntries(filters),
    isActive: active,
    fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams({ ...query, view: "summary" });
      params.set("limit", String(limit));
      if (numbered) params.set("page", String(page));
      else if (cursor) params.set("cursor", cursor);
      return window.App.request("/api/admin/audit?" + params, { signal }).then(response => response.data);
    },
    beforeRender: clearDetails,
    append: (items, { target }) => items.forEach(item => add(item, target))
  });
  const unwatch = watchJournal("admin:audit", statusDot, refresh, active);
  return () => {
    ended = true;
    closeModal?.();
    unwatch();
    clearDetails();
    infinite.destroy();
  };
};
