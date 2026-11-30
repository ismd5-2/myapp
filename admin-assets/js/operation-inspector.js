"use strict";
(() => {
  window.mountOperationInspector = host => {
    let stopped = false,
      generation = 0,
      pager = null,
      controller = null,
      debounce,
      selected = null,
      relatedHost = null;
    const el = (tag, text = "", cls = "") => {
        const n = document.createElement(tag);
        n.textContent = text;
        n.className = cls;
        return n;
      },
      t = key => App.t(`nc.` + key);
    const open = el("button", t("operations_open"), "btn btn-sm btn-light-primary mb-5");
    open.type = "button";
    const area = el("section", "", "card card-body mb-5"),
      input = el("input", "", "form-control mb-4"),
      result = el("div"),
      detail = el("div", "", "mt-5");
    area.hidden = true;
    area.dataset.operationInspector = "1";
    input.placeholder = t("operations_search");
    input.type = "search";
    input.setAttribute("aria-label", t("operations_search"));
    const close = el("button", t("operations_close"), "btn btn-sm btn-light align-self-end");
    close.type = "button";
    const abort = () => {
      generation++;
      controller?.abort();
      pager?.destroy();
      pager = null;
      clearTimeout(debounce);
    };
    const request = async path =>
      (await App.request("/api/admin/operation-inspector/" + path, { signal: controller.signal })).data;
    const live = n => !stopped && area.isConnected && n === generation;
    const showDetail = async (type, id) => {
      selected = { type, id };
      abort();
      controller = new AbortController();
      const n = generation;
      detail.replaceChildren(el("div", t("operations_loading"), "text-muted"));
      try {
        const data = await request(encodeURIComponent(type) + "/" + encodeURIComponent(id));
        if (!live(n)) return;
        detail.replaceChildren(el("h3", data.title, "fs-4 text-break"));
        const description = el("dl", "", "row fs-7");
        for (const key of [
          "type",
          "status",
          "severity",
          "stage",
          "progress",
          "host",
          "releaseSha",
          "sourceSha",
          "attempts",
          "startedAt",
          "finishedAt",
          "createdAt",
          "updatedAt",
          "requestId",
          "workerId",
          "leaseUntil",
          "lastHeartbeatAt",
          "lastError"
        ])
          if (data[key] !== undefined && data[key] !== null)
            description.append(
              el("dt", t("operations_field_" + key), "col-5 text-break"),
              el("dd", String(data[key]), "col-7 text-break")
            );
        detail.append(description);
        if (data.nextAction) detail.append(el("p", t("operations_next_" + data.nextAction), "text-muted"));
        if (data.timeline?.length) {
          const timeline = el("ol", "", "mt-4");
          for (const event of data.timeline)
            timeline.append(
              el("li", [event.at, event.stage, event.message].filter(Boolean).join(" · "), "text-break mb-2")
            );
          detail.append(timeline);
        }
        for (const link of data.links || []) {
          const b = el(
            "button",
            t("operations_type_" + link.type) + " · " + link.id,
            "btn btn-sm btn-light-primary me-2 mb-2 text-break"
          );
          b.type = "button";
          b.onclick = () => showDetail(link.type, link.id);
          detail.append(b);
        }
        const relations = data.relatedTypes || [];
        for (const target of relations) {
          const b = el("button", t("operations_related_" + target), "btn btn-sm btn-light me-2 mb-2");
          b.type = "button";
          b.onclick = async () => {
            pager?.destroy();
            relatedHost?.remove();
            const wrap = el("div", "", "table-responsive"),
              table = el("table", "", "table table-row-dashed"),
              head = el("thead"),
              header = el("tr"),
              body = el("tbody");
            const column = el("th", t("operations_related_" + target));
            column.scope = "col";
            header.append(column);
            head.append(header);
            table.append(head, body);
            wrap.append(table);
            detail.append(wrap);
            relatedHost = wrap;
            pager = App.ui.dataTable({
              tableId: "admin.operation-related-" + target,
              target: body,
              mode: "cursor",
              search: true,
              isActive: () => live(n),
              fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
                const params = new URLSearchParams({
                  type: target,
                  limit,
                  q: query.q || "",
                  ...(numbered ? { page } : cursor ? { cursor } : {})
                });
                return (
                  await App.request("/api/admin/operation-inspector/" + type + "/" + id + "/related?" + params, {
                    signal
                  })
                ).data;
              },
              append: (items, { target }) => {
                for (const item of items) {
                  const row = el("tr"),
                    cell = el("td"),
                    action = el("button", item.title + " · " + item.status, "btn btn-link text-break");
                  action.type = "button";
                  action.onclick = () => showDetail(item.type, item.id);
                  cell.append(action);
                  row.append(cell);
                  target.append(row);
                }
              }
            });
            try {
              await pager.ready;
            } catch (error) {
              if (live(n) && error.name !== "AbortError") App.toast(error.message, true);
            }
          };
          detail.append(b);
        }
      } catch (e) {
        if (live(n) && e.name !== "AbortError") detail.replaceChildren(el("div", e.message, "text-danger"));
      }
    };
    const search = async (type, cursor, append = false) => {
      selected = null;
      abort();
      controller = new AbortController();
      const n = generation;
      if (input.value.trim().length < 2) {
        result.replaceChildren();
        return;
      }
      if (!append) result.replaceChildren(el("div", t("operations_loading"), "text-muted"));
      try {
        const data = await request(
          "search?q=" +
            encodeURIComponent(input.value.trim()) +
            (type ? "&type=" + type : "") +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")
        );
        if (!live(n)) return;
        if (!append) result.replaceChildren();
        let count = 0;
        for (const group of data.groups) {
          const card = el("div", "", "mb-4");
          card.append(el("h4", t("operations_type_" + group.type), "fs-6"));
          for (const item of group.items) {
            count++;
            const b = el(
              "button",
              item.title + " · " + (item.status || item.id),
              "btn btn-sm btn-link d-block text-start text-break"
            );
            b.type = "button";
            b.onclick = () => showDetail(item.type, item.id);
            card.append(b);
          }
          if (group.nextCursor) {
            const b = el("button", t("operations_more"), "btn btn-sm btn-light");
            b.type = "button";
            b.onclick = () => {
              b.remove();
              search(group.type, group.nextCursor, true);
            };
            card.append(b);
          }
          result.append(card);
        }
        if (!count) result.append(el("div", t("operations_empty"), "text-muted"));
      } catch (e) {
        if (live(n) && e.name !== "AbortError") result.replaceChildren(el("div", e.message, "text-danger"));
      }
    };
    open.onclick = () => {
      area.hidden = !area.hidden;
      if (!area.hidden) input.focus();
      else abort();
    };
    close.onclick = () => {
      area.hidden = true;
      abort();
      open.focus();
    };
    input.oninput = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => search(), 250);
    };
    const key = e => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        area.hidden = false;
        input.focus();
      } else if (e.key === "Escape" && !area.hidden) close.click();
    };
    const invalidate = () => {
      abort();
      selected = null;
      input.value = "";
      result.replaceChildren();
      detail.replaceChildren();
      area.hidden = true;
    };
    const reconnect = () => {
      if (area.hidden || stopped) return;
      if (selected) void showDetail(selected.type, selected.id);
      else if (input.value.trim().length >= 2) void search();
    };
    App.socket?.on("permissions:changed", invalidate);
    App.socket?.on("auth:session-replaced", invalidate);
    App.socket?.on("connect", reconnect);
    document.addEventListener("keydown", key);
    area.append(close, input, result, detail);
    host.prepend(open, area);
    const params = new URLSearchParams(location.search);
    if (params.get("inspectType") && params.get("inspectId")) {
      area.hidden = false;
      showDetail(params.get("inspectType"), params.get("inspectId"));
    }
    return () => {
      stopped = true;
      abort();
      document.removeEventListener("keydown", key);
      App.socket?.off("permissions:changed", invalidate);
      App.socket?.off("auth:session-replaced", invalidate);
      App.socket?.off("connect", reconnect);
      area.remove();
      open.remove();
    };
  };
})();
