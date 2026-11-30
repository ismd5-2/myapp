"use strict";
window.AndroidAutomationPackagePanel = (ctx, selection, opened) => {
  const { App, node, button, request, hasGrant, panel, note } = ctx;
  const t = key => App.t(`android_automation.${key}`),
    base = "/api/admin/android-automation/packages/library";
  const writer = hasGrant("android.write");
  let disposed = false,
    busy = false,
    pager = null,
    refreshAgain = false;
  const live = () => !disposed && ctx.isActive("automation");
  const fail = e => {
    if (live() && e?.name !== "AbortError") note(e?.message || t("failed"), true);
  };
  const section = node("section", "", "card card-flush mt-4");
  section.dataset.automationPackages = "1";
  const content = node("div", "", "card-body");
  content.append(node("h3", t("package_title"), "fs-5"), node("p", t("package_help"), "text-muted fs-7"));
  const toolbar = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const publish = button(
    t("package_publish"),
    () =>
      perform(async () => {
        const selected = selection();
        if (!selected.scriptId || selected.dirty) throw Error(t("trigger_select"));
        if (!(await confirm())) return;
        await request(base, {
          method: "POST",
          body: { scriptId: selected.scriptId, scriptRevision: selected.revision }
        });
        await refresh();
        note(t("saved"));
      }).catch(fail),
    "btn btn-sm btn-primary"
  );
  publish.dataset.packagePublish = "1";
  const reload = button(t("refresh"), () => refresh().catch(fail), "btn btn-sm btn-light-primary");
  toolbar.append(publish, reload);
  content.append(toolbar);
  const wrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed align-middle"),
    head = node("thead"),
    hr = node("tr"),
    body = node("tbody");
  body.dataset.packageRows = "1";
  for (const key of ["scripts", "revision", "package_access", "actions"]) {
    const th = node("th", t(key));
    th.scope = "col";
    hr.append(th);
  }
  head.append(hr);
  table.append(head, body);
  wrap.append(table);
  content.append(wrap);
  section.append(content);
  panel.append(section);
  function lock() {
    section.querySelectorAll("button").forEach(el => {
      if (!el.closest("[data-table-id]")) el.disabled = busy;
    });
    publish.disabled = busy || !writer;
  }
  async function confirm() {
    return (await App.ensureRecentAuth()) && live() && (await App.confirm(t("package_confirm"))) && live();
  }
  async function perform(task, write = true) {
    if (busy || !live() || (write && !writer)) return;
    busy = true;
    lock();
    try {
      await task();
    } finally {
      busy = false;
      if (live()) {
        lock();
        if (refreshAgain) {
          refreshAgain = false;
          await refresh();
        }
      }
    }
  }
  async function details(row) {
    const value = await App.prompt(t("package_revision"), String(row.revision));
    if (value === null || !live()) return null;
    if (!/^[1-9][0-9]*$/.test(value)) throw Error(t("package_invalid"));
    return request(base + "/" + encodeURIComponent(row.id) + "?revision=" + encodeURIComponent(value));
  }
  function download(row, artifact) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(artifact, null, 2)], { type: "application/json;charset=utf-8" })
    );
    try {
      const a = node("a");
      a.href = url;
      a.download = artifact.manifest.id + "-p" + row.selectedRevision + ".aapkg";
      a.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function action(row, kind) {
    return perform(async () => {
      if (kind === "download" || kind === "use") {
        const item = await details(row);
        if (!item || !live()) return;
        if (kind === "download") {
          download(item, item.artifact);
          return;
        }
        const targetId = await App.prompt(t("package_target"), item.artifact.manifest.id + "_copy");
        if (targetId === null || !live() || !(await confirm())) return;
        const result = await request(base + "/" + row.id + "/use", {
          method: "POST",
          body: { revision: item.selectedRevision, targetId }
        });
        if (live()) {
          await opened(result.id);
          note(t("package_imported"));
        }
        return;
      }
      if (!row.owned) return;
      let payload = {},
        method = "PUT",
        path = base + "/" + row.id;
      if (kind === "revise") {
        const chosen = selection();
        if (!chosen.scriptId || chosen.dirty) throw Error(t("trigger_select"));
        payload = {
          scriptId: chosen.scriptId,
          scriptRevision: chosen.revision,
          expectedRevision: row.revision,
          expectedAccessRevision: row.accessRevision
        };
      } else if (kind === "share") {
        const recipients = await App.prompt(t("package_recipients"), (row.sharedWith || []).join(","));
        if (recipients === null || !live()) return;
        payload = {
          expectedAccessRevision: row.accessRevision,
          recipientIds: recipients.trim() ? recipients.split(",").map(x => x.trim()) : []
        };
        method = "PATCH";
        path += "/shares";
      } else {
        method = "DELETE";
        payload = { expectedAccessRevision: row.accessRevision };
      }
      if (!(await confirm())) return;
      await request(path, { method, body: payload });
      if (live()) {
        await refresh();
        note(t("saved"));
      }
    }, kind !== "download");
  }
  async function refresh() {
    if (pager) return pager.refresh();
    pager = App.ui.dataTable({
      tableId: "admin.android-automation-packages",
      target: body,
      mode: "cursor",
      search: true,
      isActive: live,
      fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
        const params = new URLSearchParams({
          limit,
          q: query.q || "",
          ...(numbered ? { page } : cursor ? { cursor } : {})
        });
        const result = await request(base + "?" + params, { signal });
        return numbered ? result : { items: result.items || [], nextCursor: result.cursor };
      },
      append: (items, { target }) => {
        for (const row of items) {
          const tr = node("tr");
          tr.dataset.packageId = row.id;
          tr.append(
            node("td", row.title),
            node("td", String(row.revision)),
            node("td", t(row.owned ? "package_owned" : "package_shared"))
          );
          const cell = node("td");
          cell.append(
            App.actionMenu([
              { label: t("package_download"), action: () => action(row, "download").catch(fail) },
              writer ? { label: t("package_use"), action: () => action(row, "use").catch(fail) } : null,
              writer && row.owned
                ? { label: t("package_revise"), action: () => action(row, "revise").catch(fail) }
                : null,
              writer && row.owned
                ? { label: t("package_share"), action: () => action(row, "share").catch(fail) }
                : null,
              writer && row.owned
                ? { label: t("package_delete"), danger: true, action: () => action(row, "delete").catch(fail) }
                : null
            ])
          );
          tr.append(cell);
          target.append(tr);
        }
      },
      afterRender: lock,
      onError: fail
    });
    return pager.ready;
  }
  const changed = () => {
    if (!live()) return;
    if (busy) {
      refreshAgain = true;
      return;
    }
    refresh().catch(fail);
  };
  App.socket?.on("android:automation-packages", changed);
  App.socket?.on("connect", changed);
  lock();
  return {
    refresh,
    cleanup() {
      disposed = true;
      pager?.destroy();
      App.socket?.off("android:automation-packages", changed);
      App.socket?.off("connect", changed);
      section.remove();
    }
  };
};
