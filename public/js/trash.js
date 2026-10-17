"use strict";
window.renderTrash = async (host, vi, has, isActive = () => true) => {
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/trash" + path, options)).data;
  let disposed = false,
    loading = false,
    pending = false,
    page = 1,
    rows = 0,
    total = 0,
    snapshot = "";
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
  toolbar.append(filter, refresh);
  root.append(toolbar);
  const count = el("p", "", "text-muted");
  const wrap = el("div", "", "table-responsive"),
    table = el("table", "", "table table-row-dashed align-middle gy-4"),
    head = el("thead"),
    tr = el("tr");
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
  const run = async fn => {
    try {
      await fn();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const append = item => {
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
    row.append(
      identity,
      el("td", item.label),
      el("td", item.actorName || item.actor, "text-break fs-8"),
      el("td", App.formatDateTime(item.deletedAt, vi ? "vi-VN" : "en-US"), "fs-8")
    );
    const actions = el("td"),
      definition = resources.find(value => value.resource === item.resource);
    if (has("trash.write") && definition?.writable) {
      const base = "/" + encodeURIComponent(item.resource) + "/" + item.id;
      const menu = [];
      if (definition.available)
        menu.push({
          label: App.t("admin.restore"),
          action: () =>
            run(async () => {
              if (
                !(await App.confirm(App.t("frontend.trash.restore_this_record_with_its_previous_settings"))) ||
                !live()
              )
                return;
              await request(base + "/restore", { method: "POST", body: {} });
              App.toast(App.t("frontend.trash.record_restored"));
              await load(true);
            })
        });
      else
        actions.append(
          el("small", App.t("frontend.trash.addon_disabled_enable_it_to_restore"), "text-muted d-block mb-2")
        );
      menu.push({
        label: App.t("frontend.trash.delete_forever"),
        danger: true,
        action: () =>
          run(async () => {
            if (!(await App.confirm(App.t("frontend.trash.delete_forever_this_cannot_be_undone"))) || !live()) return;
            await request(base, { method: "DELETE" });
            App.toast(App.t("frontend.trash.record_permanently_deleted"));
            await load(true);
          })
      });
      actions.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
    } else actions.append("—");
    row.append(actions);
    body.append(row);
    rows++;
  };
  async function load(reset) {
    if (!live()) return;
    if (loading) {
      pending = true;
      return;
    }
    loading = true;
    refresh.disabled = true;
    if (reset) page = 1;
    try {
      const result = await request("?page=" + page + "&limit=10&resource=" + encodeURIComponent(filter.value));
      if (!live()) return;
      const next = JSON.stringify(result);
      if (reset && snapshot === next && rows === result.items.length) return;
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
      if (reset) {
        body.replaceChildren();
        rows = 0;
        snapshot = next;
      }
      total = result.total;
      result.items.forEach(append);
      count.textContent = total
        ? App.t("frontend.api_management.loaded") + rows + " / " + total
        : App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access");
    } finally {
      loading = false;
      refresh.disabled = false;
      if (pending && live()) {
        pending = false;
        queueMicrotask(() => run(() => load(true)));
      }
    }
  }
  const reload = () => run(() => load(true));
  App.socket?.on("core:trash", reload);
  App.socket?.on("account:trash", reload);
  App.socket?.on("connect", reload);
  refresh.addEventListener("click", reload);
  filter.addEventListener("change", reload);
  const infinite = App.infiniteTable({
    target: body,
    threshold: 0.8,
    hasMore: () => rows < total,
    loadMore: async () => {
      if (loading) return;
      const previousPage = page;
      page += 1;
      try {
        await load(false);
      } catch (error) {
        page = previousPage;
        throw error;
      }
    }
  });
  try {
    await load(true);
  } catch (error) {
    disposed = true;
    infinite.destroy();
    App.socket?.off("core:trash", reload);
    App.socket?.off("account:trash", reload);
    App.socket?.off("connect", reload);
    throw error;
  }
  return () => {
    disposed = true;
    infinite.destroy();
    App.socket?.off("core:trash", reload);
    App.socket?.off("account:trash", reload);
    App.socket?.off("connect", reload);
  };
};
