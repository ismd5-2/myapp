"use strict";
/** D3 operations, opened only by an explicitly granted administrator. */
window.renderDockerOperations = (host, changed, currentTarget = () => true) => {
  const t = key => App.t(`docker_operate.${key}`);
  const el = (tag, value = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    if (cls) node.className = cls;
    return node;
  };
  const card = el("section", "", "card border mt-6");
  const body = el("div", "", "card-body p-4 p-lg-6");
  const title = el("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
  title.append(el("h3", t("history"), "fw-bold fs-4"));
  const refresh = el("button", t("refresh"), "btn btn-sm btn-light");
  refresh.type = "button";
  title.append(refresh);
  const status = el("p", t("auto_hint") + " " + t("history_hint"), "text-muted fs-7");
  const wrapper = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle");
  table.dataset.ui3DockerHistory = "operations";
  const head = el("thead");
  const tr = el("tr");
  for (const key of ["action", "target", "host", "status", "time", "actions"]) {
    tr.append(el("th", t(key), "text-muted fw-semibold min-w-100px"));
  }
  head.append(tr);
  const rows = el("tbody");
  table.append(head, rows);
  wrapper.append(table);
  body.append(title, status, wrapper);
  card.append(body);
  host.replaceChildren(card);

  let disposed = false;
  let pending = false;
  let pager = null;
  const socket = window.App?.socket;
  const onUpdate = () => {
    void loadHistory();
  };
  const active = () => !disposed && host.isConnected;
  function serviceCheck(item) {
    if (item.status !== "succeeded" || item.action === "stop") return null;
    return item.result?.verification || "unverified";
  }
  function notify(item) {
    const check = serviceCheck(item);
    App.toast(
      check ? t("check_" + check) : t(item.status),
      check ? !["ready", "checking"].includes(check) : item.status !== "succeeded"
    );
  }
  function appendItems(items, { target: destination }) {
    if (!active()) return;
    for (const item of items) {
      const row = el("tr");
      const target = item.preview || {};
      for (const value of [
        t(item.action),
        target.name || "—",
        target.host || "—",
        item.status === "succeeded" ? t("command_ok") : t(item.status),
        item.startedAt ? App.formatDateTime(item.startedAt) : App.formatDateTime(item.createdAt)
      ])
        row.append(el("td", value, "fs-7 text-break"));
      const verification = serviceCheck(item);
      if (verification) {
        const color =
          verification === "ready"
            ? "success"
            : ["checking", "unverified"].includes(verification)
              ? "warning"
              : "danger";
        const badge = el("span", t("check_" + verification), "badge badge-light-" + color + " d-block text-wrap mt-2");
        badge.dataset.dockerVerification = verification;
        row.cells[3].append(badge);
        if (item.result?.checkedAt)
          row.cells[3].append(el("small", App.formatDateTime(item.result.checkedAt), "text-muted d-block mt-1"));
      }
      const actions = el("td");
      if (verification === "checking" || ["unknown", "running"].includes(item.status)) {
        const check = el("button", t("reconcile"), "btn btn-sm btn-light-primary");
        check.type = "button";
        check.addEventListener("click", async () => {
          check.disabled = true;
          try {
            const data = (await App.request("/api/admin/core/docker/operations/" + item._id)).data;
            if (active()) notify(data);
            await loadHistory();
          } catch {
            if (active()) App.toast(t("unknown"), true);
          } finally {
            check.disabled = false;
          }
        });
        actions.append(check);
      }
      row.append(actions);
      destination.append(row);
    }
  }
  function loadHistory() {
    return active() ? pager?.refresh() : Promise.resolve();
  }
  async function run(item, action) {
    if (!active() || pending) return;
    pending = true;
    let preview = null;
    try {
      preview = (
        await App.request("/api/admin/core/docker/operations/preview", {
          method: "POST",
          body: { containerId: item.containerId, action }
        })
      ).data;
      if (!active() || !currentTarget(item, preview.preview)) return;
      status.textContent = t("auto_hint") + " " + t("history_hint");
      status.classList.remove("text-danger");
      const impact = t(preview.preview.impact);
      const message =
        t("confirm") +
        "\n" +
        [
          t("host") + ": " + preview.preview.host,
          t("target") + ": " + preview.preview.name,
          t("action") + ": " + t(action),
          t("status") + ": " + preview.preview.state,
          t("impact") + ": " + impact
        ].join("\n");
      if (!(await App.confirm(message)) || !active()) return;
      if (!currentTarget(item) || !(await App.ensureRecentAuth()) || !active() || !currentTarget(item)) return;
      const result = (
        await App.request("/api/admin/core/docker/operations/" + preview._id + "/execute", {
          method: "POST",
          body: { confirmed: true }
        })
      ).data;
      if (active()) {
        notify(result);
        await loadHistory();
        if (typeof changed === "function") await changed();
      }
    } catch (error) {
      if (active()) {
        const knownRejection = !preview && [403, 409].includes(error?.status);
        const message = knownRejection ? error.message : t(preview ? "unknown" : "unavailable");
        if (knownRejection) {
          status.textContent = message;
          status.classList.add("text-danger", "text-break");
        }
        App.toast(message, true);
        await loadHistory(); // Persistent owner history is the recovery path, never retry blindly.
      }
    } finally {
      pending = false;
    }
  }
  async function approval(item, mode) {
    if (!active() || pending || !["grant", "revoke"].includes(mode)) return;
    pending = true;
    try {
      const label = t(mode === "grant" ? "approve_confirm" : "revoke_confirm");
      const target = [item.project, item.service, item.name].filter(Boolean).join(" / ");
      if (!(await App.confirm(label + "\n" + target)) || !active()) return;
      if (!currentTarget(item) || !(await App.ensureRecentAuth()) || !active() || !currentTarget(item)) return;
      const result = (
        await App.request("/api/admin/core/docker/operations/approval", {
          method: "POST",
          body: { containerId: item.containerId, mode, confirmed: true }
        })
      ).data;
      if (!active()) return;
      App.toast(t(result.status));
      await loadHistory();
      if (typeof changed === "function") await changed();
    } catch (error) {
      if (active()) App.toast([403, 409].includes(error?.status) ? error.message : t("unavailable"), true);
    } finally {
      pending = false;
    }
  }
  pager = App.ui.dataTable({
    tableId: "admin.docker-operations",
    target: rows,
    mode: "cursor",
    search: true,
    isActive: active,
    fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
      const query = new URLSearchParams({
        limit,
        q: filters.q || "",
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      return App.request("/api/admin/core/docker/operations?" + query, { signal }).then(response => response.data);
    },
    append: appendItems,
    onError: () => {
      if (active()) status.textContent = t("history_unavailable");
    }
  });
  refresh.addEventListener("click", loadHistory);
  socket?.on("connect", onUpdate);
  socket?.on("system:docker-operation", onUpdate);
  return {
    run,
    approval,
    cleanup() {
      disposed = true;
      pager?.destroy();
      refresh.removeEventListener("click", loadHistory);
      socket?.off("connect", onUpdate);
      socket?.off("system:docker-operation", onUpdate);
      host.replaceChildren();
    }
  };
};
