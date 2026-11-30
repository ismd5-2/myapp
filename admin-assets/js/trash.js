"use strict";
window.renderTrash = async (host, vi, has, isActive = () => true) => {
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/trash" + path, options)).data;
  let disposed = false;
  let loading = false;
  let total = 0;
  let pager;
  const live = () => !disposed && host.isConnected && isActive();
  const root = el("div");
  root.dataset.trashCenter = "";
  root.append(
    el("p", App.t("frontend.trash.restore_records_or_delete_permanently_default_retention_is_30_day"), "text-muted")
  );
  const toolbar = el("div", "", "d-flex flex-wrap gap-3 mb-5"),
    filter = el("select", "", "form-select form-select-sm w-auto");
  filter.setAttribute("aria-label", App.t("frontend.trash.resource"));
  const refresh = el("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.dataset.trashRefresh = "";
  const search = el("input", "", "form-control form-control-sm w-auto");
  search.type = "search";
  search.maxLength = 100;
  search.placeholder = App.t("frontend.trash.search");
  search.setAttribute("aria-label", search.placeholder);
  const searchButton = el("button", App.t("frontend.trash.search"), "btn btn-sm btn-light-primary");
  searchButton.type = "button";
  toolbar.append(filter, search, searchButton, refresh);
  root.append(toolbar);
  const recoveryLinks = el("div", "", "d-flex flex-wrap align-items-center gap-2 mb-4");
  for (const [grant, href, label] of [
    ["settings.read", "/admin?tab=configs&configHistory=1", App.t("frontend.trash.config_recovery_link")],
    ["backups.read", "/admin?tab=backups", App.t("frontend.trash.backup_recovery_link")]
  ]) {
    if (!has(grant)) continue;
    const link = el("a", label, "btn btn-sm btn-light-primary");
    link.href = href;
    recoveryLinks.append(link);
  }
  if (recoveryLinks.childElementCount) {
    recoveryLinks.append(el("span", App.t("frontend.trash.recovery_links_note"), "text-muted fs-7"));
    root.append(recoveryLinks);
  }
  const policy = el("div", "", "d-flex flex-wrap align-items-center gap-2 mb-4");
  const policyLabel = el("span", "", "text-muted");
  const policyDays = el("input", "", "form-control form-control-sm w-auto");
  policyDays.type = "number";
  policyDays.min = "1";
  policyDays.max = "3650";
  policyDays.step = "1";
  policyDays.placeholder = App.t("frontend.trash.retention_inherit");
  policyDays.setAttribute("aria-label", App.t("frontend.trash.retention_days"));
  const policySave = el("button", App.t("frontend.trash.retention_save"), "btn btn-sm btn-light-primary");
  policySave.type = "button";
  policy.append(policyLabel, policyDays, policySave);
  policy.hidden = true;
  policy.classList.add("d-none");
  root.append(policy);

  const count = el("p", "", "text-muted");
  const selected = new Map();
  let appliedSearch = "";
  let mutating = false;
  let scopeRevision = 0;
  const canWrite = has("trash.write");
  const selectionBar = el("div", "", "d-flex flex-wrap align-items-center gap-2 mb-3");
  const selectionCount = el("span", "", "text-muted");
  const restoreSelected = el("button", App.t("frontend.trash.restore_selected"), "btn btn-sm btn-light-primary");
  const purgeSelected = el("button", App.t("frontend.trash.purge_selected"), "btn btn-sm btn-light-danger");
  const emptyTrash = el("button", App.t("frontend.trash.empty_batch"), "btn btn-sm btn-light-danger");
  const selectAll = el("input");
  selectAll.type = "checkbox";
  selectAll.setAttribute("aria-label", App.t("frontend.trash.select_loaded"));
  for (const button of [restoreSelected, purgeSelected, emptyTrash]) button.type = "button";
  selectionBar.append(selectionCount, restoreSelected, purgeSelected, emptyTrash);
  if (canWrite) root.append(selectionBar);
  const wrap = el("div", "", "table-responsive"),
    table = el("table", "", "table table-row-dashed align-middle gy-4"),
    head = el("thead"),
    tr = el("tr");
  if (canWrite) {
    const th = el("th");
    th.append(selectAll);
    tr.append(th);
  }
  [
    App.t("frontend.trash.record"),
    App.t("frontend.trash.resource_2"),
    App.t("frontend.trash.deleted_by"),
    App.t("login_security.time"),
    App.t("login_security.actions")
  ].forEach(label => tr.append(el("th", label)));
  head.append(tr);
  const body = el("tbody");
  table.append(head, body);
  wrap.append(table);
  root.append(count, wrap);
  host.append(root);
  let resources = [];
  const keyOf = item => item.resource + "/" + item.id;
  const scope = () => ({ resource: filter.value, q: appliedSearch });
  const query = (page, limit, current = scope()) => "?" + new URLSearchParams({ ...current, page, limit });
  function syncPolicy() {
    const resource = resources.find(r => r.resource === filter.value);
    policy.classList.toggle("d-none", !resource || resource.purgeAllowed === false);
    policy.hidden = !resource || resource.purgeAllowed === false;
    policyLabel.textContent = resource ? App.t("frontend.trash.retention_days") + ": " + resource.retentionDays : "";
    policyDays.value = resource?.retentionOverride ?? "";
    policyDays.disabled = !resource?.policyWritable;
    policySave.disabled = !resource?.policyWritable;
  }
  policySave.addEventListener("click", () =>
    run(async () => {
      const resource = resources.find(r => r.resource === filter.value);
      if (!resource?.policyWritable) return;
      const value = policyDays.value === "" ? null : Number(policyDays.value);
      if (value !== null && (!Number.isInteger(value) || value < 1 || value > 3650)) return;
      if (!(await App.confirm(App.t("frontend.trash.retention_confirm"))) || !live()) return;
      policySave.disabled = true;
      try {
        await request("/policy/" + encodeURIComponent(resource.resource), { method: "PUT", body: { days: value } });
        await pager.refresh();
      } finally {
        syncPolicy();
      }
    })
  );
  function syncSelection() {
    const boxes = Array.from(body.querySelectorAll("input[data-trash-select]:not(:disabled)"));
    selectAll.checked = !!boxes.length && boxes.every(box => box.checked);
    selectAll.indeterminate = !selectAll.checked && boxes.some(box => box.checked);
    selectAll.disabled = !boxes.length || mutating || loading;
    selectionCount.textContent = App.t("frontend.trash.selected") + ": " + selected.size;
    purgeSelected.disabled =
      mutating ||
      loading ||
      !selected.size ||
      [...selected.values()].some(item => resources.find(r => r.resource === item.resource)?.purgeAllowed === false);
    restoreSelected.disabled =
      mutating ||
      loading ||
      !selected.size ||
      [...selected.values()].some(item => !resources.find(r => r.resource === item.resource)?.available);
    emptyTrash.disabled = mutating || loading || !total;
    filter.disabled = mutating;
    search.disabled = mutating;
    searchButton.disabled = mutating;
  }
  selectAll.addEventListener("change", () => {
    const checked = selectAll.checked;
    for (const box of body.querySelectorAll("input[data-trash-select]:not(:disabled)")) {
      box.checked = checked;
      box.dispatchEvent(new Event("change"));
    }
    syncSelection();
  });
  const run = async fn => {
    try {
      await fn();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const renderRow = item => {
    const row = el("tr"),
      identity = el("td"),
      details = el("details"),
      summary = el("summary", App.t("frontend.trash.view_snapshot"), "text-primary cursor-pointer fs-8");
    const pre = el("pre", JSON.stringify(item.snapshot, null, 2), "bg-light rounded p-3 mt-2 fs-8");
    pre.style.maxWidth = "400px";
    pre.style.whiteSpace = "pre-wrap";
    pre.style.maxHeight = "240px";
    pre.style.overflow = "auto";
    identity.append(
      el(
        "div",
        item.snapshot?.name || item.snapshot?.title || item.snapshot?.key || item.sourceId,
        "fw-bold text-break"
      )
    );
    details.append(summary, pre);
    identity.append(details);
    const definition = resources.find(value => value.resource === item.resource);
    if (canWrite) {
      const cell = el("td");
      const box = el("input");
      box.type = "checkbox";
      box.dataset.trashSelect = keyOf(item);
      box.setAttribute("aria-label", App.t("frontend.trash.select_record"));
      box.disabled = !definition?.writable;
      box.checked = selected.has(keyOf(item));
      box.addEventListener("change", () => {
        if (loading || mutating) {
          box.checked = selected.has(keyOf(item));
          return;
        }
        if (box.checked && selected.size < 100) selected.set(keyOf(item), { resource: item.resource, id: item.id });
        else {
          selected.delete(keyOf(item));
          box.checked = false;
        }
        syncSelection();
      });
      cell.append(box);
      row.append(cell);
    }
    row.append(
      identity,
      el("td", item.label),
      el("td", item.actorName || item.actor, "text-break fs-8"),
      el("td", App.formatDateTime(item.deletedAt, vi ? "vi-VN" : "en-US"), "fs-8")
    );
    const actions = el("td");
    if (has("trash.write") && definition?.writable) {
      const base = "/" + encodeURIComponent(item.resource) + "/" + item.id;
      const menu = [];
      if (definition.available)
        menu.push({
          label: App.t("admin.restore"),
          action: () =>
            run(async () => {
              if (
                !(await App.confirm(
                  App.t(
                    definition.purgeAllowed === false
                      ? "frontend.trash.account_restore"
                      : "frontend.trash.restore_this_record_with_its_previous_settings"
                  )
                )) ||
                !live()
              )
                return;
              await request(base + "/restore", { method: "POST", body: {} });
              App.toast(App.t("frontend.trash.record_restored"));
              selected.delete(keyOf(item));
              await pager.refresh();
            })
        });
      else
        actions.append(
          el("small", App.t("frontend.trash.addon_disabled_enable_it_to_restore"), "text-muted d-block mb-2")
        );
      if (definition.purgeAllowed !== false)
        menu.push({
          label: App.t("frontend.trash.delete_forever"),
          danger: true,
          action: () =>
            run(async () => {
              if (!(await App.confirm(App.t("frontend.trash.delete_forever_this_cannot_be_undone"))) || !live()) return;
              await request(base, { method: "DELETE" });
              App.toast(App.t("frontend.trash.record_permanently_deleted"));
              selected.delete(keyOf(item));
              await pager.refresh();
            })
        });
      actions.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
    } else actions.append("—");
    row.append(actions);
    return row;
  };
  const reload = () => run(() => pager.refresh());
  function changeScope() {
    scopeRevision++;
    selected.clear();
    total = 0;
    syncSelection();
    void pager.reload(scope());
  }
  function updateResources(result) {
    resources = result.resources;
    const value = filter.value;
    filter.replaceChildren(el("option", App.t("frontend.trash.all_resources")));
    filter.firstChild.value = "";
    for (const resource of resources) {
      const option = el("option", resource.label);
      option.value = resource.resource;
      filter.append(option);
    }
    filter.value = value;
    total = result.total;
    count.textContent = total
      ? App.t("frontend.trash.logical_size") + ": " + ((result.logicalBytes || 0) / 1024).toFixed(1) + " KiB"
      : App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access");
  }
  const applySearch = () => {
    if (mutating) return;
    appliedSearch = search.value.trim();
    changeScope();
  };
  searchButton.addEventListener("click", applySearch);
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      applySearch();
    }
  });
  async function mutate(action, items) {
    if (!canWrite || mutating || loading || !items.length) return;
    const handles = items.map(({ resource, id }) => ({ resource, id }));
    mutating = true;
    syncSelection();
    try {
      const prompt = App.t(
        action === "purge" ? "frontend.trash.confirm_batch_purge" : "frontend.trash.confirm_batch_restore"
      );
      if (!(await App.confirm(prompt + "\n" + handles.length)) || !live()) return;
      const result = await request("/batch", {
        method: "POST",
        body: { action, items: handles, ...(action === "purge" ? { confirm: "PURGE" } : {}) }
      });
      if (live()) {
        App.toast(
          App.t("frontend.trash.batch_result") + ": " + result.succeeded + " / " + handles.length,
          !!result.failed
        );
        selected.clear();
        await pager.refresh();
      }
    } finally {
      mutating = false;
      syncSelection();
    }
  }
  restoreSelected.addEventListener("click", () => run(() => mutate("restore", [...selected.values()])));
  purgeSelected.addEventListener("click", () => run(() => mutate("purge", [...selected.values()])));
  emptyTrash.addEventListener("click", () =>
    run(async () => {
      if (mutating || loading) return;
      const scope = scopeRevision;
      const preview = await request(query(1, 100));
      if (!live() || scope !== scopeRevision || loading || mutating) return;
      const writable = new Set(
        preview.resources.filter(r => r.writable && r.purgeAllowed !== false).map(r => r.resource)
      );
      const items = preview.items.filter(item => writable.has(item.resource));
      if (!items.length) return App.toast(App.t("frontend.trash.no_writable_items"), true);
      if (live()) await mutate("purge", items);
    })
  );
  App.socket?.on("core:trash", reload);
  App.socket?.on("account:trash", reload);
  App.socket?.on("connect", reload);
  refresh.addEventListener("click", reload);
  filter.addEventListener("change", () => {
    if (mutating) return;
    syncPolicy();
    changeScope();
  });
  pager = App.ui.dataTable({
    tableId: "admin.core-trash",
    target: body,
    mode: "page",
    query: scope(),
    isActive: live,
    async fetchPage({ page, limit, query: current, signal }) {
      loading = true;
      refresh.disabled = true;
      syncSelection();
      try {
        return await request(query(page, limit, current), { signal });
      } finally {
        if (live() && !signal.aborted) {
          loading = false;
          refresh.disabled = false;
          syncSelection();
        }
      }
    },
    append(items, { target, result }) {
      updateResources(result);
      target.append(...items.map(renderRow));
    },
    afterRender: syncSelection,
    onError: error => App.toast(error.message, true)
  });
  await pager.ready;
  return () => {
    disposed = true;
    pager.destroy();
    App.socket?.off("core:trash", reload);
    App.socket?.off("account:trash", reload);
    App.socket?.off("connect", reload);
  };
};
