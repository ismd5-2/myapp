"use strict";
window.renderManagement = host => {
  const t = key => App.t(["management", key].join("."));
  const make = (tag, text = "", cls = "") =>
    Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const request = async (url, options) => (await App.request("/api/admin/management" + url, options)).data;
  const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
  const can = grant => grants.includes("*") || grants.includes(grant);
  let stopped = false,
    detailAbort,
    reloadPending = true,
    debounce;
  const tables = new Map(),
    dirty = new Set(),
    dialogs = new Set();
  host.replaceChildren();
  host.dataset.management = "true";
  const search = make("input", "", "form-control mb-4");
  search.type = "search";
  search.placeholder = t("search");
  search.setAttribute("aria-label", t("search"));
  const refresh = make("button", t("refresh"), "btn btn-light-primary");
  refresh.type = "button";
  host.append(search, refresh);
  const modal = (title, content) => {
    const el = make("div", "", "modal fade");
    el.tabIndex = -1;
    const dialog = make("div", "", "modal-dialog modal-xl modal-dialog-scrollable"),
      body = make("div", "", "modal-content"),
      header = make("div", "", "modal-header");
    header.append(make("h3", title, "modal-title"));
    const close = make("button", "", "btn-close");
    close.type = "button";
    close.dataset.bsDismiss = "modal";
    close.setAttribute("aria-label", t("close"));
    header.append(close);
    const section = make("div", "", "modal-body");
    section.append(content);
    body.append(header, section);
    dialog.append(body);
    el.append(dialog);
    document.body.append(el);
    const instance = new bootstrap.Modal(el);
    dialogs.add(instance);
    el.addEventListener(
      "hidden.bs.modal",
      () => {
        instance.dispose();
        dialogs.delete(instance);
        el.remove();
      },
      { once: true }
    );
    instance.show();
  };
  const inspect = async row => {
    detailAbort?.abort();
    detailAbort = new AbortController();
    try {
      const data = await request("/nodes/" + encodeURIComponent(row._id), { signal: detailAbort.signal });
      if (!stopped)
        modal(t("details"), make("pre", JSON.stringify(data, App.siteTime.jsonReplacer, 2), "text-wrap text-break"));
    } catch (e) {
      if (!stopped && e.name !== "AbortError") App.toast(e.message, true);
    }
  };
  const configure = async row => {
    try {
      const state = await request("/rules?targetNode=" + encodeURIComponent(row.nodeId));
      if (stopped) return;
      const content = make("div", "", "d-flex flex-column gap-6");
      for (const def of state.definitions) {
        let current = state.items.find(x => x.ruleId === def.id && x.targetNode === row.nodeId);
        const card = make("section", "", "card card-body border");
        card.append(make("h4", t(def.id)));
        const enabled = make("input", "", "form-check-input"),
          paused = make("input", "", "form-check-input");
        enabled.type = paused.type = "checkbox";
        enabled.checked = Boolean(current?.enabled);
        paused.checked = Boolean(current?.paused);
        for (const [label, input] of [
          [t("enabled"), enabled],
          [t("paused"), paused]
        ]) {
          const wrap = make("label", "", "form-check form-check-custom gap-3 mb-3");
          wrap.append(input, make("span", label));
          card.append(wrap);
        }
        const interval = make("input", "", "form-control mb-4");
        interval.type = "number";
        interval.min = "1";
        interval.max = "43200";
        interval.value = String(current?.intervalMinutes || 1440);
        interval.setAttribute("aria-label", t("interval"));
        const label = make("label", t("interval"), "form-label");
        label.append(interval);
        if (def.id === "backup_overdue") card.append(label);
        const result = make("pre", "", "text-wrap text-break bg-light p-4"),
          actions = make("div", "", "d-flex gap-3 flex-wrap");
        const payload = () => ({
          ruleId: def.id,
          targetNode: row.nodeId,
          intervalMinutes: Number(interval.value),
          enabled: enabled.checked,
          paused: paused.checked,
          revision: current?.revision || 0
        });
        const dry = make("button", t("dry_run"), "btn btn-light-primary");
        dry.type = "button";
        dry.addEventListener("click", async () => {
          dry.disabled = true;
          try {
            result.textContent = JSON.stringify(
              await request("/rules/dry-run", { method: "POST", body: payload() }),
              null,
              2
            );
          } catch (e) {
            App.toast(e.message, true);
          } finally {
            dry.disabled = false;
          }
        });
        actions.append(dry);
        if (can("system.write") && (def.grants || [def.grant]).every(can)) {
          const save = make("button", t("save"), "btn btn-primary");
          save.type = "button";
          save.addEventListener("click", async () => {
            if (save.disabled) return;
            save.disabled = true;
            try {
              const body = payload();
              if (current && Boolean(current.paused) !== body.paused) {
                const review = await request("/rules/scope", { method: "POST", body });
                result.textContent = [
                  review.ruleId + " · " + review.targetNode,
                  App.t("admin_roadmap.pause_impact", {
                    queued: review.jobs.queued || 0,
                    running: review.jobs.running || 0
                  }),
                  App.t(review.online ? "admin_roadmap.pause_online" : "admin_roadmap.pause_offline")
                ].join("\n");
                const reason = await App.prompt(App.t("admin_roadmap.pause_reason"), "");
                if (reason == null || stopped) return;
                body.scopeReceipt = review.receipt;
                body.reason = reason.trim();
              }
              if (!(await App.ensureRecentAuth()) || !(await App.confirm(t("confirm"))) || stopped) return;
              current = await request("/rules", { method: "PUT", body });
              App.toast(t("saved"));
            } catch (e) {
              App.toast(e.message, true);
            } finally {
              save.disabled = false;
            }
          });
          actions.append(save);
        } else enabled.disabled = paused.disabled = interval.disabled = true;
        card.append(actions, result);
        content.append(card);
      }
      modal(t("rules") + " — " + row.nodeId, content);
    } catch (e) {
      if (!stopped) App.toast(e.message, true);
    }
  };
  const report = e => {
    if (!stopped && e.name !== "AbortError") App.toast(e.message, true);
  };
  const table = (tableId, title, headers, key, render) => {
    host.append(make("h3", title, "mt-6 mb-4"));
    const wrap = make("div", "", "table-responsive"),
      element = make("table", "", "table table-row-dashed align-middle"),
      head = make("thead"),
      tr = make("tr"),
      body = make("tbody");
    headers.forEach(x => tr.append(make("th", t(x))));
    head.append(tr);
    element.append(head, body);
    wrap.append(element);
    host.append(wrap);
    const pager = App.ui.dataTable({
      tableId,
      target: body,
      mode: "cursor",
      isActive: () => !stopped,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          "/" +
            key +
            "?" +
            new URLSearchParams({
              limit,
              q: query.q || "",
              ...(numbered ? { page } : cursor ? { cursor } : {})
            }),
          { signal }
        ),
      append: (rows, { target }) =>
        rows.forEach(row => {
          const item = make("tr");
          render(item, row);
          target.append(item);
        }),
      onError: report
    });
    tables.set(key, pager);
  };
  const cells = (tr, values) => values.forEach(value => tr.append(make("td", String(value ?? "—"), "text-break")));
  table(
    "admin.management-nodes",
    t("title"),
    ["node", "environment", "role", "state", "release", "last_seen", "actions"],
    "nodes",
    (tr, row) => {
      cells(tr, [
        row.nodeId + " / " + row.host,
        row.environment,
        row.role,
        t(row.state),
        row.sourceSha?.slice(0, 12),
        row.lastSeenAt ? App.formatDateTime(row.lastSeenAt) : "—"
      ]);
      const td = make("td");
      td.append(
        App.actionMenu(
          [
            { label: t("details"), action: () => inspect(row) },
            { label: t("rules"), action: () => configure(row) }
          ],
          { label: t("actions") }
        )
      );
      tr.append(td);
    }
  );
  table("admin.management-runs", t("runs"), ["rule", "node", "state", "details"], "runs", (tr, row) => {
    cells(tr, [t(row.ruleId), row.targetNode, t(row.status)]);
    const cell = make("td"),
      button = make("button", t("details"), "btn btn-sm btn-light");
    button.type = "button";
    button.addEventListener("click", () =>
      modal(t("details"), make("pre", JSON.stringify(row, App.siteTime.jsonReplacer, 2), "text-wrap text-break"))
    );
    cell.append(button);
    tr.append(cell);
  });
  const flush = async () => {
    if (stopped || reloadPending) return;
    reloadPending = true;
    try {
      while (!stopped && !document.hidden && dirty.size) {
        const batch = [...dirty];
        dirty.clear();
        await Promise.all(
          batch.map(pager =>
            Promise.resolve()
              .then(() => pager.refresh())
              .catch(report)
          )
        );
      }
    } finally {
      reloadPending = false;
    }
  };
  const changed = change => {
    if (stopped || document.hidden) return;
    // Older servers send {}. Reconnect, resume and manual refresh also resync both tables.
    const all = !change?.nodes && !change?.runs;
    for (const [key, pager] of tables) if (all || change[key]) dirty.add(pager);
    void flush();
  };
  search.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      void Promise.all([...tables.values()].map(pager => pager.reload({ q: search.value.trim() }))).catch(report);
    }, 250);
  });
  refresh.addEventListener("click", changed);
  const socket = App.socket;
  const stopFeed = App.watchAdminFeed?.("management", changed);
  socket?.on("management:changed", changed);
  socket?.on("connect", changed);
  void Promise.all([...tables.values()].map(pager => pager.ready.catch(report))).finally(() => {
    reloadPending = false;
    void flush();
  });
  return () => {
    stopped = true;
    stopFeed?.();
    dirty.clear();
    clearTimeout(debounce);
    detailAbort?.abort();
    refresh.removeEventListener("click", changed);
    tables.forEach(x => x.destroy());
    socket?.off("management:changed", changed);
    socket?.off("connect", changed);
    dialogs.forEach(x => x.hide());
    delete host.dataset.management;
  };
};
