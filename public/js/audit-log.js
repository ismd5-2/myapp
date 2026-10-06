/** Admin history: filtered cursor pagination, private socket invalidation and reconnect sync. */
window.renderAuditLog = (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    return element;
  };
  const socket = window.App?.socket;
  let ended = false,
    generation = 0,
    busy = false,
    queued = false,
    newest = null,
    cursor = null;
  let filters = new URLSearchParams(),
    seen = new Set();
  const form = node("form", "", "row g-3 mb-5"),
    inputs = {};
  const heading = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-5");
  heading.append(node("h2", t("Nhật ký thay đổi quản trị", "Admin change history"), "fs-2 fw-bold mb-0"));
  const statusDot = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  statusDot.setAttribute("aria-label", t("Đang kết nối", "Connecting"));
  heading.append(statusDot);
  panel.replaceChildren(heading);
  for (const [key, title, type] of [
    ["resource", t("Tài nguyên", "Resource"), "text"],
    ["action", t("Hành động", "Action"), "text"],
    ["actor", t("ID người thực hiện", "Actor ID"), "text"],
    ["requestId", "Request ID", "text"],
    ["target", t("Đối tượng / key", "Target / key"), "text"],
    ["from", t("Từ thời điểm", "From"), "datetime-local"],
    ["to", t("Đến thời điểm", "To"), "datetime-local"]
  ]) {
    const col = node("div", "", "col-12 col-md-4");
    const label = node("label", title, "form-label fs-7"),
      input = node("input", "", "form-control form-control-sm");
    input.type = type;
    input.id = "audit-filter-" + key;
    label.htmlFor = input.id;
    if (key === "resource") input.placeholder = "config, user, addon, smtp, site-settings";
    col.append(label, input);
    form.append(col);
    inputs[key] = input;
  }
  const actions = node("div", "", "col-12 d-flex gap-2");
  const apply = node("button", t("Lọc", "Filter"), "btn btn-primary btn-sm");
  apply.type = "submit";
  const reset = node("button", t("Xóa bộ lọc", "Clear filters"), "btn btn-light btn-sm");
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
  const statusCount = node("span", "0 " + t("bản ghi", "entries"));
  status.setAttribute("aria-live", "polite");
  status.append(statusCount);
  panel.append(status);
  const wrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed align-middle gs-0 gy-4");
  table.style.minWidth = "860px";
  table.style.tableLayout = "fixed";
  const head = node("thead"),
    tr = node("tr", "", "text-muted fw-bold fs-7");
  for (const title of [
    t("Thời gian", "Time"),
    t("Người thực hiện", "Actor"),
    t("Hành động / Đối tượng", "Action / Target"),
    t("Chi tiết", "Details")
  ])
    tr.append(node("th", title));
  head.append(tr);
  const body = node("tbody");
  table.append(head, body);
  wrap.append(table);
  panel.append(wrap);
  const active = () => !ended && panel.isConnected;
  const value = data =>
    data === null || data === undefined ? "—" : typeof data === "string" ? data : JSON.stringify(data, null, 2);
  function add(item, prepend = false) {
    if (seen.has(item._id)) return;
    seen.add(item._id);
    if (!newest || item._id > newest) newest = item._id;
    const row = node("tr");
    row.dataset.auditId = item._id;
    row.append(node("td", new Date(item.createdAt).toLocaleString(vi ? "vi-VN" : "en-US"), "fs-7 text-nowrap"));
    const actorInfo = item.actorSnapshot || item.actor;
    const actor = node(
      "td",
      actorInfo?.name || actorInfo?.email || t("Hệ thống / tài khoản đã xóa", "System / deleted account"),
      "fs-7 text-break"
    );
    if (actorInfo?.id || actorInfo?._id) {
      const small = node("small", actorInfo.email || actorInfo.id || actorInfo._id, "d-block text-muted");
      small.title = actorInfo.id || actorInfo._id;
      actor.append(small);
    }
    row.append(actor);
    const target = node("td", item.action, "fs-7 text-break");
    target.append(node("small", item.resource + (item.target ? " · " + item.target : ""), "d-block text-muted"));
    row.append(target);
    const cell = node("td"),
      details = node("details"),
      summary = node("summary", t("Xem thay đổi", "View changes"), "text-primary cursor-pointer fs-7");
    details.append(summary);
    const content = node("div", "", "mt-3 text-break");
    content.style.overflowWrap = "anywhere";
    if (item.changes?.length) {
      const changeWrap = node("div", "", "table-responsive"),
        changes = node("table", "", "table table-sm table-bordered fs-7");
      const titleRow = node("tr");
      for (const title of [t("Trường", "Field"), t("Trước", "Before"), t("Sau", "After")])
        titleRow.append(node("th", title));
      const changeHead = node("thead");
      changeHead.append(titleRow);
      changes.append(changeHead);
      const changeBody = node("tbody");
      for (const change of item.changes) {
        const line = node("tr");
        line.append(node("td", change.field));
        for (const data of [change.before, change.after]) {
          const td = node("td"),
            pre = node("pre", value(data), "mb-0 text-break");
          pre.style.whiteSpace = "pre-wrap";
          td.append(pre);
          line.append(td);
        }
        changeBody.append(line);
      }
      changes.append(changeBody);
      changeWrap.append(changes);
      content.append(changeWrap);
    } else
      content.append(
        node(
          "p",
          t(
            "Không có giá trị trước/sau: bản ghi cũ, hành động không đổi dữ liệu hoặc giá trị không thay đổi.",
            "No before/after values: legacy entry, non-mutating action or unchanged values."
          ),
          "text-muted fs-7"
        )
      );
    if (item.metadata) {
      content.append(node("h4", t("Thông tin bổ sung", "Additional information"), "fs-7"));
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
    row.append(cell);
    if (prepend) body.prepend(row);
    else body.append(row);
  }
  async function fetchPage(extra = {}) {
    const query = new URLSearchParams(filters);
    query.set("limit", "10");
    for (const [key, val] of Object.entries(extra)) if (val) query.set(key, val);
    return (await window.App.request("/api/admin/audit?" + query)).data;
  }
  async function load(mode = "reset") {
    if (!active()) return;
    if (busy) {
      if (mode === "sync") queued = true;
      return;
    }
    const run = generation;
    busy = true;
    try {
      if (mode === "sync" && newest) {
        let after = newest;
        do {
          const result = await fetchPage({ after });
          if (!active() || run !== generation) return;
          for (const item of result.items) add(item, true);
          after = result.nextCursor;
        } while (after);
      } else {
        const result = await fetchPage(mode === "more" ? { cursor } : {});
        if (!active() || run !== generation) return;
        if (mode !== "more") {
          body.replaceChildren();
          seen.clear();
          newest = null;
        }
        result.items.forEach(item => add(item));
        cursor = result.nextCursor;
      }
      statusDot.className = "bullet bullet-dot h-10px w-10px " + (socket?.connected ? "bg-success" : "bg-danger");
      statusDot.setAttribute(
        "aria-label",
        socket?.connected ? t("Đã kết nối", "Connected") : t("Mất kết nối", "Disconnected")
      );
      statusCount.textContent = seen.size + t(" bản ghi", " entries");
    } catch (error) {
      if (active() && run === generation) window.App.toast(error.message, true);
    } finally {
      busy = false;
      if (active() && (run !== generation || queued)) {
        const next = run !== generation ? "reset" : "sync";
        queued = false;
        load(next);
      }
    }
  }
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
    generation++;
    cursor = null;
    newest = null;
    queued = false;
    load();
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    filter();
  });
  reset.addEventListener("click", () => {
    form.reset();
    filter();
  });
  const infinite = window.App.infiniteTable({
    target: body,
    threshold: 0.7,
    hasMore: () => active() && Boolean(cursor),
    loadMore: () => load("more")
  });
  const sync = () => load("sync");
  const disconnect = () => {
    if (!active()) return;
    statusDot.className = "bullet bullet-dot bg-danger h-10px w-10px";
    statusDot.setAttribute("aria-label", t("Mất kết nối", "Disconnected"));
  };
  const visible = () => {
    if (!document.hidden) sync();
  };
  socket?.on("admin:audit", sync);
  socket?.on("connect", sync);
  socket?.on("disconnect", disconnect);
  document.addEventListener("visibilitychange", visible);
  load();
  return () => {
    ended = true;
    generation++;
    infinite.destroy();
    socket?.off("admin:audit", sync);
    socket?.off("connect", sync);
    socket?.off("disconnect", disconnect);
    document.removeEventListener("visibilitychange", visible);
  };
};
