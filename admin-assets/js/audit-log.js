/** Admin history: filtered cursor pagination, private socket invalidation and reconnect sync. */
window.renderAuditLog = (panel, vi) => {
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    return element;
  };
  const socket = window.App?.socket;
  let ended = false,
    infinite = null;
  let filters = new URLSearchParams(),
    seen = new Set();
  const form = node("form", "", "row g-3 mb-5"),
    inputs = {};
  const heading = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-5");
  heading.append(node("h2", App.t("frontend.audit_log.admin_change_history"), "fs-2 fw-bold mb-0"));
  const statusDot = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  statusDot.setAttribute("aria-label", App.t("frontend.audit_log.connecting"));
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
    label.htmlFor = input.id;
    if (key === "resource") input.placeholder = "config, user, addon, smtp, site-settings";
    col.append(label, input);
    form.append(col);
    inputs[key] = input;
  }
  const actions = node("div", "", "col-12 d-flex gap-2");
  const apply = node("button", App.t("frontend.audit_log.filter"), "btn btn-primary btn-sm");
  apply.type = "submit";
  const reset = node("button", App.t("frontend.audit_log.clear_filters"), "btn btn-light btn-sm");
  reset.type = "button";
  actions.append(apply, reset);
  form.append(actions);
  const deepRequestId = new URLSearchParams(location.search).get("requestId");
  if (deepRequestId && /^[A-Za-z0-9._:-]{1,160}$/.test(deepRequestId)) {
    inputs.requestId.value = deepRequestId;
    filters.set("requestId", deepRequestId);
  }
  panel.append(form);
  const status = node("div", "", "text-muted fs-7 mb-3");
  const statusCount = node("span", "0 " + App.t("frontend.audit_log.entries"));
  status.setAttribute("aria-live", "polite");
  status.append(statusCount);
  panel.append(status);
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
  const changeTables = new Map();
  const clearChangeTables = () => {
    for (const pager of changeTables.values()) pager.destroy();
    changeTables.clear();
  };
  function mountChanges(details, items) {
    if (!items?.length) return;
    details.addEventListener("toggle", () => {
      if (!active() || !details.isConnected || !details.open || changeTables.has(details)) return;
      const target = details.querySelector("tbody");
      const pager = App.ui.snapshotTable({
        tableId: "admin.audit-changes",
        target,
        items,
        isActive: () => active() && details.isConnected,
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
      changeTables.set(details, pager);
    });
  }
  const value = data =>
    data === null || data === undefined ? "—" : typeof data === "string" ? data : JSON.stringify(data, null, 2);
  function add(item, rowHost) {
    if (seen.has(item._id)) return;
    seen.add(item._id);
    const row = node("tr");
    row.dataset.auditId = item._id;
    const timestamp = App.formatDateTime(item.createdAt, vi ? "vi-VN" : "en-US");
    row.append(node("td", timestamp, "fs-7 text-nowrap d-none d-md-table-cell"));
    const actorInfo = item.actorSnapshot || item.actor;
    const actor = node(
      "td",
      actorInfo?.name || actorInfo?.email || App.t("frontend.audit_log.system_deleted_account"),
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
      timestamp + " · " + (actorInfo?.name || actorInfo?.email || App.t("frontend.audit_log.system_deleted_account")),
      "d-block d-md-none text-muted mt-2"
    );
    target.append(mobileMeta);
    row.append(target);
    const cell = node("td", "", "d-none d-md-table-cell"),
      details = node("details"),
      summary = node("summary", App.t("frontend.audit_log.view_changes"), "text-primary cursor-pointer fs-7");
    details.append(summary);
    const content = node("div", "", "mt-3 text-break");
    content.style.overflowWrap = "anywhere";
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
      changes.append(node("tbody"));
      changeWrap.append(changes);
      content.append(changeWrap);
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
      node("small", "IP: " + (item.ip || "—") + " · Request: " + (item.requestId || "—"), "text-muted d-block")
    );
    if (item.userAgent) content.append(node("small", item.userAgent, "text-muted d-block"));
    details.append(content);
    cell.append(details);
    const mobileDetails = details.cloneNode(true);
    mobileDetails.classList.add("d-md-none", "mt-2");
    target.append(mobileDetails);
    mountChanges(details, item.changes);
    mountChanges(mobileDetails, item.changes);
    row.append(cell);
    rowHost.append(row);
  }
  const refresh = () => {
    if (!active()) return Promise.resolve();
    return infinite?.reload(Object.fromEntries(filters)) || Promise.resolve();
  };
  function filter() {
    const next = new URLSearchParams();
    for (const [key, input] of Object.entries(inputs))
      if (input.value.trim()) {
        if (key === "from" || key === "to") {
          const date = new Date(input.value);
          if (!Number.isFinite(date.getTime())) return;
          next.set(key, date.toISOString());
        } else next.set(key, input.value.trim());
      }
    filters = next;
    void refresh();
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    filter();
  });
  reset.addEventListener("click", () => {
    form.reset();
    filter();
  });
  infinite = window.App.ui.dataTable({
    tableId: "admin.audit",
    target: body,
    mode: "cursor",
    query: Object.fromEntries(filters),
    isActive: active,
    fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams(query);
      params.set("limit", String(limit));
      if (numbered) params.set("page", String(page));
      else if (cursor) params.set("cursor", cursor);
      return window.App.request("/api/admin/audit?" + params, { signal }).then(response => response.data);
    },
    beforeRender: () => {
      clearChangeTables();
      seen.clear();
      statusCount.textContent = "0 " + App.t("frontend.audit_log.entries");
    },
    append: (items, { target }) => {
      items.forEach(item => add(item, target));
      statusDot.className = "bullet bullet-dot h-10px w-10px " + (socket?.connected ? "bg-success" : "bg-danger");
      statusDot.setAttribute("aria-label", socket?.connected ? App.t("activity.realtime") : App.t("activity.offline"));
      statusCount.textContent = seen.size + App.t("frontend.audit_log.entries_2");
    },
    onError: error => window.App.toast(error.message, true)
  });
  const sync = () => {
    if (active()) void infinite?.refresh();
  };
  const disconnect = () => {
    if (!active()) return;
    statusDot.className = "bullet bullet-dot bg-danger h-10px w-10px";
    statusDot.setAttribute("aria-label", App.t("activity.offline"));
  };
  const visible = () => {
    if (!document.hidden) sync();
  };
  socket?.on("admin:audit", sync);
  socket?.on("connect", sync);
  socket?.on("disconnect", disconnect);
  document.addEventListener("visibilitychange", visible);
  return () => {
    ended = true;
    clearChangeTables();
    infinite?.destroy();
    socket?.off("admin:audit", sync);
    socket?.off("connect", sync);
    socket?.off("disconnect", disconnect);
    document.removeEventListener("visibilitychange", visible);
  };
};
