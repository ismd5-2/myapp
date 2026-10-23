/** Admin background task center. */
window.renderSystemTasks = (panel, vi) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const socket = window.App?.socket;
  let ended = false;
  let focusShown = false;
  const focusTask = new URLSearchParams(location.search).get("task") || "";
  const active = () => !ended && panel.isConnected;
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const duration = item => {
    const start = new Date(item.startedAt || item.createdAt || 0).getTime();
    const end = new Date(item.finishedAt || Date.now()).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "—";
    const seconds = Math.max(0, Math.round((end - start) / 1000));
    if (seconds < 60) return seconds + "s";
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return minutes + "m " + rest + "s";
  };
  const statusInfo = status =>
    ({
      running: [App.t("frontend.admin_updates.running"), "primary"],
      success: [App.t("frontend.admin_updates.success"), "success"],
      failed: [App.t("frontend.admin_updates.failed"), "danger"]
    })[status] || [App.t("frontend.admin_updates.unknown"), "secondary"];
  const kindLabel = kind =>
    ({
      backup: App.t("frontend.system_tasks.backup"),
      restore: App.t("admin.restore"),
      addon_install: App.t("frontend.system_tasks.addon_install"),
      admin_export: App.t("frontend.system_tasks.admin_export")
    })[kind] || kind;

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const heading = node("div");
  heading.append(node("h2", App.t("frontend.system_tasks.background_task_center"), "fs-2 fw-bold mb-0"));
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  header.append(heading, connection);

  const summary = node("div", "", "row g-4 mb-5");
  const summaryCards = {};
  for (const [key, label] of [
    ["running", App.t("frontend.admin_updates.running")],
    ["cron", App.t("frontend.system_tasks.cron_running")],
    ["queue", App.t("frontend.system_tasks.analytics_queue")],
    ["failed", App.t("frontend.system_tasks.failed_in_24h")]
  ]) {
    const col = node("div", "", "col-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4");
    const value = node("div", "0", "fs-2hx fw-bold text-gray-900");
    body.append(value, node("div", label, "text-muted fw-semibold fs-7 mt-1"));
    card.append(body);
    col.append(card);
    summary.append(col);
    summaryCards[key] = value;
  }

  const card = node("section", "", "card border shadow-sm");
  const cardHead = node("div", "", "card-header border-0 pt-5");
  const title = node("div", "", "card-title flex-column align-items-start");
  title.append(node("h3", App.t("frontend.system_tasks.recent_tasks"), "fw-bold mb-0"));
  cardHead.append(title);
  const body = node("div", "", "card-body pt-0");
  const list = node("div", "", "d-flex flex-column gap-3");
  list.dataset.ui3SystemTasks = "1";
  body.append(list);
  card.append(cardHead, body);
  panel.replaceChildren(header, summary, card);

  const updateSummary = data => {
    if (!active() || !data?.summary) return;
    summaryCards.running.textContent = String(data.summary.running || 0);
    summaryCards.cron.textContent =
      String(data.summary.cronRunning || 0) + " / " + String(data.summary.cronEnabled || 0);
    summaryCards.queue.textContent =
      String(data.summary.analyticsActive || 0) + " + " + String(data.summary.analyticsPending || 0);
    summaryCards.failed.textContent = String(data.summary.failed24h || 0);
  };

  const taskRow = item => {
    const [statusText, statusColor] = statusInfo(item.status);
    const row = node("div", "", "border rounded p-4");
    row.dataset.systemTaskId = item.id;
    if (focusTask && item.id === focusTask) {
      row.classList.add("border-primary", "bg-light-primary");
      if (!focusShown) {
        focusShown = true;
        queueMicrotask(() => row.isConnected && row.scrollIntoView({ block: "center" }));
      }
    }
    const top = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3");
    const info = node("div", "", "flex-grow-1");
    const nameRow = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-1");
    nameRow.append(
      node("span", item.title || kindLabel(item.kind), "fw-bold text-gray-900"),
      node("span", kindLabel(item.kind), "badge badge-light-secondary")
    );
    const meta = node("div", "", "text-muted fs-7");
    meta.append(
      document.createTextNode(App.t("frontend.admin_updates.started") + date(item.startedAt)),
      document.createTextNode(" · " + App.t("frontend.system_tasks.duration") + duration(item))
    );
    if (item.actor?.name || item.actor?.email)
      meta.append(document.createTextNode(" · " + (item.actor.name || item.actor.email)));
    info.append(nameRow, meta);
    const badge = node("span", statusText, "badge badge-light-" + statusColor);
    top.append(info, badge);
    row.append(top);

    const progress = node("div", "", "progress h-8px mt-3");
    const bar = node("div", "", "progress-bar bg-" + statusColor);
    const percent = Math.min(100, Math.max(0, Number(item.progress) || 0));
    bar.style.width = percent + "%";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuenow", String(percent));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    progress.append(bar);
    row.append(progress);

    const bottom = node("div", "", "d-flex justify-content-between gap-3 mt-2 fs-7");
    bottom.append(
      node("span", item.message || App.t("frontend.system_tasks.processing"), "text-muted text-break"),
      node("span", percent + "%", "fw-semibold text-gray-700")
    );
    row.append(bottom);
    return row;
  };

  const pager = App.ui.remoteTable({
    target: list,
    mode: "cursor",
    limit: 10,
    isActive: active,
    fetchPage: ({ cursor, limit, signal }) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (cursor) params.set("cursor", cursor);
      return App.request("/api/admin/system/tasks/history?" + params, { signal }).then(res => res.data);
    },
    append: items => {
      for (const item of items) list.append(taskRow(item));
    },
    onEmpty: () =>
      list.append(
        node(
          "div",
          App.t("frontend.system_tasks.no_background_tasks_have_been_recorded_yet"),
          "text-muted py-8 text-center"
        )
      ),
    onError: error => App.toast(error.message, true)
  });

  const render = data => {
    if (!active() || !data?.summary || !Array.isArray(data.items)) return;
    updateSummary(data);
    const firstId = list.firstElementChild?.dataset?.systemTaskId;
    if (data.items[0] && firstId !== undefined && data.items[0].id !== firstId) {
      void pager.reload().catch(() => {});
      return;
    }
    const visible = new Map(data.items.map(item => [item.id, item]));
    for (const row of list.querySelectorAll("[data-system-task-id]")) {
      const next = visible.get(row.dataset.systemTaskId);
      if (next) row.replaceWith(taskRow(next));
    }
  };

  const subscribe = () => {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.className = "bullet bullet-dot bg-warning h-10px w-10px";
    connection.setAttribute("aria-label", App.t("frontend.audit_log.connecting"));
    socket.emit("system:tasks-watch", true, result => {
      if (!active()) return;
      if (result?.error) {
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        connection.setAttribute("aria-label", App.t("activity.offline"));
        return;
      }
      render(result);
      connection.className = "bullet bullet-dot bg-success h-10px w-10px";
      connection.setAttribute("aria-label", App.t("activity.realtime"));
    });
  };
  const disconnected = () => {
    if (!active()) return;
    connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
    connection.setAttribute("aria-label", App.t("activity.offline"));
  };
  const visible = () => {
    if (document.hidden) socket?.emit("system:tasks-watch", false);
    else subscribe();
  };
  const refresh = async () => {
    try {
      updateSummary((await App.request("/api/admin/system/tasks?limit=1")).data);
    } catch {}
  };

  socket?.on("connect", subscribe);
  socket?.on("disconnect", disconnected);
  socket?.on("system:tasks", render);
  document.addEventListener("visibilitychange", visible);
  if (socket?.connected) subscribe();
  else {
    disconnected();
    void refresh();
  }

  return () => {
    ended = true;
    pager.destroy();
    socket?.emit("system:tasks-watch", false);
    socket?.off("connect", subscribe);
    socket?.off("disconnect", disconnected);
    socket?.off("system:tasks", render);
    document.removeEventListener("visibilitychange", visible);
  };
};
