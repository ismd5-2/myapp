"use strict";
(() => {
  const LIMIT = 10;

  window.mountTaskCenterHeader = ({ root, hasGrant } = {}) => {
    const App = window.App;
    if (
      !root?.isConnected ||
      !App?.request ||
      typeof hasGrant !== "function" ||
      (!hasGrant("system.read") && !hasGrant("tasks.read"))
    )
      return () => {};

    const navbar = document.querySelector("#kt_app_header .app-navbar");
    if (!navbar || navbar.querySelector("[data-task-center-header]")) return () => {};

    const t = (key, vars) => App.t(`frontend.task_center_v2.${key}`, vars);
    const node = (tag, text = "", className = "") => {
      const element = document.createElement(tag);
      element.textContent = text == null ? "" : String(text);
      if (className) element.className = className;
      return element;
    };
    const host = node("div", "", "app-navbar-item ms-1 ms-md-3 task-center-header");
    host.dataset.taskCenterHeader = "1";
    const toggle = node("button", "", "btn btn-sm btn-light d-flex align-items-center gap-2 task-center-header-toggle");
    toggle.type = "button";
    toggle.dataset.taskCenterHeaderToggle = "1";
    toggle.setAttribute("aria-label", t("title"));
    toggle.setAttribute("aria-expanded", "false");
    const icon = node("i", "", "ki-duotone ki-time fs-4");
    icon.setAttribute("aria-hidden", "true");
    const buttonLabel = node("span", t("title"), "d-none d-xl-inline");
    const badge = node("span", "", "badge badge-light-primary");
    badge.hidden = true;
    badge.setAttribute("aria-hidden", "true");
    toggle.append(icon, buttonLabel, badge);

    const panel = node("section", "", "card shadow-lg border task-center-header-panel");
    panel.hidden = true;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", t("title"));
    panel.id = "task-center-header-panel-" + Math.random().toString(36).slice(2, 9);
    toggle.setAttribute("aria-controls", panel.id);

    const panelHeader = node("div", "", "d-flex align-items-start justify-content-between gap-3 p-4 border-bottom");
    const heading = node("h2", t("running_tasks"), "fs-6 fw-bold mb-0");
    const connection = node("div", "", "d-flex align-items-center gap-2 text-muted fs-8");
    const connectionDot = node("span", "", "bullet bullet-dot bg-warning h-8px w-8px");
    connectionDot.setAttribute("aria-hidden", "true");
    const connectionText = node("span", t("connection_connecting"));
    connection.setAttribute("role", "status");
    connection.append(connectionDot, connectionText);
    const headingBlock = node("div", "", "d-flex flex-column gap-2");
    headingBlock.append(heading, connection);
    const refreshButton = node("button", t("refresh"), "btn btn-sm btn-light-primary");
    refreshButton.type = "button";
    refreshButton.dataset.taskCenterHeaderRefresh = "1";
    refreshButton.setAttribute("aria-label", t("refresh"));
    panelHeader.append(headingBlock, refreshButton);

    const statusMessage = node("div", t("loading"), "px-4 pt-4 text-muted fs-8");
    statusMessage.setAttribute("role", "status");
    statusMessage.setAttribute("aria-live", "polite");
    const list = node("div", "", "list-group list-group-flush task-center-header-list px-3");
    const listView = node("div");
    const detailView = node("div", "", "p-4");
    detailView.hidden = true;
    detailView.dataset.taskCenterHeaderDetail = "1";
    const backButton = node("button", t("header_back_to_running"), "btn btn-sm btn-light");
    backButton.type = "button";
    backButton.dataset.taskCenterHeaderBack = "1";
    const detail = node("div", "", "mt-3");
    detailView.append(backButton, detail);
    const footer = node("div", "", "p-3 border-top");
    const viewAll = node("a", t("header_view_all"), "btn btn-sm btn-light-primary w-100");
    viewAll.href = "/admin?tab=tasks";
    footer.append(viewAll);
    listView.append(list, footer);
    panel.append(panelHeader, statusMessage, listView, detailView);
    host.append(toggle, panel);
    navbar.prepend(host);

    let disposed = false;
    let liveRelease = null;
    let refreshController = null;
    let refreshTimer = null;
    let isOpen = false;
    let selectedId = "";
    let selectedLiveOnly = false;
    const active = () => !disposed && root.isConnected && host.isConnected;
    const close = (restoreFocus = false) => {
      if (!isOpen) return;
      isOpen = false;
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      clearTimeout(refreshTimer);
      refreshTimer = null;
      refreshController?.abort();
      refreshController = null;
      showList();
      taskRows.reset();
      if (restoreFocus && active()) toggle.focus({ preventScroll: true });
      scheduleRefresh();
    };
    const setConnection = state => {
      const color = state === "online" ? "success" : state === "offline" ? "danger" : "warning";
      connectionDot.className = "bullet bullet-dot bg-" + color + " h-8px w-8px";
      connectionText.textContent = t("connection_" + state);
    };
    const renderSummary = summary => {
      const running = (Number(summary?.counts?.running) || 0) + (Number(summary?.liveRunning) || 0);
      badge.textContent = running > 99 ? "99+" : String(running);
      badge.hidden = running === 0;
      toggle.setAttribute("aria-label", t("title") + ", " + t("header_running_count", { count: running }));
    };
    function renderProgress(container, task) {
      const { phase, value, percent } = window.TaskCenterLive.progressView(task, t);
      if (phase) container.append(node("span", phase, "d-block text-muted fs-8 mt-1 text-break"));
      if (value) container.append(node("span", value, "d-block text-muted fs-8 mt-1"));
      if (percent === null) return;
      const progress = node("span", "", "progress h-5px mt-2");
      const bar = node("span", "", "progress-bar bg-primary");
      bar.style.width = percent + "%";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-valuenow", String(percent));
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-label", t("progress"));
      progress.append(bar);
      container.append(progress);
    }
    const taskRows = window.TaskCenterLive.rowList(
      list,
      item => {
        const row = node(
          "button",
          "",
          "list-group-item list-group-item-action text-start border-0 px-1 py-3 task-center-header-row"
        );
        row.type = "button";
        row.dataset.taskCenterHeaderRow = item.id;
        row.append(
          node("span", window.TaskCenterLive.taskTitle(item, t), "d-block fw-semibold text-gray-900 text-break")
        );
        renderProgress(row, item);
        row.addEventListener("click", () => {
          selectedId = item.id;
          selectedLiveOnly = item.liveOnly === true;
          renderDetail(item);
          listView.hidden = true;
          detailView.hidden = false;
          backButton.focus({ preventScroll: true });
          void refresh();
        });
        return row;
      },
      () => node("div", t("no_running_tasks"), "py-5 text-center text-muted fs-7")
    );
    const renderRows = items => {
      const focusedId = document.activeElement?.dataset.taskCenterHeaderRow;
      const rows = items.filter(item => item?.id && item.status === "running" && !item.isTerminal).slice(0, LIMIT);
      taskRows.reconcile(rows);
      if (focusedId && !taskRows.get(focusedId)) refreshButton.focus({ preventScroll: true });
    };
    function renderDetail(task) {
      const title = node("h3", window.TaskCenterLive.taskTitle(task, t), "fs-5 fw-bold text-break");
      const status = node("div", t("status_" + (task.status || "unknown")), "fw-semibold");
      const fields = node("dl", "", "mt-3 mb-0");
      const formatDate = value => (value ? App.formatDateTime(value) : "");
      for (const [key, value] of [
        ["kind", task.kind],
        ["source", task.source || task.sourceNamespace],
        ["native_id", task.sourceId],
        ["started", formatDate(task.startedAt)],
        ["heartbeat", formatDate(task.heartbeatAt || task.lastSeenAt)],
        ["finished", formatDate(task.finishedAt)],
        ["blocked_reason", task.blockedReason],
        ["error", task.errorMessage || task.errorCode || (task.stage && task.message)]
      ]) {
        if (!value) continue;
        fields.append(node("dt", t(key), "text-muted fs-8"), node("dd", value, "text-break mb-2"));
      }
      detail.replaceChildren(title, status);
      renderProgress(detail, task);
      detail.append(fields);
    }
    function showList({ restoreFocus = false } = {}) {
      const id = selectedId;
      selectedId = "";
      selectedLiveOnly = false;
      detailView.hidden = true;
      listView.hidden = false;
      detail.replaceChildren();
      if (restoreFocus) (taskRows.get(id) || refreshButton).focus({ preventScroll: true });
    }
    async function refresh({ announce = true } = {}) {
      if (!active() || document.hidden) return;
      refreshController?.abort();
      const controller = new AbortController();
      refreshController = controller;
      const { signal } = controller;
      const id = selectedId;
      if (isOpen && announce) statusMessage.textContent = t("loading");
      const [summary, content] = await Promise.allSettled([
        App.request("/api/admin/system/tasks/summary", { signal }),
        isOpen
          ? App.request(
              id
                ? "/api/admin/system/tasks/" + encodeURIComponent(id) + "?preview=true"
                : "/api/admin/system/tasks/list?status=running&limit=" + LIMIT + "&live=true",
              { signal }
            )
          : Promise.resolve(null)
      ]);
      if (!active() || signal.aborted) return;
      if (summary.status === "fulfilled") renderSummary(summary.value.data);
      const finished = selectedLiveOnly && content.status === "rejected" && content.reason?.status === 404;
      if (finished) {
        taskRows.remove(id);
        detail.replaceChildren(node("div", t("live_check_finished"), "text-muted"));
      } else if (content.status === "rejected" && id) detail.replaceChildren();
      else if (content.status === "fulfilled" && content.value) {
        if (id) {
          const task = content.value.data.task;
          renderDetail(task);
          if (task.status !== "running" || task.isTerminal) taskRows.remove(id);
        } else {
          const { items = [], liveItems = [] } = content.value.data || {};
          renderRows([...liveItems, ...items]);
        }
      }
      statusMessage.textContent =
        summary.status === "rejected" || (content.status === "rejected" && !finished) ? t("load_error") : "";
    }
    function scheduleRefresh() {
      if (!active() || document.hidden) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refresh({ announce: false }), 250);
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimeout(refreshTimer);
        refreshController?.abort();
        return;
      }
      scheduleRefresh();
    };
    const onOutsidePointer = event => {
      if (isOpen && !host.contains(event.target)) close();
    };
    const onKeyDown = event => {
      if (isOpen && event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };

    toggle.addEventListener("click", () => {
      if (isOpen) {
        close();
        return;
      }
      isOpen = true;
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      void refresh();
    });
    refreshButton.addEventListener("click", () => void refresh());
    backButton.addEventListener("click", () => {
      showList({ restoreFocus: true });
      void refresh();
    });
    viewAll.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      close();
      Promise.resolve(App.navigate(viewAll.href)).catch(() => {});
    });
    document.addEventListener("pointerdown", onOutsidePointer);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibilityChange);
    liveRelease = window.TaskCenterLive?.acquire({
      onChanged: scheduleRefresh,
      onState: setConnection,
      onSnapshot: scheduleRefresh
    });
    if (!liveRelease) setConnection("offline");
    void refresh();

    return () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(refreshTimer);
      refreshController?.abort();
      liveRelease?.();
      liveRelease = null;
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      host.remove();
    };
  };
})();
