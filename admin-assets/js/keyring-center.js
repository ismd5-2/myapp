"use strict";
window.renderKeyringCenter = async (host, { has, alive }) => {
  const t = key => App.t(`nc.` + key);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = (path, options) =>
    App.request("/api/admin/core/credentials/keyring" + path, options).then(result => result.data);
  let destroyed = false,
    pager = null,
    plan = null,
    busy = false,
    reading = false,
    dirty = false,
    allowedPreview = false,
    readController;
  const live = () => !destroyed && host.isConnected && alive();
  const writable = has("secrets.write");
  const section = node("section", "", "card border mb-6"),
    body = node("div", "", "card-body");
  section.append(body);
  section.dataset.keyringCenter = "1";
  const title = node("h3", t("keyring_title"), "fs-4"),
    state = node("div", "", "text-break mb-4");
  const help = node("p", t("keyring_help"), "text-muted fs-7");
  const actions = node("div", "", "d-flex flex-wrap gap-3 my-4");
  const preview = node("button", t("keyring_preview"), "btn btn-light-primary"),
    execute = node("button", t("keyring_execute"), "btn btn-primary");
  preview.type = execute.type = "button";
  execute.hidden = true;
  preview.disabled = !writable;
  actions.append(preview, execute);
  const refresh = node("button", t("config_refresh"), "btn btn-light");
  refresh.type = "button";
  refresh.onclick = () =>
    void load().catch(error => {
      if (live()) App.toast(error.message, true);
    });
  actions.append(refresh);
  const detail = node("pre", "", "bg-light p-4 rounded text-break");
  detail.style.whiteSpace = "pre-wrap";
  detail.hidden = true;
  const tableWrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-bordered align-middle"),
    rows = node("tbody");
  const thead = node("thead"),
    tr = node("tr");
  ["keyring_time", "keyring_target", "keyring_status", "keyring_progress", "config_actions"].forEach(key =>
    tr.append(node("th", t(key)))
  );
  thead.append(tr);
  table.append(thead, rows);
  tableWrap.append(table);
  body.append(title, state, help, actions, detail, tableWrap);
  host.append(section);
  const progressText = item =>
    App.t("nc.keyring_counts", {
      processed: item.processed || 0,
      changed: item.changed || 0,
      failed: item.failed || 0
    });
  async function load() {
    if (!live()) return;
    if (reading) {
      dirty = true;
      return;
    }
    reading = true;
    readController = new AbortController();
    try {
      const status = await request("", { signal: readController.signal });
      if (!live()) return;
      state.replaceChildren();
      for (const purpose of [status.secrets, status.backup]) {
        const label = t(purpose.purpose === "backup" ? "keyring_backup" : "keyring_credentials");
        state.append(
          node(
            "p",
            label +
              ": " +
              (purpose.available
                ? purpose.activeId +
                  " · " +
                  purpose.keys
                    .map(x => x.id + " (" + t(x.mode === "active" ? "keyring_active" : "keyring_decrypt_only") + ")")
                    .join(", ")
                : t("keyring_unavailable"))
          )
        );
      }
      allowedPreview = writable && status.secrets.versioned;
      preview.disabled = !allowedPreview || busy;
      if (!status.secrets.versioned) state.append(node("p", t("keyring_setup_required"), "text-muted"));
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
        append: (items, { target }) => {
          for (const item of items) {
            const row = node("tr");
            row.dataset.rotationId = item.id;
            row.append(
              node("td", App.formatDateTime(item.createdAt)),
              node("td", item.activeId + " · " + item.host, "text-break"),
              node("td", t("keyring_state_" + item.status))
            );
            const progress = node("td", progressText(item), "text-break");
            progress.dataset.rotationProgress = "1";
            row.append(progress);
            const commands = node("td");
            if (writable && ["preview", "queued", "running"].includes(item.status)) {
              const cancel = node("button", t("keyring_cancel"), "btn btn-sm btn-light-danger");
              cancel.type = "button";
              cancel.onclick = async () => {
                if (!live() || !(await App.confirm(t("keyring_cancel_confirm"))) || !(await App.ensureRecentAuth()))
                  return;
                try {
                  await request("/" + item.id + "/cancel", { method: "POST", body: {} });
                  if (live()) await load();
                } catch (error) {
                  if (live()) App.toast(error.message, true);
                }
              };
              commands.append(cancel);
            }
            row.append(commands);
            target.append(row);
          }
        }
      });
      await pager.ready;
    } finally {
      reading = false;
      if (dirty && live()) {
        dirty = false;
        void load().catch(error => {
          if (live()) App.toast(error.message, true);
        });
      }
    }
  }
  preview.onclick = async () => {
    if (busy || !live() || !(await App.ensureRecentAuth())) return;
    busy = true;
    preview.disabled = true;
    try {
      plan = await request("/preview", { method: "POST", body: {} });
      if (!live()) return;
      detail.textContent = JSON.stringify(
        {
          activeId: plan.activeId,
          expiresAt: plan.expiresAt,
          counts: plan.counts.map(({ collection, field, needsRotation }) => ({ collection, field, needsRotation }))
        },
        null,
        2
      );
      detail.hidden = false;
      execute.hidden = false;
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
      if (live()) preview.disabled = !allowedPreview;
    }
  };
  execute.onclick = async () => {
    if (
      busy ||
      !plan ||
      !live() ||
      !(await App.confirm(t("keyring_execute_confirm"))) ||
      !(await App.ensureRecentAuth())
    )
      return;
    busy = true;
    execute.disabled = true;
    try {
      await request("/" + plan.id + "/execute", { method: "POST", body: { confirmed: true } });
      if (!live()) return;
      execute.hidden = detail.hidden = true;
      plan = null;
      await load();
      App.toast(t("keyring_queued"));
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
      execute.disabled = false;
      preview.disabled = !allowedPreview;
    }
  };
  const changed = message => {
    if (!live()) return;
    if (message?.progress) {
      const row = [...rows.children].find(row => row.dataset.rotationId === message.id);
      const target = row?.querySelector("[data-rotation-progress]");
      if (target) target.textContent = progressText(message.progress);
    } else
      void load().catch(error => {
        if (live()) App.toast(error.message, true);
      });
  };
  const reconnect = () => changed();
  App.socket?.on("admin:keyring", changed);
  App.socket?.on("connect", reconnect);
  const cleanup = () => {
    destroyed = true;
    readController?.abort();
    pager?.destroy();
    App.socket?.off("admin:keyring", changed);
    App.socket?.off("connect", reconnect);
  };
  try {
    await load();
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
};
