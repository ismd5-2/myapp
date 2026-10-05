"use strict";
window.renderTrash = async (host, vi, has, isActive = () => true) => {
  const t = (vn, en) => (vi ? vn : en);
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
    el(
      "p",
      t(
        "Khôi phục dữ liệu hoặc xóa vĩnh viễn. Mặc định tự dọn sau 30 ngày; thời gian giữ được quản lý tại Lưu giữ dữ liệu. Resource addon chỉ hiển thị dữ liệu của chính bạn.",
        "Restore records or delete permanently. Default retention is 30 days, configured in Data Retention. Addon resources show only your own records."
      ),
      "text-muted"
    )
  );
  const toolbar = el("div", "", "d-flex flex-wrap gap-3 mb-5"),
    filter = el("select", "", "form-select form-select-sm w-auto");
  filter.setAttribute("aria-label", t("Loại dữ liệu", "Resource"));
  const refresh = el("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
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
    t("Dữ liệu", "Record"),
    t("Loại", "Resource"),
    t("Người xóa", "Deleted by"),
    t("Thời gian", "Time"),
    t("Thao tác", "Actions")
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
      summary = el("summary", t("Xem bản ghi", "View snapshot"), "text-primary cursor-pointer fs-8");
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
      el("td", new Date(item.deletedAt).toLocaleString(vi ? "vi-VN" : "en-US"), "fs-8")
    );
    const actions = el("td"),
      definition = resources.find(value => value.resource === item.resource);
    if (has("trash.write") && definition?.writable) {
      const base = "/" + encodeURIComponent(item.resource) + "/" + item.id;
      const menu = [];
      if (definition.available)
        menu.push({
          label: t("Khôi phục", "Restore"),
          action: () =>
            run(async () => {
              if (
                !(await App.confirm(
                  t("Khôi phục bản ghi cùng cấu hình trước khi xóa?", "Restore this record with its previous settings?")
                )) ||
                !live()
              )
                return;
              await request(base + "/restore", { method: "POST", body: {} });
              App.toast(t("Đã khôi phục.", "Record restored."));
              await load(true);
            })
        });
      else
        actions.append(
          el(
            "small",
            t("Addon đang tắt; bật lại để khôi phục.", "Addon disabled; enable it to restore."),
            "text-muted d-block mb-2"
          )
        );
      menu.push({
        label: t("Xóa vĩnh viễn", "Delete forever"),
        danger: true,
        action: () =>
          run(async () => {
            if (
              !(await App.confirm(
                t("Xóa vĩnh viễn? Không thể khôi phục sau thao tác này.", "Delete forever? This cannot be undone.")
              )) ||
              !live()
            )
              return;
            await request(base, { method: "DELETE" });
            App.toast(t("Đã xóa vĩnh viễn.", "Record permanently deleted."));
            await load(true);
          })
      });
      actions.append(App.actionMenu(menu, { label: t("Thao tác", "Actions") }));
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
      filter.replaceChildren(el("option", t("Mọi loại dữ liệu", "All resources")));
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
        ? t("Đã tải ", "Loaded ") + rows + " / " + total
        : t("Thùng rác trống hoặc bạn chưa có quyền trên resource.", "Trash is empty or you have no resource access.");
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
    threshold: 0.7,
    hasMore: () => rows < total,
    loadMore: async () => {
      if (loading) return;
      page++;
      await load(false);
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
