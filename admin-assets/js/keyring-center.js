"use strict";

window.renderKeyringCenter = (host, { has, alive }) => {
  const t = (key, values) => App.t(`nc.${key}`, values);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const icon = name => {
    const el = node("i", "", "ki-outline ki-" + name + " fs-3");
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  const button = (key, color) => {
    const el = node("button", t(key), "btn btn-sm text-wrap btn-" + color);
    el.type = "button";
    return el;
  };
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const live = () => !signal.aborted && host.isConnected && alive();
  const writable = has("secrets.write");
  const request = (path, options) =>
    App.request("/api/admin/core/credentials/keyring" + path, { signal, ...options }).then(result => result.data);
  let pager, plan, expiryTimer, activeId;
  let busy = false,
    reading = false,
    dirty = false;

  const section = node("section", "", "card border"),
    body = node("div", "", "card-body p-4 p-md-6"),
    header = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4"),
    state = node("div", "", "keyring-overview row g-3 mb-3"),
    note = node("div", App.t("common.loading"), "text-muted fs-7 mb-3"),
    detail = node("div", "", "bg-light rounded p-4 mb-4 text-break"),
    history = node("div", "", "mt-5");
  section.dataset.keyringCenter = "1";
  note.setAttribute("role", "status");
  detail.dataset.keyringPlan = "1";
  detail.setAttribute("aria-live", "polite");
  detail.hidden = history.hidden = true;
  const preview = button("keyring_preview", "light-primary"),
    refresh = button("config_refresh", "light"),
    execute = button("keyring_execute", "primary"),
    discard = button("keyring_discard", "light-danger");
  preview.dataset.keyringPreview = refresh.dataset.keyringRefresh = execute.dataset.keyringExecute = "1";
  discard.dataset.keyringDiscard = "1";
  preview.prepend(icon("eye"));
  refresh.prepend(icon("arrows-circle"));
  header.append(node("h3", t("keyring_title"), "fs-4 mb-0 me-auto"));
  if (writable) header.append(preview);
  header.append(refresh);
  const tableWrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed gy-3 align-middle mb-0"),
    rows = node("tbody"),
    head = node("tr", "", "text-muted fs-7 fw-semibold");
  table.dataset.keyringHistory = "1";
  table.setAttribute("aria-label", t("keyring_history"));
  const labels = ["keyring_time", "keyring_target", "keyring_status", "keyring_progress"];
  if (writable) labels.push("config_actions");
  labels.forEach(key => head.append(node("th", t(key))));
  table.createTHead().append(head);
  table.append(rows);
  tableWrap.append(table);
  history.append(node("h4", t("keyring_history"), "fs-5 mb-3"), tableWrap);
  body.append(header, state, note, node("p", t("keyring_help"), "text-muted fs-7 mb-3"), detail, history);
  section.append(body);
  host.append(section);

  function purposePanel(purpose) {
    const backup = purpose.purpose === "backup";
    const column = node("div", "", "col-12 col-md-6");
    const panel = node("div", "", "keyring-purpose rounded border p-4 h-100 text-break");
    const label = node(
      "h4",
      t(backup ? "keyring_backup" : "keyring_credentials"),
      "d-flex align-items-center gap-2 fs-6 mb-2"
    );
    label.prepend(icon(backup ? "archive" : "key"));
    panel.append(label);
    column.append(panel);
    if (!purpose.available) {
      panel.append(node("span", t("keyring_unavailable"), "badge badge-light-warning text-wrap"));
      return column;
    }
    const ids = purpose.keys.filter(key => key.mode === "decrypt-only").map(key => key.id);
    const active = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    active.append(
      node("span", t("keyring_active"), "badge badge-light-success text-wrap"),
      node("strong", purpose.activeId)
    );
    panel.append(active);
    if (ids.length)
      panel.append(node("div", t("keyring_decrypt_only") + " · " + ids.join(", "), "text-muted fs-7 mt-2"));
    return column;
  }

  const expired = item => !(Date.parse(item.expiresAt) > Date.now());
  function syncActions() {
    refresh.disabled = reading || busy;
    preview.disabled = reading || busy || !activeId;
    execute.disabled = preview.disabled || !plan || plan.activeId !== activeId || expired(plan);
    discard.disabled = busy;
    for (const cancel of rows.querySelectorAll("[data-rotation-cancel]")) cancel.disabled = busy;
  }
  function clearPlan() {
    clearTimeout(expiryTimer);
    plan = null;
    detail.replaceChildren();
    detail.hidden = true;
  }
  function showPlan(item) {
    clearPlan();
    plan = item;
    const target = node("div", t("keyring_target") + " · " + item.activeId + " · " + item.host, "fw-semibold");
    const deadline = node("div", t("keyring_expires", { date: App.formatDateTime(item.expiresAt) }), "fs-7 text-muted");
    const fields = node("details", "", "mt-3");
    fields.open = true;
    fields.append(node("summary", t("keyring_fields"), "fw-semibold cursor-pointer"));
    let count = 0,
      total = 0;
    for (const field of item.counts) {
      if (!field.encrypted) continue;
      total += field.encrypted;
      count += field.needsRotation;
      const line = node("div", "", "d-flex flex-wrap justify-content-between gap-2 border-bottom py-2 fs-7");
      line.append(
        node("span", field.collection + "." + field.field, "font-monospace"),
        node("span", field.needsRotation + " / " + field.encrypted, field.needsRotation ? "fw-bold" : "text-muted")
      );
      fields.append(line);
    }
    const commands = node("div", "", "d-flex flex-wrap gap-3 mt-4");
    commands.append(execute, discard);
    detail.append(target, deadline, node("div", t("keyring_summary", { count, total }), "fw-semibold mt-3"));
    if (total) detail.append(fields);
    detail.append(commands);
    detail.hidden = false;
    expiryTimer = setTimeout(
      () => {
        if (!live() || plan !== item) return;
        deadline.textContent = t("keyring_expired");
        execute.disabled = true;
      },
      Math.max(0, Date.parse(item.expiresAt) - Date.now())
    );
  }

  async function perform(confirmKey, action) {
    if (!writable || busy || !live()) return;
    busy = true;
    syncActions();
    try {
      if (confirmKey && !(await App.confirm(t(confirmKey)))) return;
      if (!live() || !(await App.ensureRecentAuth({ signal })) || !live()) return;
      await action();
    } catch (error) {
      if (!live()) return;
      if (error.status === 409 || error.status === 404) clearPlan();
      App.toast(error.message, true);
      await load();
    } finally {
      busy = false;
      if (live()) {
        syncActions();
        if (dirty && !reading) void load();
      }
    }
  }
  function cancelRun(item) {
    return perform(item.status === "preview" ? "keyring_discard_confirm" : "keyring_cancel_confirm", async () => {
      const result = await request("/" + item.id + "/cancel", { method: "POST", body: {} });
      if (!live()) return;
      if (item.id === plan?.id) clearPlan();
      App.toast(statusText(result));
      await load();
    });
  }
  discard.onclick = () => plan && cancelRun(plan);
  preview.onclick = () =>
    perform(null, async () => {
      if (!activeId) return;
      clearPlan();
      const result = await request("/preview", { method: "POST", body: {} });
      if (!live()) return;
      if (result.activeId !== activeId) {
        App.toast(t("keyring_not_ready"), true);
        await load();
        return;
      }
      showPlan(result);
      await pager?.reload();
    });
  execute.onclick = () => {
    const item = plan;
    if (!item || execute.disabled) return;
    return perform("keyring_execute_confirm", async () => {
      if (plan !== item || activeId !== item.activeId || expired(item)) return;
      const result = await request("/" + item.id + "/execute", { method: "POST", body: { confirmed: true } });
      if (!live()) return;
      clearPlan();
      App.toast(result.status === "queued" ? t("keyring_queued") : statusText(result));
      await load();
    });
  };

  const progressText = item =>
    t("keyring_counts", {
      processed: item.processed || 0,
      changed: item.changed || 0,
      failed: item.failed || 0
    });
  const statusText = item => {
    if (item.status === "running" && item.cancelRequested) return t("keyring_stopping");
    if (item.status === "preview" && expired(item)) return App.t("login_security.expired");
    return t("keyring_state_" + item.status);
  };
  function appendHistory(items, { target }) {
    for (const item of items) {
      if (plan?.id === item.id && item.status !== "preview") clearPlan();
      const row = node("tr");
      row.dataset.rotationId = item.id;
      const destination = node("td", item.activeId, "text-break fw-semibold");
      destination.append(node("div", item.host, "fw-normal text-muted fs-7"));
      const status = node("td");
      const tone = { completed: "success", partial: "warning", running: "primary", queued: "info" }[item.status];
      status.append(node("span", statusText(item), "badge text-wrap badge-light-" + (tone || "secondary")));
      const progress = node("td", progressText(item), "text-break fs-7");
      progress.dataset.rotationProgress = "1";
      row.append(node("td", App.formatDateTime(item.createdAt), "fs-7"), destination, status, progress);
      if (writable) {
        const commands = node("td");
        if (["preview", "queued", "running"].includes(item.status) && !item.cancelRequested) {
          const cancel = button(item.status === "preview" ? "keyring_discard" : "keyring_cancel", "light-danger");
          cancel.dataset.rotationCancel = "1";
          cancel.disabled = busy;
          cancel.onclick = () => cancelRun(item);
          commands.append(cancel);
        }
        row.append(commands);
      }
      labels.forEach((key, index) => (row.cells[index].dataset.label = t(key)));
      target.append(row);
    }
  }
  async function load() {
    if (!live()) return;
    if (reading) {
      dirty = true;
      return;
    }
    dirty = false;
    reading = true;
    syncActions();
    try {
      const status = await request("");
      if (!live()) return;
      state.replaceChildren(purposePanel(status.secrets), purposePanel(status.backup));
      activeId = status.secrets.versioned && status.secrets.activeId;
      if (plan && plan.activeId !== activeId) clearPlan();
      note.textContent = activeId ? "" : t("keyring_setup_required");
      note.hidden = Boolean(activeId);
      refresh.replaceChildren(icon("arrows-circle"), t("config_refresh"));
      history.hidden = false;
      if (pager) {
        await pager.refresh();
        return;
      }
      pager = App.ui.dataTable({
        tableId: "admin.keyring-history",
        search: true,
        target: rows,
        mode: "cursor",
        isActive: live,
        fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
          request(
            "/runs?" +
              new URLSearchParams({
                limit,
                q: query.q || "",
                ...(numbered ? { page } : cursor ? { cursor } : {})
              }),
            { signal }
          ),
        append: appendHistory
      });
      await pager.ready;
    } catch (error) {
      if (!live()) return;
      activeId = null;
      clearPlan();
      state.replaceChildren();
      note.hidden = false;
      note.textContent = t("keyring_load_error");
      refresh.replaceChildren(icon("arrows-circle"), App.t("table_controls.retry"));
      App.toast(error.message, true);
    } finally {
      reading = false;
      if (live()) syncActions();
      if (dirty && !busy && live()) void load();
    }
  }
  const changed = message => {
    if (!live()) return;
    if (plan && message?.id === plan.id) clearPlan();
    if (message?.progress) {
      const row = [...rows.children].find(row => row.dataset.rotationId === message.id);
      const target = row?.querySelector("[data-rotation-progress]");
      if (target) target.textContent = progressText(message.progress);
    } else if (busy) dirty = true;
    else void load();
  };
  const reconnect = () => changed();
  refresh.onclick = reconnect;
  App.socket?.on("admin:keyring", changed);
  App.socket?.on("connect", reconnect);
  void load();
  return () => {
    lifetime.abort();
    clearPlan();
    pager?.destroy();
    App.socket?.off("admin:keyring", changed);
    App.socket?.off("connect", reconnect);
  };
};
