"use strict";
window.renderDatabaseGovernance = async (host, database, collection, isAlive, has) => {
  const tr = key => App.t(["database_governance", key].join("."));
  const el = (tag, value = "", className = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = value;
    return node;
  };
  const base = "/api/admin/core/database-explorer/governance/";
  const scope = { database, collection };
  const get = async (name, data = {}, signal) =>
    (await App.request(base + name + "?" + new URLSearchParams({ ...scope, ...data }), { signal })).data;
  const post = async (name, data) =>
    (await App.request(base + name, { method: "POST", body: { ...scope, ...data } })).data;
  let disposed = false,
    generation = 0,
    infinite = null;
  const active = () => !disposed && isAlive() && host.isConnected;
  const root = el("div", "", "card card-flush border border-gray-200 mt-5");
  root.dataset.dbGovernance = "1";
  const header = el("div", "", "card-header align-items-center");
  header.append(el("h4", tr("title"), "card-title fs-4 fw-bold"));
  const body = el("div", "", "card-body pt-0");
  const nav = el(
    "div",
    "",
    "nav nav-tabs flex-nowrap overflow-auto text-nowrap nav-line-tabs nav-line-tabs-2x fw-semibold fs-6 mb-5"
  );
  nav.dataset.uiTablist = "1";
  nav.setAttribute("aria-label", tr("title"));
  const panel = el("div");
  body.append(nav, panel);
  root.append(header, body);
  host.append(root);
  const allowed = [
    ["backup", "backups.read"],
    ["approvals", "database.governance.read"],
    ["audit", "database.governance.read"]
  ].filter(([, grant]) => has("database.governance.read") && has(grant));
  const makeButton = (title, style = "btn-light-primary") => {
    const button = el("button", title, "btn btn-sm " + style);
    button.type = "button";
    return button;
  };
  const field = (caption, input) => {
    const wrapper = el("label", "", "d-flex flex-column gap-1 mb-3");
    wrapper.append(el("span", caption, "form-label fw-semibold"), input);
    return wrapper;
  };
  const textInput = (placeholder, value = "") => {
    const input = el("input", "", "form-control form-control-sm form-control-solid");
    input.placeholder = placeholder;
    input.value = value;
    return input;
  };
  const warning = error => {
    if (active()) App.toast(error.message, true);
  };
  const mutate = async (operation, payload, confirmation) => {
    if (!active() || !(await App.ensureRecentAuth()) || !active()) return false;
    if (!(await App.confirm(confirmation)) || !active()) return false;
    try {
      await post(operation, payload);
      if (!active()) return false;
      App.toast(tr("success"));
      return true;
    } catch (error) {
      warning(error);
      return false;
    }
  };
  const clear = () => {
    generation++;
    infinite?.destroy();
    infinite = null;
    panel.replaceChildren();
  };
  function pager(container, endpoint, draw) {
    const tableWrap = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed align-middle gy-3 mb-0");
    const head = el("thead");
    const header = el("tr");
    const captions = endpoint === "approvals" ? [tr("requests_title"), App.t("admin.actions")] : [tr("tab_audit")];
    for (const caption of captions) {
      const th = el("th", caption);
      th.scope = "col";
      header.append(th);
    }
    head.append(header);
    const body = el("tbody");
    table.append(head, body);
    tableWrap.append(table);
    container.append(tableWrap);
    const epoch = generation;
    table.dataset.dbGovernanceTable = endpoint;
    infinite = App.ui.dataTable({
      tableId: endpoint === "approvals" ? "admin.database-approvals" : "admin.database-governance-audit",
      target: body,
      mode: "cursor",
      search: true,
      isActive: () => active() && generation === epoch,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        get(endpoint, { limit, q: query.q || "", ...(numbered ? { page } : { cursor: cursor || "0" }) }, signal),
      append: (items, { target }) => {
        for (const entry of items) target.append(draw(entry));
      },
      onError: warning
    });
  }

  function backupView() {
    const host = el("div");
    host.append(el("p", tr("backup_note"), "text-muted fs-8 mb-4"));
    const status = el("div", "", "row g-3");
    const list = el("div", "", "table-responsive mt-4");
    const refresh = makeButton(tr("refresh"));
    const load = async () => {
      const epoch = generation;
      try {
        const info = await get("overview");
        if (!active() || epoch !== generation) return;
        status.replaceChildren();
        for (const [caption, value] of [
          [tr("backup_count"), info.backupCount],
          [tr("snapshot_retention"), info.snapshotRetentionDays + " " + tr("days")],
          [tr("approval_expiry"), info.approvalExpiryHours + " " + tr("hours")],
          [tr("evidence_retention"), info.approvalEvidenceDays + " " + tr("days")],
          [
            tr("last_check"),
            info.latestVerification?.checkedAt
              ? new Date(info.latestVerification.checkedAt).toLocaleString() +
                (info.latestVerification.success ? " ✓" : " !")
              : tr("not_verified")
          ]
        ]) {
          const col = el("div", "", "col-6 col-lg-4");
          const card = el("div", "", "border rounded p-4 h-100");
          card.append(el("div", caption, "fs-8 text-muted"), el("div", String(value), "fs-6 fw-bold text-break"));
          col.append(card);
          status.append(col);
        }
        if (infinite) {
          await infinite.setItems(info.backups);
          return;
        }
        const table = el("table", "", "table table-row-dashed align-middle gy-3");
        const thead = el("thead");
        const header = el("tr");
        for (const caption of [
          App.adminUI.tableText("backup_id"),
          App.t("login_security.time"),
          App.t("frontend.core_platform.size")
        ]) {
          const th = el("th", caption);
          th.scope = "col";
          header.append(th);
        }
        thead.append(header);
        const tbody = el("tbody");
        table.append(thead, tbody);
        list.replaceChildren(table);
        infinite = App.ui.snapshotTable({
          tableId: "admin.database-governance-backups",
          target: tbody,
          items: info.backups,
          isActive: () => active() && epoch === generation,
          searchText: item => item.id,
          append: (items, { target }) => {
            for (const item of items) {
              const row = el("tr");
              row.append(
                el("td", String(item.id), "fs-8 text-break"),
                el("td", item.createdAt ? new Date(item.createdAt).toLocaleString() : "—", "fs-8"),
                el("td", (item.sizeBytes / 1024 / 1024).toFixed(1) + " MB", "fs-8 text-end")
              );
              target.append(row);
            }
          }
        });
      } catch (error) {
        warning(error);
      }
    };
    refresh.addEventListener("click", () => void load());
    host.append(refresh, status, list);
    panel.append(host);
    void load();
  }
  function approvalsView() {
    const host = el("div");
    host.append(el("p", tr("two_person_note"), "text-muted fs-8 mb-4"));
    const form = el("div", "", "row g-3");
    const documentId = textInput(tr("document_id_placeholder"));
    const snapshotId = textInput(tr("snapshot_id_placeholder"));
    const revision = textInput(tr("revision_placeholder"));
    const justification = el("textarea", "", "form-control form-control-solid");
    justification.rows = 3;
    justification.placeholder = tr("reason_placeholder");
    justification.maxLength = 240;
    if (typeof window.autosize === "function") window.autosize(justification);
    const columns = [
      [tr("document_id"), documentId],
      [tr("snapshot_id"), snapshotId],
      [tr("revision"), revision],
      [tr("reason"), justification]
    ];
    for (const [caption, control] of columns) {
      const col = el("div", "", "col-12 col-lg-6");
      col.append(field(caption, control));
      form.append(col);
    }
    const submit = makeButton(tr("request"), "btn-primary");
    submit.hidden = !has("database.governance.request");
    submit.addEventListener("click", async () => {
      if (!justification.value.trim() || !documentId.value.trim() || !snapshotId.value.trim()) {
        App.toast(tr("required"), true);
        return;
      }
      const revisionValue = revision.value.trim() || null;
      const success = await mutate(
        "request",
        {
          id: documentId.value.trim(),
          backupId: snapshotId.value.trim(),
          revision: revisionValue,
          reason: justification.value
        },
        tr("confirm_request")
      );
      if (success) {
        justification.value = "";
        if (active()) void activate("approvals", true);
      }
    });
    form.append(submit);
    const heading = el("div", "", "d-flex gap-3 align-items-center mt-6 mb-3");
    heading.append(el("h5", tr("requests_title"), "fs-5 fw-semibold mb-0"));
    const refresh = makeButton(tr("refresh"));
    heading.append(refresh);
    const results = el("div");
    host.append(form, heading, results);
    panel.append(host);
    const makeRow = item => {
      const row = el("tr");
      const text = el("td", "", "fs-8 text-break");
      text.append(
        el("div", item.status + " · " + new Date(item.createdAt).toLocaleString(), "fw-semibold"),
        el("div", tr("snapshot_id") + ": " + item.backupId),
        el("div", tr("document_id") + ": " + item.documentId),
        el("div", item.reason, "text-muted")
      );
      const actions = el("td", "", "text-end");
      const act = (title, style, action, confirm, requiredGrant) => {
        if (!has(requiredGrant)) return;
        const button = makeButton(title, style);
        button.classList.add("mb-1", "ms-1");
        button.addEventListener("click", async () => {
          const success = await mutate(action, { approvalId: item.id }, confirm);
          if (success) void activate("approvals", true);
        });
        actions.append(button);
      };
      if (item.status === "pending" && new Date(item.expiresAt).getTime() > Date.now()) {
        act(tr("approve"), "btn-light-success", "approve", tr("confirm_approve"), "database.governance.approve");
        act(tr("reject"), "btn-light-danger", "reject", tr("confirm_reject"), "database.governance.approve");
      } else if (item.status === "approved" && new Date(item.expiresAt).getTime() > Date.now()) {
        if (has("database.write"))
          act(tr("execute"), "btn-light-warning", "execute", tr("confirm_execute"), "database.governance.execute");
      }
      row.append(text, actions);
      return row;
    };
    const reload = () => {
      generation++;
      infinite?.destroy();
      infinite = null;
      results.replaceChildren();
      pager(results, "approvals", makeRow);
    };
    refresh.addEventListener("click", reload);
    pager(results, "approvals", makeRow);
    const onPick = event => {
      const item = event.detail || {};
      if (!active() || item.database !== database || item.collection !== collection) return;
      documentId.value = item.id || "";
      snapshotId.value = item.backupId || "";
      revision.value = item.revision || "";
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener("database:restore-request", onPick);
    pickCleanup = () => window.removeEventListener("database:restore-request", onPick);
    if (prefill) onPick({ detail: prefill });
  }
  function auditView() {
    const container = el("div");
    panel.append(el("p", tr("audit_note"), "text-muted fs-8"));
    panel.append(container);
    pager(container, "audit", item => {
      const row = el("tr");
      const body = el("td", "", "fs-8 text-break");
      body.append(
        el("div", item.action + " · " + new Date(item.createdAt).toLocaleString(), "fw-semibold"),
        el("div", (item.actor || "—") + " · " + item.requestId, "text-muted"),
        el("pre", JSON.stringify(item.metadata || {}, null, 2), "small text-muted text-break")
      );
      row.append(body);
      return row;
    });
  }
  let current = "",
    pickCleanup = null,
    prefill = null;
  const activate = (name, force = false) => {
    if (!active() || (name === current && !force)) return;
    pickCleanup?.();
    pickCleanup = null;
    current = name;
    clear();
    for (const link of nav.children) {
      link.classList.toggle("active", link.dataset.mode === name);
      link.setAttribute("aria-selected", String(link.dataset.mode === name));
    }
    if (name === "backup") backupView();
    else if (name === "approvals") approvalsView();
    else auditView();
  };
  for (const [name] of allowed) {
    const link = el("a", tr("tab_" + name), "nav-link flex-shrink-0");
    link.href = "#";
    link.role = "tab";
    link.dataset.mode = name;
    link.addEventListener("click", event => {
      event.preventDefault();
      activate(name);
    });
    nav.append(link);
  }
  const handlePick = event => {
    const item = event.detail || {};
    if (!active() || item.database !== database || item.collection !== collection) return;
    prefill = item;
    activate("approvals", true);
  };
  window.addEventListener("database:restore-request", handlePick);
  if (allowed.length) activate(allowed[0][0]);
  return () => {
    disposed = true;
    window.removeEventListener("database:restore-request", handlePick);
    pickCleanup?.();
    clear();
  };
};
