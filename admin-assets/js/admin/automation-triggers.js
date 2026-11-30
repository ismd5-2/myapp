"use strict";
window.AndroidAutomationTriggerPanel = (ctx, selection) => {
  const { App, node, button, field, request, hasGrant, panel, note } = ctx;
  const t = key => App.t(`android_automation.${key}`);
  const base = "/api/admin/android-automation/triggers";
  const writer = hasGrant("android.write");
  let disposed = false,
    busy = false,
    pager = null;
  const live = () => !disposed && ctx.isActive("automation");
  const fail = e => {
    if (live() && e?.name !== "AbortError") note(e?.message || t("failed"), true);
  };
  const section = node("section", "", "card card-flush mt-4");
  section.dataset.automationTriggers = "1";
  const content = node("div", "", "card-body");
  content.append(node("h3", t("trigger_title"), "fs-5"), node("p", t("trigger_help"), "text-muted fs-7"));
  const toolbar = node("div", "", "d-flex flex-wrap gap-2 align-items-end mb-3");
  const type = node("select", "", "form-select form-select-sm");
  type.dataset.triggerType = "1";
  for (const value of ["interval", "webhook"]) {
    const option = node("option", t("trigger_" + value));
    option.value = value;
    type.append(option);
  }
  const hours = node("input", "", "form-control form-control-sm");
  hours.type = "number";
  hours.min = "1";
  hours.max = "720";
  hours.value = "1";
  hours.dataset.triggerHours = "1";
  const holder = node("div");
  field(holder, t("trigger_type"), type);
  toolbar.append(holder);
  const timeHolder = node("div");
  field(timeHolder, t("trigger_hours"), hours);
  toolbar.append(timeHolder);
  type.addEventListener("change", () => {
    timeHolder.hidden = type.value !== "interval";
  });
  const create = button(
    t("trigger_create"),
    () =>
      perform(async () => {
        const selected = selection();
        if (!selected.scriptId || !selected.deviceId || selected.dirty) throw Error(t("trigger_select"));
        const intervalMs = Number(hours.value) * 3600000;
        if (
          type.value === "interval" &&
          (!Number.isSafeInteger(intervalMs) || intervalMs < 3600000 || intervalMs > 2592000000)
        )
          throw Error(t("trigger_invalid"));
        const payload = {
          type: type.value,
          scriptId: selected.scriptId,
          deviceId: selected.deviceId,
          enabled: false,
          ...(type.value === "interval" ? { intervalMs } : {})
        };
        if (
          !(await App.ensureRecentAuth()) ||
          !live() ||
          !(await App.confirm(App.t("android_automation.trigger_confirm_create", { script: selected.scriptId }))) ||
          !live()
        )
          return;
        const result = await request(base, { method: "POST", body: payload });
        if (!live()) return;
        if (result.secret) await App.alert(t("trigger_secret_once") + "\n" + result.webhookPath + "\n" + result.secret);
        await refresh();
        note(t("saved"));
      }).catch(fail),
    "btn btn-sm btn-primary"
  );
  create.dataset.triggerCreate = "1";
  const reload = button(t("refresh"), () => refresh().catch(fail), "btn btn-sm btn-light-primary");
  toolbar.append(create, reload);
  content.append(toolbar);
  const wrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed align-middle");
  const head = node("thead"),
    headRow = node("tr");
  for (const key of ["scripts", "device", "trigger_type", "status", "trigger_next", "trigger_last", "actions"]) {
    const th = node("th", t(key));
    th.scope = "col";
    headRow.append(th);
  }
  head.append(headRow);
  table.append(head);
  const body = node("tbody");
  body.dataset.triggerRows = "1";
  table.append(body);
  wrap.append(table);
  content.append(wrap);
  section.append(content);
  panel.append(section);
  function lock() {
    for (const control of [...toolbar.querySelectorAll("button,input,select"), ...body.querySelectorAll("button")])
      control.disabled = busy || (!writer && control !== reload);
    create.disabled = busy || !writer;
  }
  async function perform(task) {
    if (busy || !writer || !live()) return;
    busy = true;
    lock();
    try {
      await task();
    } finally {
      busy = false;
      if (live()) lock();
    }
  }
  async function change(row, action) {
    return perform(async () => {
      if (!(await App.ensureRecentAuth()) || !live()) return;
      let intervalMs;
      if (action === "interval") {
        const hours = await App.prompt(
          t("trigger_confirm_interval") + " " + t("trigger_hours"),
          String(row.intervalMs / 3600000)
        );
        if (hours === null || !live()) return;
        intervalMs = Number(hours) * 3600000;
        if (!Number.isSafeInteger(intervalMs) || intervalMs < 3600000 || intervalMs > 2592000000)
          throw Error(t("trigger_invalid"));
      } else if (
        !(await App.confirm(
          t(
            action === "remove"
              ? "trigger_confirm_delete"
              : action === "rotate"
                ? "trigger_confirm_rotate"
                : row.enabled
                  ? "confirm_disable"
                  : "confirm_enable"
          )
        )) ||
        !live()
      )
        return;
      const result = await request(base + "/" + encodeURIComponent(row.id), {
        method: action === "remove" ? "DELETE" : "PATCH",
        body: {
          expectedRevision: row.revision,
          ...(action === "interval"
            ? { intervalMs }
            : action === "toggle"
              ? { enabled: !row.enabled }
              : action === "rotate"
                ? { rotateSecret: true }
                : {})
        }
      });
      if (!live()) return;
      if (result.secret) await App.alert(t("trigger_secret_once") + "\n" + result.webhookPath + "\n" + result.secret);
      await refresh();
      note(t("saved"));
    });
  }
  async function refresh() {
    if (pager) return pager.refresh();
    pager = App.ui.dataTable({
      tableId: "admin.android-automation-triggers",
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
          tr.dataset.triggerId = row.id;
          const last = t("trigger_result_" + row.lastResult) + (row.reason ? " · " + row.reason : "");
          for (const text of [
            row.scriptId + " · " + t("revision") + " " + row.scriptRevision,
            row.deviceId,
            t("trigger_" + row.type),
            t(row.enabled ? "enabled" : "disabled"),
            row.nextRunAt ? new Date(row.nextRunAt).toLocaleString() : t("trigger_none"),
            last
          ])
            tr.append(node("td", text));
          const cell = node("td");
          if (writer) {
            const menu = App.actionMenu([
              {
                label: t(row.enabled ? "confirm_disable" : "confirm_enable"),
                action: () => change(row, "toggle").catch(fail)
              },
              row.type === "interval"
                ? { label: t("trigger_edit_interval"), action: () => change(row, "interval").catch(fail) }
                : null,
              row.type === "webhook"
                ? { label: t("trigger_rotate"), action: () => change(row, "rotate").catch(fail) }
                : null,
              { label: t("trigger_delete"), danger: true, action: () => change(row, "remove").catch(fail) }
            ]);
            cell.append(menu);
          }
          if (row.webhookPath) {
            const path = node("code", row.webhookPath, "d-block text-break fs-8 mt-2");
            cell.append(path);
          }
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
    if (live()) refresh().catch(fail);
  };
  App.socket?.on("android:automation-triggers", changed);
  App.socket?.on("connect", changed);
  lock();
  return {
    refresh,
    cleanup() {
      disposed = true;
      pager?.destroy();
      App.socket?.off("android:automation-triggers", changed);
      App.socket?.off("connect", changed);
      section.remove();
    }
  };
};
