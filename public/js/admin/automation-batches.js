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
    generation = 0,
    deviceGeneration = 0,
    detailGeneration = 0;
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
  deviceTable.append(deviceBody);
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
    section.querySelectorAll("button,input,select").forEach(el => (el.disabled = busy));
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
  async function devices() {
    const index = ++deviceGeneration;
    devicePager?.destroy();
    deviceBody.replaceChildren();
    let cursor = null,
      more = true;
    devicePager = App.infiniteTable({
      target: deviceBody,
      threshold: 0.8,
      hasMore: () => live() && more && index === deviceGeneration,
      loadMore: async () => {
        const page = await request(
          "/api/admin/android-devices" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "")
        );
        if (!live() || index !== deviceGeneration) return;
        for (const row of page.items || []) {
          if (row.revoked) {
            selected.delete(row.id);
            continue;
          }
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
          deviceBody.append(tr);
        }
        cursor = page.cursor;
        more = page.hasMore === true;
        lock();
      }
    });
    await devicePager.check(true);
  }
  async function showDetails(id) {
    detailId = id;
    const index = ++detailGeneration;
    detailPager?.destroy();
    details.replaceChildren();
    detailTitle.hidden = false;
    details.parentElement.parentElement.hidden = false;
    let cursor = null,
      more = true;
    detailPager = App.infiniteTable({
      target: details,
      threshold: 0.8,
      hasMore: () => live() && more && index === detailGeneration,
      loadMore: async () => {
        const page = await request(base + "/" + id + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
        if (!live() || index !== detailGeneration) return;
        for (const job of page.items || []) {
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
          details.append(tr);
        }
        cursor = page.cursor;
        more = page.hasMore === true;
      }
    });
    await detailPager.check(true);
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
    listPager?.destroy();
    body.replaceChildren();
    if (pending) {
      try {
        await request(base + "/" + pending.requestId);
        if (live()) pending = null;
      } catch {}
    }
    let cursor = null,
      more = true;
    listPager = App.infiniteTable({
      target: body,
      threshold: 0.8,
      hasMore: () => live() && more && index === generation,
      loadMore: async () => {
        const page = await request(base + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
        if (!live() || index !== generation) return;
        for (const row of page.items || []) {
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
          body.append(tr);
        }
        cursor = page.cursor;
        more = page.hasMore === true;
        lock();
      }
    });
    await listPager.check(true);
    if (detailId && live()) await showDetails(detailId);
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
  const deviceChanged = () => {
    if (live() && !busy) devices().catch(fail);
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
      deviceGeneration++;
      detailGeneration++;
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
