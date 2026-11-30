"use strict";
window.AndroidAutomationBatchPanel = (ctx, selection) => {
  const { App, node, button, field, request, hasGrant, panel, note } = ctx;
  const t = (key, vars) => App.t(`android_automation.${key}`, vars),
    base = "/api/admin/android-automation/batches",
    writer = hasGrant("android.write");
  let disposed = false,
    busy = false,
    listPager,
    devicePager,
    detailPager,
    generation = 0;
  let detailId = null,
    pending = null,
    again = false;
  const selected = new Set(),
    live = () => !disposed && ctx.isActive("automation");
  const fail = e => {
    if (live() && e?.name !== "AbortError") note(e?.message || t("failed"), true);
  };
  const section = node("section", "", "card card-flush mt-4");
  section.dataset.automationBatches = "1";
  const content = node("div", "", "card-body");
  content.append(node("h3", t("batch_title"), "fs-5"), node("p", t("batch_help"), "text-muted fs-7"));
  const toolbar = node("div", "", "d-flex flex-wrap gap-2 align-items-end mb-3");
  function select(key, values) {
    const input = node("select", "", "form-select form-select-sm");
    input.dataset[key] = "1";
    for (const value of values) {
      const option = node("option", t("batch_" + key + "_" + value));
      option.value = value;
      input.append(option);
    }
    const holder = node("div");
    field(holder, t("batch_" + key), input);
    toolbar.append(holder);
    return input;
  }
  const mode = select("mode", ["continuous", "once"]),
    parallel = select("parallel", ["1", "2", "3"]),
    offline = select("offline", ["wait", "skip"]),
    when = select("when", ["now", "next_online"]);
  const selectionCount = node("span", "", "text-muted fs-7");
  const deviceWrap = node("div", "", "table-responsive mb-3");
  deviceWrap.style.maxHeight = "220px";
  deviceWrap.style.overflowY = "auto";
  const deviceTable = node("table", "", "table table-row-dashed align-middle"),
    deviceBody = node("tbody");
  deviceBody.dataset.batchDevices = "1";
  const deviceHead = node("thead");
  const deviceHeader = node("tr");
  for (const label of [t("batch_select"), t("device"), t("status")]) {
    const cell = node("th", label);
    cell.scope = "col";
    deviceHeader.append(cell);
  }
  deviceHead.append(deviceHeader);
  deviceTable.append(deviceHead, deviceBody);
  deviceWrap.append(deviceTable);
  const clear = button(
    t("batch_clear"),
    () => {
      selected.clear();
      deviceBody.querySelectorAll("input").forEach(x => (x.checked = false));
      selectionCount.textContent = t("batch_selected", { count: selected.size });
    },
    "btn btn-sm btn-light"
  );
  const start = button(
    t("batch_start"),
    () =>
      perform(async () => {
        let payload = pending;
        if (!payload) {
          const chosen = selection();
          if (!chosen.scriptId || chosen.dirty || !chosen.enabled || !selected.size) throw Error(t("batch_select"));
          payload = {
            scriptId: chosen.scriptId,
            revision: chosen.revision,
            devices: [...selected],
            maxParallel: Number(parallel.value),
            continuous: mode.value === "continuous",
            offlinePolicy: offline.value,
            startWhen: when.value,
            requestId: crypto.randomUUID()
          };
        }
        if (
          !(await App.ensureRecentAuth()) ||
          !live() ||
          !(await App.confirm(t("batch_confirm", { count: payload.devices.length }))) ||
          !live()
        )
          return;
        pending = payload;
        lock();
        await request(base, { method: "POST", body: payload });
        pending = null;
        if (live()) {
          await refresh();
          note(t("saved"));
        }
      }).catch(fail),
    "btn btn-sm btn-primary"
  );
  start.dataset.batchStart = "1";
  const reload = button(t("refresh"), () => refresh().catch(fail), "btn btn-sm btn-light-primary");
  toolbar.append(start, reload, clear, selectionCount);
  content.append(toolbar, deviceWrap);
  function table(keys, attribute) {
    const wrap = node("div", "", "table-responsive"),
      table = node("table", "", "table table-row-dashed align-middle"),
      head = node("thead"),
      tr = node("tr"),
      body = node("tbody");
    body.dataset[attribute] = "1";
    for (const key of keys) {
      const th = node("th", t(key));
      th.scope = "col";
      tr.append(th);
    }
    head.append(tr);
    table.append(head, body);
    wrap.append(table);
    content.append(wrap);
    return body;
  }
  const body = table(["scripts", "status", "batch_progress", "actions"], "batchRows");
  const detailTitle = node("h4", t("batch_details"), "fs-6 mt-4");
  detailTitle.hidden = true;
  content.append(detailTitle);
  const details = table(["device", "status", "batch_iterations", "last_type", "reason"], "batchDetails");
  details.parentElement.parentElement.hidden = true;
  section.append(content);
  panel.append(section);
  function lock() {
    section.querySelectorAll("button,input,select").forEach(el => {
      if (!el.closest("[data-table-id]") && el.type !== "search") el.disabled = busy;
    });
    for (const el of [mode, parallel, offline, when, clear]) el.disabled = busy || !writer || !!pending;
    deviceBody.querySelectorAll("input").forEach(el => (el.disabled = busy || !writer || !!pending));
    start.disabled = busy || !writer;
    start.textContent = t(pending ? "batch_retry" : "batch_start");
    selectionCount.textContent = t("batch_selected", { count: selected.size });
  }
  async function perform(task) {
    if (busy || !writer || !live()) return;
    busy = true;
    lock();
    try {
      await task();
    } finally {
      busy = false;
      if (live()) {
        lock();
        if (again) {
          again = false;
          await refresh();
        }
      }
    }
  }
  async function tablePage(path, { page, cursor, limit, query, signal, numbered }) {
    const params = new URLSearchParams({ limit, ...query, ...(numbered ? { page } : cursor ? { cursor } : {}) });
    const result = await request(path + "?" + params, { signal });
    return numbered ? result : { items: result.items || [], nextCursor: result.cursor };
  }
  async function devices() {
    if (devicePager) return devicePager.refresh();
    devicePager = App.ui.dataTable({
      tableId: "admin.android-automation-batch-devices",
      target: deviceBody,
      mode: "cursor",
      search: true,
      query: { available: "1" },
      isActive: live,
      fetchPage: context => tablePage("/api/admin/android-devices", context),
      append: (items, { target }) => {
        for (const row of items) {
          const tr = node("tr"),
            cell = node("td"),
            input = node("input", "", "form-check-input");
          input.type = "checkbox";
          input.value = row.id;
          input.checked = selected.has(row.id);
          input.setAttribute("aria-label", row.name);
          input.addEventListener("change", () => {
            if (input.checked) selected.add(row.id);
            else selected.delete(row.id);
            lock();
          });
          cell.append(input);
          tr.append(cell, node("td", row.name), node("td", t(row.online ? "online" : "offline")));
          target.append(tr);
        }
      },
      afterRender: lock,
      onError: fail
    });
    return devicePager.ready;
  }
  async function showDetails(id) {
    detailId = id;
    detailPager?.destroy();
    detailPager = null;
    details.replaceChildren();
    detailTitle.hidden = false;
    details.parentElement.parentElement.hidden = false;
    detailPager = App.ui.dataTable({
      tableId: "admin.android-automation-batch-details",
      target: details,
      mode: "cursor",
      search: true,
      isActive: () => live() && detailId === id,
      fetchPage: context => tablePage(base + "/" + id, context),
      append: (items, { target }) => {
        for (const job of items) {
          const tr = node("tr");
          for (const value of [
            job.deviceId,
            t("batch_state_" + job.state),
            String(job.completed),
            job.lastType,
            job.reason
          ]) {
            const td = node("td", value);
            td.className = "text-break";
            tr.append(td);
          }
          target.append(tr);
        }
      },
      onError: fail
    });
    return detailPager.ready;
  }
  async function stop(row) {
    return perform(async () => {
      if (!(await App.ensureRecentAuth()) || !live() || !(await App.confirm(t("batch_confirm_stop"))) || !live())
        return;
      await request(base + "/" + row.id + "/cancel", { method: "POST", body: { expectedRevision: row.revision } });
      if (live()) {
        await refresh();
        note(t("saved"));
      }
    });
  }
  async function refresh() {
    if (!live()) return;
    const index = ++generation;
    if (pending) {
      try {
        await request(base + "/" + pending.requestId);
        if (live() && index === generation) pending = null;
      } catch {}
    }
    if (!live() || index !== generation) return;
    if (!listPager) {
      listPager = App.ui.dataTable({
        tableId: "admin.android-automation-batches",
        target: body,
        mode: "cursor",
        search: true,
        isActive: live,
        fetchPage: context => tablePage(base, context),
        append: (items, { target }) => {
          for (const row of items) {
            const tr = node("tr");
            tr.dataset.batchId = row.id;
            const title = node("td", row.scriptId + " · " + row.scriptRevision);
            title.append(node("small", row.id, "d-block text-break text-muted"));
            const progress = Object.entries(row.counts)
              .map(([state, count]) => t("batch_state_" + state) + ": " + count)
              .join(" · ");
            tr.append(title, node("td", t("batch_state_" + row.status)), node("td", progress));
            const cell = node("td");
            cell.append(
              App.actionMenu([
                { label: t("batch_details"), action: () => showDetails(row.id).catch(fail) },
                writer && !row.cancelled && ["queued", "running"].includes(row.status)
                  ? { label: t("batch_stop"), danger: true, action: () => stop(row).catch(fail) }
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
      await listPager.ready;
    } else await listPager.refresh();
    if (!live() || index !== generation) return;
    if (detailPager) await detailPager.refresh();
    lock();
  }
  const changed = () => {
    if (!live()) return;
    if (busy) {
      again = true;
      return;
    }
    refresh().catch(fail);
  };
  const deviceChanged = change => {
    if (!live()) return;
    if ((change?.revoked || change?.deleted) && selected.delete(change.id)) lock();
    if (!busy) devices().catch(fail);
  };
  App.socket?.on("android:automation-batches", changed);
  App.socket?.on("android:changed", deviceChanged);
  const reconnect = () => {
    changed();
    deviceChanged();
  };
  App.socket?.on("connect", reconnect);
  lock();
  return {
    refresh: async () => {
      await devices();
      await refresh();
    },
    cleanup() {
      disposed = true;
      generation++;
      listPager?.destroy();
      devicePager?.destroy();
      detailPager?.destroy();
      App.socket?.off("android:automation-batches", changed);
      App.socket?.off("android:changed", deviceChanged);
      App.socket?.off("connect", reconnect);
      section.remove();
    }
  };
};
