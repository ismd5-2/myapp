/** Admin background task center. */
window.renderLegacySystemTasks = (panel, vi, { canDiscard = false } = {}) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const socket = window.App?.socket;
  let ended = false;
  let focusShown = false;
  let summaryController = null;
  let summaryGeneration = 0;
  let liveVersion = 0;
  let watchGeneration = 0;
  let historyLoaded = false;
  let latestHead = null;
  let latestItems = new Map();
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
  const refreshButton = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refreshButton.type = "button";
  refreshButton.dataset.tasksRefresh = "1";
  header.append(heading, refreshButton, connection);
  const loadStatus = node("div", "", "text-muted mb-4");
  loadStatus.dataset.tasksStatus = "1";
  loadStatus.setAttribute("role", "status");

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
    value.dataset.tasksMetric = key;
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
  panel.replaceChildren(header, loadStatus, summary, card);

  const updateSummary = data => {
    if (!active() || !data?.summary) return;
    loadStatus.replaceChildren();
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
    const info = node("div", "", "flex-grow-1 mw-100");
    info.style.minWidth = "0";
    const nameRow = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-1");
    nameRow.append(
      node("span", item.title || kindLabel(item.kind), "fw-bold text-gray-900 text-break"),
      node("span", kindLabel(item.kind), "badge badge-light-secondary")
    );
    const meta = node("div", "", "text-muted fs-7 text-break");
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

    const bottom = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-2 fs-7");
    bottom.append(
      node("span", item.message || App.t("frontend.system_tasks.processing"), "text-muted text-break"),
      node("span", percent + "%", "fw-semibold text-gray-700")
    );
    if (canDiscard && item.status === "failed" && item.finishedAt) {
      const discard = node("button", App.t("frontend.trash.move_failed_task"), "btn btn-sm btn-light-danger");
      discard.type = "button";
      discard.addEventListener("click", async () => {
        if (!(await App.confirm(App.t("frontend.trash.confirm_move_failed_task"))) || !active()) return;
        discard.disabled = true;
        try {
          await App.request("/api/admin/system/tasks/" + encodeURIComponent(item.id), { method: "DELETE" });
          if (active()) {
            App.toast(App.t("frontend.trash.moved_to_trash"));
            await reloadHistory();
            await refresh();
          }
        } catch (error) {
          if (active()) App.toast(error.message, true);
        } finally {
          discard.disabled = false;
        }
      });
      bottom.append(discard);
    }
    row.append(bottom);
    return row;
  };

  const pager = App.ui.remoteTable({
    target: list,
    mode: "cursor",
    limit: 10,
    isActive: active,
    fetchPage: async ({ cursor, limit, signal }) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (cursor) params.set("cursor", cursor);
      const version = liveVersion;
      const read = async () => (await App.request("/api/admin/system/tasks/history?" + params, { signal })).data;
      let data = await read();
      if (!cursor && version !== liveVersion && latestHead && data.items[0]?.id !== latestHead) data = await read();
      return data;
    },
    append: items => {
      historyLoaded = true;
      for (const item of items) list.append(taskRow(latestItems.get(item.id) || item));
    },
    onEmpty: () => {
      historyLoaded = true;
      list.append(
        node(
          "div",
          App.t("frontend.system_tasks.no_background_tasks_have_been_recorded_yet"),
          "text-muted py-8 text-center"
        )
      );
    },
    onError: error => {
      if (active()) App.toast(error.message, true);
    }
  });

  const reloadHistory = () => {
    historyLoaded = false;
    return pager.reload();
  };
  const render = data => {
    if (!active() || !data?.summary || !Array.isArray(data.items)) return;
    updateSummary(data);
    latestItems = new Map(data.items.map(item => [item.id, item]));
    latestHead = data.items[0]?.id || null;
    const firstId = list.firstElementChild?.dataset?.systemTaskId;
    if (historyLoaded && latestHead !== (firstId || null)) {
      void reloadHistory().catch(() => {});
      return;
    }
    const visible = new Map(data.items.map(item => [item.id, item]));
    for (const row of list.querySelectorAll("[data-system-task-id]")) {
      const next = visible.get(row.dataset.systemTaskId);
      if (next) row.replaceWith(taskRow(next));
    }
  };

  const onTasks = data => {
    if (!active() || !data?.summary || !Array.isArray(data.items)) return;
    liveVersion += 1;
    render(data);
  };
  const subscribe = () => {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.className = "bullet bullet-dot bg-warning h-10px w-10px";
    connection.setAttribute("aria-label", App.t("frontend.audit_log.connecting"));
    const generation = ++watchGeneration,
      version = liveVersion;
    socket.emit("system:tasks-watch", true, result => {
      if (!active() || generation !== watchGeneration || document.hidden) return;
      if (result?.error) {
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        connection.setAttribute("aria-label", App.t("activity.offline"));
        return;
      }
      if (version === liveVersion) onTasks(result);
      connection.className = "bullet bullet-dot bg-success h-10px w-10px";
      connection.setAttribute("aria-label", App.t("activity.realtime"));
    });
  };
  const disconnected = () => {
    watchGeneration += 1;
    if (!active()) return;
    connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
    connection.setAttribute("aria-label", App.t("activity.offline"));
  };
  const visible = () => {
    if (document.hidden) {
      watchGeneration += 1;
      socket?.emit("system:tasks-watch", false);
    } else subscribe();
  };
  const refresh = async () => {
    if (!active()) return;
    summaryController?.abort();
    const controller = new AbortController();
    summaryController = controller;
    const generation = ++summaryGeneration,
      version = liveVersion;
    try {
      const data = (await App.request("/api/admin/system/tasks?limit=1", { signal: controller.signal })).data;
      if (active() && generation === summaryGeneration && version === liveVersion) updateSummary(data);
    } catch (error) {
      if (!active() || controller.signal.aborted || generation !== summaryGeneration || version !== liveVersion) return;
      const retry = node("button", App.t("frontend.system_tasks.retry_summary"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.dataset.tasksRetry = "1";
      retry.addEventListener("click", () => void refresh());
      loadStatus.replaceChildren(node("span", error.message, "text-break"), retry);
    }
  };
  refreshButton.addEventListener("click", () => {
    void refresh();
    void reloadHistory();
    subscribe();
  });

  socket?.on("connect", subscribe);
  socket?.on("disconnect", disconnected);
  socket?.on("system:tasks", onTasks);
  document.addEventListener("visibilitychange", visible);
  if (socket?.connected) subscribe();
  else {
    disconnected();
  }
  void refresh();

  return () => {
    ended = true;
    summaryGeneration += 1;
    watchGeneration += 1;
    summaryController?.abort();
    pager.destroy();
    socket?.emit("system:tasks-watch", false);
    socket?.off("connect", subscribe);
    socket?.off("disconnect", disconnected);
    socket?.off("system:tasks", onTasks);
    document.removeEventListener("visibilitychange", visible);
  };
};

window.renderSystemTasks = (panel, vi, options) => {
  const App = window.App;
  const { node, loadScript, canReadQueue, canReadGithub, canReadV2 } = options;
  const t = key => App.t(`frontend.task_center_v2.${key}`);
  const params = new URLSearchParams(location.search);
  const taskId = params.get("task");
  const nav = node("nav", "", "nav nav-tabs nav-line-tabs mb-5 flex-wrap");
  nav.setAttribute("aria-label", t("title"));
  const host = node("div", "", "task-center-v2");
  panel.replaceChildren(nav, host);
  const controller = new AbortController();
  const active = () => !controller.signal.aborted && host.isConnected;
  let disposeView;
  let requested = params.get("taskTab");
  const queueTabs = ["queue", "events", "workers"];
  if (!canReadV2 && !queueTabs.includes(requested)) requested = "queue";
  const href = section => "/admin?tab=tasks" + (section ? "&taskTab=" + section : "");
  const tabLink = (label, section, selected, cls = "nav-link") => {
    const link = node("a", label, cls + (selected ? " active" : ""));
    link.href = href(section);
    if (selected) link.setAttribute("aria-current", "page");
    return link;
  };
  async function mount() {
    let focusedTask;
    let focusError;
    if (taskId && canReadV2 && !queueTabs.includes(requested)) {
      try {
        const response = await App.request("/api/admin/system/tasks/" + encodeURIComponent(taskId) + "?preview=true", {
          signal: controller.signal
        });
        focusedTask = response.data.task;
        requested =
          focusedTask.sourceNamespace === "github-actions" ||
          (!focusedTask.sourceNamespace && focusedTask.kind === "github.workflow.run")
            ? "github"
            : null;
      } catch (error) {
        if (!controller.signal.aborted) focusError = error.message || t("detail_error");
      }
    }
    if (!active()) return;
    const section =
      (requested === "github" && canReadGithub) || (queueTabs.includes(requested) && canReadQueue) ? requested : "";
    if (focusedTask && section === "github" && params.get("taskTab") !== "github") {
      const url = new URL(location.href);
      url.searchParams.set("taskTab", "github");
      history.replaceState(history.state, "", url);
    }
    if (canReadV2 || canReadQueue)
      nav.append(tabLink(t("tab_tasks"), canReadV2 ? "" : "queue", !section || section === "queue"));
    if (canReadGithub) nav.append(tabLink(t("tab_github"), "github", section === "github"));
    if (canReadQueue) {
      nav.append(tabLink(t("tab_system_events"), "events", section === "events"));
      nav.append(tabLink(App.t("worker_overview.title"), "workers", section === "workers"));
    }
    if (canReadQueue && canReadV2 && (!section || section === "queue")) {
      const views = node("div", "", "nav nav-pills gap-2 my-4");
      views.append(tabLink(t("tasks_heading"), "", !section), tabLink(t("tab_queue"), "queue", section === "queue"));
      host.before(views);
    }
    if (focusError) {
      const alert = node("p", focusError, "text-danger mb-3");
      alert.setAttribute("role", "status");
      host.before(alert);
    }

    if (section === "workers") {
      await loadScript("/api/admin/assets/js/admin-workers.js");
      if (active()) disposeView = window.renderAdminWorkers(host, node);
      return;
    }
    if (section === "queue" || section === "events") {
      await loadScript("/api/admin/assets/js/task-center-operations.js");
      if (active()) {
        host.replaceChildren();
        disposeView = window.renderTaskCenterOperations(host, section, vi, {
          canWrite: options.canWriteJobs,
          params,
          node
        });
      }
      return;
    }
    if (!canReadV2) return;
    try {
      await Promise.all([
        loadScript("/api/admin/assets/js/task-center-live.js"),
        loadScript("/api/admin/assets/js/task-center-v2.js")
      ]);
    } catch (error) {
      if (active() && options.canReadLegacy && !section)
        disposeView = window.renderLegacySystemTasks(host, vi, options);
      else throw error;
      return;
    }
    if (active())
      disposeView = window.renderUnifiedTaskCenterV2(host, vi, {
        ...options,
        github: section === "github",
        focusedTask
      });
  }
  const loading = node("p", t("loading"), "text-muted");
  loading.setAttribute("role", "status");
  host.append(loading);
  void mount().catch(error => {
    if (!active()) return;
    const retry = node("button", t("retry_loading"), "btn btn-sm btn-light-primary");
    retry.type = "button";
    retry.addEventListener("click", () => location.reload());
    host.replaceChildren(node("p", error.message || t("unavailable"), "text-danger"), retry);
  });
  return () => {
    controller.abort();
    disposeView?.();
    panel.replaceChildren();
  };
};
