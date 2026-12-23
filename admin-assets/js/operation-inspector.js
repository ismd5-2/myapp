"use strict";
(() => {
  function mountTimeline(host, el, closeInspector, inspectIncident) {
    const t = name => App.t(`nc.ct_${name}`);
    const button = (label, onClick, style = "light") => {
      const b = el("button", label, "btn btn-sm btn-" + style);
      b.type = "button";
      b.onclick = onClick;
      return b;
    };
    const format = new Intl.DateTimeFormat(document.documentElement.lang || "vi", {
      year: "numeric",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      hourCycle: "h23"
    });
    const trigger = button(App.t("nc.ct_title"), () => (panel.hidden ? show() : hide(true)), "light-primary");
    trigger.dataset.openChanges = "1";
    trigger.setAttribute("aria-expanded", "false");
    const panel = el("section", "", "card card-body order-1 w-100 m-0 p-4 p-md-6");
    panel.dataset.changeTimeline = "1";
    panel.hidden = true;
    panel.classList.add("d-none");
    panel.setAttribute("aria-label", App.t("nc.ct_title"));
    const header = el("div", "", "d-flex align-items-center flex-wrap gap-2 mb-3");
    const close = button(App.t("nc.ct_close"), () => hide(true));
    header.append(el("h3", App.t("nc.ct_title"), "fs-4 me-auto mb-0"), close);
    const form = el("form", "", "d-flex flex-wrap gap-2 mb-3");
    function field(key) {
      const label = el("label", "", "flex-grow-1 mw-100");
      const input = el("input", "", "form-control form-control-sm form-control-solid");
      input.name = key;
      input.maxLength = 160;
      input.autocomplete = "off";
      input.spellcheck = false;
      label.append(el("span", t(key), "fw-semibold fs-7 mb-1 d-block"), input);
      form.append(label);
      return input;
    }
    const machine = field("host"),
      request = field("requestId");
    const submit = el("button", App.t("nc.ct_apply"), "btn btn-sm btn-primary align-self-end");
    submit.type = "submit";
    const clear = button(App.t("nc.ct_reset"), () => show());
    clear.classList.add("align-self-end");
    form.append(submit, clear);
    form.onsubmit = e => {
      e.preventDefault();
      void refresh();
    };
    const toolbar = el("div", "", "d-flex align-items-center flex-wrap gap-2 mb-4");
    const intervals = [15, 60, 360, 1440].map(minutes => {
      const b = button(t("m" + minutes), () => {
        span = minutes;
        void refresh();
      });
      b.dataset.changeMinutes = String(minutes);
      return b;
    });
    const older = button(App.t("nc.ct_older"), () => {
      anchor = bounds.from;
      void refresh();
    });
    const newer = button(App.t("nc.ct_newer"), () => {
      anchor = Math.min(Date.now(), bounds.to + span * 60000);
      void refresh();
    });
    const latest = button(
      App.t("nc.ct_latest"),
      () => {
        anchor = null;
        void refresh();
      },
      "light-primary"
    );
    toolbar.append(...intervals, older, newer, latest);
    const content = el("div");
    content.setAttribute("aria-live", "polite");
    panel.append(header, el("p", App.t("nc.ct_hint"), "text-muted fs-7"), form, toolbar, content);
    host.append(trigger, panel);
    let span = 60,
      anchor = null,
      bounds = null,
      controller = null,
      stopped = false;
    function hide(focus = false) {
      controller?.abort();
      controller = null;
      bounds = null;
      form.reset();
      content.replaceChildren();
      panel.hidden = true;
      panel.classList.add("d-none");
      trigger.setAttribute("aria-expanded", "false");
      if (focus) trigger.focus();
    }
    function show(data = {}) {
      closeInspector();
      form.reset();
      span = 60;
      const at = Date.parse(data.lastSeenAt || data.createdAt);
      anchor = Number.isFinite(at) ? Math.min(Date.now(), at + 15 * 60000) : null;
      request.value = data.requestId || "";
      machine.value = data.host || "";
      panel.hidden = false;
      panel.classList.remove("d-none");
      trigger.setAttribute("aria-expanded", "true");
      form.classList.remove("d-none");
      toolbar.classList.remove("d-none");
      close.focus();
      void refresh();
    }
    function chip(text, style = "light") {
      return el("span", text, "badge badge-" + style + " text-wrap text-start lh-base");
    }
    function pin(key, value) {
      const b = button(
        value,
        () => {
          if (key === "host") machine.value = value;
          else request.value = value;
          anchor = bounds.to;
          void refresh();
        },
        "link"
      );
      b.title = t(key);
      b.setAttribute("aria-label", t(key) + " " + value);
      b.classList.add("text-break", "py-0", "text-start", "mw-100");
      b.dataset.pin = key;
      return b;
    }
    function entry(row) {
      const item = el("li", "", "timeline-item d-flex pb-4");
      item.dataset.changeSource = row.source;
      const marker = el("div", "", "timeline-icon symbol symbol-circle symbol-30px me-3");
      const color = {
        logs: "danger",
        incidents: "warning",
        config: "primary",
        deployments: "info",
        capacity: "success",
        disk: "success",
        journey: "primary"
      }[row.source];
      const badge = el("span", "", "symbol-label bg-light-" + color);
      const icon = {
        logs: "information-3",
        incidents: "notification",
        config: "setting-2",
        deployments: "rocket",
        capacity: "chart-line",
        disk: "data",
        journey: "route"
      }[row.source];
      badge.append(el("i", "", "ki-outline ki-" + icon + " fs-4 text-" + color));
      marker.append(badge);
      const body = el("div", "", "flex-grow-1 min-w-0 border-bottom border-gray-200 pb-4");
      const title = el("div", "", "d-flex align-items-center flex-wrap gap-2");
      const date = el("time", format.format(row.at), "fs-8 text-muted");
      date.dateTime = new Date(row.at).toISOString();
      title.append(el("span", t(row.source), "fw-bold text-gray-900"), date);
      if (row.state)
        title.append(
          chip(t(row.state), ["error", "failed", "rollback"].includes(row.state) ? "light-danger" : "light")
        );
      if (row.http) title.append(chip("HTTP " + row.http, "light-danger"));
      if (row.episode) title.append(chip(App.t("nc.ct_episode") + " " + row.episode));
      if (row.step) title.append(chip(t(row.step)));
      body.append(title);
      const meta = el("div", "", "d-flex align-items-center flex-wrap gap-2 mt-1 fs-7");
      if (row.host) {
        meta.append(el("span", App.t("nc.ct_host"), "text-muted"), pin("host", row.host));
        if (row.label && row.label !== row.host) meta.append(el("span", row.label, "text-break"));
      } else if (!["config", "deployments"].includes(row.source))
        meta.append(chip(App.t("nc.ct_unknownHost"), "light-warning"));
      if (row.requestId)
        meta.append(el("span", App.t("nc.ct_requestId"), "text-muted"), pin("requestId", row.requestId));
      if (row.incident) {
        const inspect = button(
          App.t("nc.ct_incidentId") + " " + row.incident,
          () => {
            hide();
            inspectIncident(row.incident);
          },
          "light-primary"
        );
        inspect.classList.add("text-break", "mw-100");
        inspect.dataset.inspectEpisode = String(row.episode || "");
        meta.append(inspect);
      }
      if (row.source === "config") {
        meta.append(chip((row.group ? App.t("nc.ct_group") : App.t("nc.ct_fields")) + " · " + row.count));
        for (const field of row.fields) meta.append(el("code", field, "text-break"));
        for (const change of row.toggles)
          meta.append(
            chip(change.field + " · " + t(change.before ? "on" : "off") + " → " + t(change.after ? "on" : "off"))
          );
        meta.append(el("span", App.t("nc.ct_masked"), "text-muted"));
      }
      if (row.source === "capacity") {
        meta.append(
          chip("CPU " + (row.cpu == null ? "—" : row.cpu + "%")),
          chip("RSS " + (row.rss == null ? "—" : row.rss + " MiB"))
        );
      }
      if (row.source === "disk")
        meta.append(
          chip(App.t("nc.ct_free") + " " + (row.free == null ? "—" : (row.free / 1073741824).toFixed(2) + " GiB"))
        );
      if (meta.childElementCount) body.append(meta);
      const revision = (label, sha) => {
        const line = el("div", "", "d-flex flex-wrap align-items-center gap-2 fs-7 mt-2");
        line.append(el("span", t(label), "text-muted"));
        if (sha) {
          const value = el("code", sha, "text-break user-select-all");
          value.dataset.changeSha = label;
          line.append(value);
        } else line.append(chip(App.t("nc.ct_missingSha"), "light-warning"));
        body.append(line);
      };
      if (row.source === "deployments") revision("targetSha", row.targetSha);
      else if (Object.hasOwn(row, "sha")) {
        revision("runtimeSha", row.sha);
        if (row.recordedSha && row.recordedSha !== row.sha) revision("recordedSha", row.recordedSha);
      }
      item.append(el("div", "", "timeline-line w-30px"), marker, body);
      return item;
    }
    function draw(data) {
      if (!data.enabled) {
        form.classList.add("d-none");
        toolbar.classList.add("d-none");
        content.replaceChildren(el("p", App.t("nc.ct_disabled"), "alert alert-light mb-0"));
        return;
      }
      bounds = data;
      older.disabled = false;
      newer.disabled = data.to >= Date.now() - 60000;
      const stamp = el("p", format.format(data.from) + " – " + format.format(data.to), "fs-7 fw-semibold mb-2");
      const sources = el("div", "", "d-flex flex-wrap gap-2 mb-3");
      const gaps = el("div", "", "fs-7 mb-3");
      for (const src of data.sources) {
        const b = chip(
          t(src.source) + " · " + (src.status === "ok" ? src.count : t(src.status)),
          src.status === "ok" ? "light-primary" : src.status === "empty" ? "light" : "light-warning"
        );
        b.dataset.changeStatus = src.status;
        sources.append(b);
        if (src.status === "unavailable" || src.status === "limited" || src.status === "partial") {
          gaps.append(el("div", t(src.source) + " · " + t(src.status + "Hint"), "text-warning-emphasis"));
        }
      }
      const list = el("ol", "", "timeline timeline-border-dashed list-unstyled p-0 mb-0");
      const more = button(App.t("nc.ct_more"), append, "light-primary");
      let cursor = 0;
      function append() {
        for (const row of data.events.slice(cursor, cursor + 20)) list.append(entry(row));
        cursor += 20;
        more.hidden = cursor >= data.events.length;
        more.classList.toggle("d-none", more.hidden);
      }
      content.replaceChildren(stamp, sources, gaps);
      if (data.requestId || data.host)
        content.append(el("p", App.t("nc.ct_context"), "alert alert-light-primary fs-7 p-3"));
      if (!data.events.length) content.append(el("p", App.t("nc.ct_noEvents"), "text-muted mb-0"));
      else {
        content.append(list, more);
        append();
      }
    }
    async function refresh() {
      if (panel.hidden || stopped) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      for (const b of intervals) {
        const active = Number(b.dataset.changeMinutes) === span;
        b.classList.toggle("btn-light-primary", active);
        b.classList.toggle("btn-light", !active);
        b.setAttribute("aria-pressed", String(active));
      }
      older.disabled = newer.disabled = true;
      const params = new URLSearchParams({ minutes: String(span) });
      if (anchor) params.set("to", String(anchor));
      if (machine.value.trim()) params.set("host", machine.value.trim());
      if (request.value.trim()) params.set("requestId", request.value.trim());
      content.replaceChildren(el("div", App.t("nc.ct_loading"), "text-muted"));
      try {
        const response = await App.request("/api/admin/operation-inspector/changes?" + params, { signal });
        if (!signal.aborted && panel.isConnected) draw(response.data);
      } catch (error) {
        if (signal.aborted || !panel.isConnected) return;
        content.replaceChildren(
          el("p", App.t("nc.ct_errorLoad"), "text-danger"),
          button(App.t("nc.ct_retry"), refresh)
        );
      }
    }
    return {
      show,
      hide,
      reconnect: () => {
        if (!panel.hidden) void refresh();
      },
      close: () => {
        if (!panel.hidden) hide(true);
      },
      destroy() {
        stopped = true;
        hide();
        panel.remove();
        trigger.remove();
      }
    };
  }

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
    const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
    const changes = grants.some(value => ["*", "system.read", "system.write"].includes(value))
      ? mountTimeline(
          host,
          el,
          () => {
            area.hidden = true;
            abort();
          },
          id => {
            area.hidden = false;
            void showDetail("incident", id);
          }
        )
      : null;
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
        if (changes && ["incident", "audit"].includes(type)) {
          const context = el("button", t("ct_around"), "btn btn-sm btn-light-primary mb-3");
          context.type = "button";
          context.onclick = () => changes.show(data);
          detail.append(context);
        }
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
      changes?.hide();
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
        changes?.hide();
        area.hidden = false;
        input.focus();
      } else if (e.key === "Escape" && !area.hidden) close.click();
      else if (e.key === "Escape") changes?.close();
    };
    const invalidate = () => {
      changes?.hide();
      abort();
      selected = null;
      input.value = "";
      result.replaceChildren();
      detail.replaceChildren();
      area.hidden = true;
    };
    const reconnect = () => {
      changes?.reconnect();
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
    if (changes && params.get("changeTimeline") === "1") changes.show();
    else if (params.get("inspectType") && params.get("inspectId")) {
      area.hidden = false;
      showDetail(params.get("inspectType"), params.get("inspectId"));
    }
    return () => {
      stopped = true;
      changes?.destroy();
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
