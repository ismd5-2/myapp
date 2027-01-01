"use strict";

window.renderCoreIncidents = async ({
  fmt,
  has,
  host,
  loadScript,
  node,
  request,
  root,
  tableShell,
  isActive,
  onCleanup
}) => {
  await Promise.all([
    loadScript("/api/admin/assets/js/log-formatter.js"),
    loadScript("/api/admin/assets/js/incident-center.js"),
    loadScript("/api/admin/assets/js/incident-filters.js")
  ]);
  if (!isActive()) return;
  let center;
  let searchTimer;
  const sheet = node("link");
  sheet.rel = "stylesheet";
  sheet.href = "/api/admin/assets/css/incident-center.css?v=" + encodeURIComponent(root.dataset.release || "dev");
  const list = node("section", "", "incident-list");
  list.setAttribute("aria-label", App.t("frontend.core_platform.incidents"));
  host.append(sheet, list);
  const api = "/api/admin/core/incidents";
  const t = (key, vars) => App.t(["admin_roadmap", key].join("."), vars);
  const label = (key, vars) => App.t(`incidents_v2.${key}`, vars);
  const ui = window.incidentFiltersUI({
    host: list,
    node,
    has,
    request,
    changed: filterChanged,
    getFilters: () => filters(),
    refresh: () => reload()
  });
  const { status, severity, assignment, search, extra, sort, group, grouped, icon } = ui;
  const controls = { status, severity, assignment, q: search, ...extra };
  const filters = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
  ui.sync(filters());
  const writable = has("incidents.write");
  const controlsHost = node("div", "", "incident-controls");
  const reviewHost = node("section", "", "incident-review");
  list.append(controlsHost, reviewHost);
  const incidentActive = () => isActive() && list.isConnected;
  let filterVersion = 0;
  let selected = new Set(),
    allResults = false,
    visiblePage = [],
    total = 0;
  const statusTarget = ui.select(
    t("bulk_status"),
    ["investigating", "monitoring", "resolved", "ignored", "open"].map(value => [value, label("status_" + value)])
  );
  const bulk = node("div", "", "incident-bulk");
  const targetField = node("div", "", "incident-target");
  targetField.append(statusTarget);
  const selectPage = node("button", t("select_page"), "btn btn-sm btn-light");
  const selectAll = node("button", t("select_filtered"), "btn btn-sm btn-light");
  const clear = node("button", t("clear_selection"), "btn btn-sm btn-light");
  const apply = node("button", t("bulk_update"), "btn btn-sm btn-primary");
  apply.dataset.incidentBulk = "1";
  const counter = node("span", "", "text-muted");
  counter.setAttribute("role", "status");
  const proposal = node("button", t("group_preview"), "btn btn-sm btn-light-primary");
  proposal.dataset.incidentGrouping = "1";
  proposal.prepend(icon("element-11"));
  if (writable) {
    controlsHost.append(selectPage, selectAll, proposal);
    list.insertBefore(bulk, reviewHost);
    bulk.append(counter, clear, targetField, apply);
  }
  let bulkBusy = false;
  let pendingBatch;
  try {
    pendingBatch = JSON.parse(sessionStorage.getItem("admin.incidents.batch") || "null");
  } catch {}
  const trashSelected = node("button", t("bulk_trash"), "btn btn-sm btn-light-danger");
  trashSelected.dataset.incidentTrash = "1";
  const resumeBatch = node("button", t("bulk_resume"), "btn btn-sm btn-light-primary");
  if (writable && has("trash.write")) bulk.append(trashSelected);
  if (writable) bulk.append(resumeBatch);
  const rememberBatch = value => {
    pendingBatch = value;
    try {
      if (value) sessionStorage.setItem("admin.incidents.batch", JSON.stringify(value));
      else sessionStorage.removeItem("admin.incidents.batch");
    } catch {}
  };
  const syncSelection = () => {
    const count = allResults ? total : selected.size;
    counter.textContent = pendingBatch
      ? t("bulk_progress", { count: pendingBatch.processed || 0, total: pendingBatch.total })
      : t("selected_count", { count });
    bulk.hidden = !count && !pendingBatch;
    targetField.hidden = apply.hidden = trashSelected.hidden = clear.hidden = Boolean(pendingBatch);
    statusTarget.disabled = bulkBusy;
    apply.disabled = bulkBusy || Boolean(pendingBatch) || !count;
    trashSelected.disabled = apply.disabled;
    resumeBatch.hidden = !pendingBatch;
    resumeBatch.disabled = bulkBusy;
    clear.disabled = bulkBusy || !count;
    selectPage.disabled = bulkBusy || shell.body.inert || !visiblePage.length;
    selectAll.disabled = bulkBusy || shell.body.inert || !total;
    for (const check of shell.body.querySelectorAll("[data-incident-select]")) {
      check.disabled = bulkBusy || allResults || shell.body.inert;
      check.checked = allResults || selected.has(check.value);
      check.closest("tr").classList.toggle("incident-selected", check.checked);
    }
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
  async function runBatch() {
    while (pendingBatch && incidentActive()) {
      const result = await request(api + "/bulk/" + pendingBatch.id + "/apply", {
        method: "POST",
        body: { step: pendingBatch.step || 0 }
      });
      if (result.done !== false) {
        App.toast(t("bulk_result", result));
        rememberBatch(null);
        if (incidentActive()) {
          clearSelection();
          await reload();
        }
        return;
      }
      rememberBatch({
        ...pendingBatch,
        step: result.step,
        processed: result.updated + result.skipped + result.unchanged
      });
      if (incidentActive()) syncSelection();
    }
  }
  async function bulkAction(action) {
    if (bulkBusy || pendingBatch || (!selected.size && !allResults)) return;
    const version = filterVersion;
    const selection = {
      action,
      ids: [...selected],
      all: allResults,
      filters: { ...filters(), group },
      status: statusTarget.value
    };
    bulkBusy = true;
    syncSelection();
    try {
      const note = action === "trash" ? "" : await App.prompt(t("bulk_note"), "");
      if (typeof note !== "string" || !incidentActive() || version !== filterVersion) return;
      const data = await request(api + "/bulk/preview", {
        method: "POST",
        body: { ...selection, note }
      });
      if (!incidentActive() || version !== filterVersion) return;
      const message =
        action === "trash"
          ? t("bulk_trash_confirm", { count: data.total })
          : t("bulk_confirm", { count: data.total, status: App.t(`incidents_v2.status_${data.status}`) });
      if (!(await App.confirm(message)) || !(await App.ensureRecentAuth()) || !isActive()) return;
      rememberBatch({ id: data.id, step: data.step || 0, total: data.total });
      await runBatch();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      bulkBusy = false;
      if (incidentActive()) syncSelection();
    }
  }
  apply.addEventListener("click", () => bulkAction("status"));
  trashSelected.addEventListener("click", () => bulkAction("trash"));
  resumeBatch.addEventListener("click", async () => {
    if (bulkBusy || !pendingBatch) return;
    bulkBusy = true;
    syncSelection();
    try {
      if (await App.ensureRecentAuth()) await runBatch();
    } catch (error) {
      if ([403, 404, 409].includes(error.status || error.statusCode)) rememberBatch(null);
      App.toast(error.message, true);
    } finally {
      bulkBusy = false;
      if (incidentActive()) syncSelection();
    }
  });
  proposal.addEventListener("click", async () => {
    proposal.disabled = true;
    const scope = { ...filters(), group };
    const version = filterVersion;
    try {
      const result = await request(api + "/grouping/preview", { method: "POST", body: { filters: scope } });
      if (!incidentActive() || version !== filterVersion) return;
      const close = node("button", label("close"), "btn btn-sm btn-light ms-auto");
      close.addEventListener("click", () => {
        reviewHost.replaceChildren();
        proposal.focus();
      });
      const heading = node("div", "", "d-flex gap-2 align-items-center mb-3");
      heading.append(node("h3", t("group_preview"), "fs-5 mb-0"), close);
      reviewHost.replaceChildren(heading);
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
              !isActive()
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
    label("assignment_owner"),
    label("last_seen"),
    App.t("login_security.actions")
  ]);
  shell.table.dataset.ui3CoreIncidents = "1";
  list.append(shell.wrap);

  async function claimIncident(item, entry) {
    entry.disabled = true;
    try {
      const message = label("claim_confirm", { title: center.displayTitle(item) });
      if (!(await App.confirm(message)) || !(await App.ensureRecentAuth()) || !entry.isConnected) return;
      await request(api + "/" + item._id + "/assignment", {
        method: "PUT",
        body: { claim: true, revision: item.assignmentRevision ?? 0 }
      });
      if (!incidentActive()) return;
      App.toast(label("assignment_saved"));
      await reload();
    } catch (error) {
      if (!incidentActive()) return;
      App.toast(error.message, true);
      if ((error.status || error.statusCode) === 409) await reload();
    } finally {
      entry.disabled = false;
    }
  }
  function ownership(item) {
    const cell = node("td", "", "incident-owner");
    if (item.groupRecords > 1) {
      const members = node("a", t("group_records", { count: item.groupRecords }), "link-primary fw-semibold");
      members.href = ui.link(filters(), { group: item.groupKey });
      members.append(icon("arrow-right"));
      cell.append(members);
      return cell;
    }
    const owner = item.assignee ? item.assigneeName || label("assignment_unavailable") : label("assignment_unassigned");
    cell.append(node("span", owner, item.assignee ? "fw-semibold" : "text-muted"));
    const active = !["resolved", "ignored"].includes(item.status);
    if (writable && active && !item.assignee && !item.groupKey) {
      const claim = node("button", label("claim"), "btn btn-link btn-sm p-0");
      claim.dataset.incidentClaim = "1";
      claim.prepend(icon("user-tick"));
      claim.addEventListener("click", () => claimIncident(item, claim));
      cell.append(claim);
    }
    if (item.dueAt) {
      const overdue = active && Date.parse(item.dueAt) <= Date.now();
      const due = node(
        "small",
        (overdue ? label("assignment_overdue") : label("assignment_due")) + " · " + fmt(item.dueAt),
        overdue ? "text-danger fw-semibold" : "text-muted"
      );
      due.prepend(icon("time"));
      cell.append(due);
    }
    return cell;
  }

  const add = (item, target) => {
    const tr = node("tr");
    tr.dataset.incidentId = item._id;
    const focusIncident = new URLSearchParams(location.search).get("focus");
    if (focusIncident && item._id === focusIncident) tr.classList.add("table-active");
    const title = node("td", "", "incident-title");
    const lead = node("div", "", "incident-lead");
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
      lead.append(check);
    }
    const titleButton = node("button", titleText, "btn btn-link p-0 fw-bold text-break text-start");
    titleButton.addEventListener("click", () =>
      center.open(item._id, titleButton).catch(error => App.toast(error.message, true))
    );
    const text = node("div");
    text.append(titleButton);
    if (item.summaryText) text.append(node("small", item.summaryText, "incident-summary"));
    const source = [item.host, item.module, item.code].filter(Boolean).join(" · ");
    const meta = node("small", source || item.fingerprint.slice(0, 12) + "…", "text-muted");
    meta.title = item.fingerprint;
    text.append(meta);
    lead.append(text);
    title.append(lead);
    const severityCell = node("td", "", "incident-severity");
    severityCell.append(center.severityBadge(item.severity));
    const statusCell = node("td", "", "incident-state");
    statusCell.append(center.statusBadge(item.status));
    const seen = node("td", "", "incident-seen");
    const recurrences = item.recurrences ?? Math.max(0, (item.episode || 1) - 1);
    seen.append(
      node("span", fmt(item.lastSeenAt)),
      node("small", label("occurrences", { count: item.count }), "text-muted")
    );
    if (recurrences) seen.append(node("small", t("recurrences", { count: recurrences }), "text-warning"));
    tr.append(title, severityCell, statusCell, ownership(item), seen);
    const detailsButton = node("button", "", "btn btn-icon btn-sm btn-light-primary");
    detailsButton.title = label("open_details");
    detailsButton.setAttribute("aria-label", detailsButton.title + " · " + titleText);
    detailsButton.append(icon("arrow-right"));
    detailsButton.addEventListener("click", () => titleButton.click());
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
    const actions = node("td", "", "incident-row-actions");
    if (item.groupKey && item.groupRecords === 1) {
      const members = node("a", t("group_records", { count: item.groupRecords }), "link-primary");
      members.href = ui.link(filters(), { group: item.groupKey });
      actions.append(members);
    }
    if (writable && item.groupKey) {
      const split = node("button", t("group_split"), "btn btn-sm btn-light-danger");
      split.addEventListener("click", async () => {
        split.disabled = true;
        try {
          if (!(await App.confirm(t("group_split_confirm"))) || !(await App.ensureRecentAuth()) || !isActive()) return;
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
          if (!(await App.ensureRecentAuth()) || !isActive()) return;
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
      const menu = [{ label: label("open_details"), action: () => titleButton.click() }, { divider: true }];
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
                !isActive()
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
      const dropdown = App.actionMenu(menu, {
        label: App.t("login_security.actions"),
        toggleClass: "btn btn-sm btn-icon btn-light",
        fixed: true
      });
      const trigger = dropdown.querySelector("button");
      trigger.setAttribute("aria-label", trigger.textContent + " · " + titleText);
      trigger.title = trigger.textContent;
      trigger.replaceChildren(icon("dots-horizontal"));
      actions.append(dropdown);
    } else actions.append(detailsButton);
    tr.append(actions);
    target.append(tr);
  };

  const pager = App.ui.dataTable({
    tableId: "admin.incidents",
    target: shell.body,
    mode: "page",
    query: filters(),
    isActive: incidentActive,
    emptyLabel: label("no_records"),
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
    append: (items, { result, target }) => {
      shell.body.inert = Boolean(searchTimer);
      visiblePage = items.filter(item => !item.groupKey).map(item => item._id);
      total = result.recordTotal ?? result.total;
      ui.update(result);
      items.forEach(item => add(item, target));
    },
    afterRender: syncSelection,
    onError: error => {
      if (isActive() && error?.name !== "AbortError") App.toast(error.message, true);
    }
  });
  const reload = () => pager.refresh();
  function invalidateResults() {
    // DataTables retains the previous rows until the new request (or its retry) succeeds.
    shell.body.inert = true;
    filterVersion++;
    clearSelection();
    reviewHost.replaceChildren();
  }
  function filterChanged() {
    clearTimeout(searchTimer);
    searchTimer = null;
    if (!incidentActive()) return;
    invalidateResults();
    const values = filters();
    ui.sync(values);
    const url = new URL(location.href);
    for (const key of Object.keys(values)) url.searchParams.delete(key);
    for (const key of ["status", "severity", "assignment"]) if (values[key]) url.searchParams.set(key, values[key]);
    if (sort.value) url.searchParams.set("order", sort.value);
    else url.searchParams.delete("order");
    history.replaceState({ ...history.state, adminIncidentFilters: values }, "", url);
    return pager.reload(filters());
  }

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
  for (const control of list.querySelectorAll("select")) {
    const caption = node("label", control.getAttribute("aria-label"), "visually-hidden");
    caption.htmlFor = control.id;
    control.before(caption);
  }
  App.forms.mount(list);
  onCleanup(() => {
    clearTimeout(searchTimer);
    center.destroy();
    pager.destroy();
  });
  center.policyView(policyHost).catch(error => {
    if (isActive()) App.toast(error.message, true);
  });
  syncSelection();
  status.addEventListener("change", filterChanged);
  severity.addEventListener("change", filterChanged);
  assignment.addEventListener("change", filterChanged);
  sort.addEventListener("change", filterChanged);
  search.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      filterChanged();
    }
  });
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    invalidateResults();
    searchTimer = setTimeout(filterChanged, 350);
  });
  Object.values(extra).forEach(control => control.addEventListener("change", filterChanged));
  await pager.ready;
  const focus = new URLSearchParams(location.search).get("focus");
  if (focus && /^[a-f0-9]{24}$/.test(focus)) await center.open(focus);
};
