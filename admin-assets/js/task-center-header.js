"use strict";
(() => {
  const LIMIT = 10;

  window.mountTaskCenterHeader = ({ root, hasGrant, loadScript } = {}) => {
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
    const icon = node("i", "", "ki-outline ki-pulse fs-3");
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

    const {
      root: panelHeader,
      refresh: refreshButton,
      bindMetrics,
      setConnection,
      update
    } = window.TaskCenterLive.overview(node, t, true);
    refreshButton.dataset.taskCenterHeaderRefresh = "1";
    const heading = node("h3", t("running_tasks"), "tc-section-title");
    heading.prepend(window.TaskCenterLive.taskIcon(node, "pulse"));
    const statusMessage = node("div", t("loading"), "px-4 pt-4 text-muted fs-8");
    statusMessage.setAttribute("role", "status");
    statusMessage.setAttribute("aria-live", "polite");
    const list = node("div", "", "list-group list-group-flush task-center-header-list px-3");
    const listView = node("div");
    const footer = node("div", "", "p-3 border-top");
    const viewAll = node("a", t("header_view_all"), "btn btn-sm btn-light-primary w-100");
    viewAll.href = "/admin?tab=tasks";
    footer.append(viewAll);
    viewAll.append(window.TaskCenterLive.taskIcon(node, "arrow-right"));
    listView.append(heading, list, footer);
    panel.append(panelHeader, statusMessage, listView);
    const modalHost = node("div");
    host.append(toggle, panel, modalHost);
    navbar.prepend(host);

    let disposed = false;
    let liveRelease = null;
    let refreshController = null;
    let summaryFailed = false;
    let listFailed = false;
    let refreshTimer = null;
    let isOpen = false;
    let selectedMetric = "running";
    let detailModal = null;
    let detailLoading = false;
    let detailPoll = null;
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
      taskRows.reset();
      if (restoreFocus && active()) toggle.focus({ preventScroll: true });
    };
    function showStatus() {
      statusMessage.textContent = summaryFailed || listFailed ? t("load_error") : "";
    }
    const renderSummary = summary => {
      if (!active()) return;
      summaryFailed = false;
      showStatus();
      update(summary);
      const running = summary.running ?? (Number(summary?.counts?.running) || 0) + (Number(summary?.liveRunning) || 0);
      badge.textContent = running > 99 ? "99+" : String(running);
      badge.hidden = running === 0;
      toggle.setAttribute("aria-label", t("title") + ", " + t("header_running_count", { count: running }));
    };
    const taskRows = window.TaskCenterLive.rowList(
      list,
      item => {
        const row = node("div", "", "list-group-item px-2 py-4 task-center-header-row");
        row.dataset.taskCenterHeaderRow = item.id;
        const line = node("div", "", "d-flex align-items-start justify-content-between gap-2");
        const title = node(
          "button",
          window.TaskCenterLive.taskTitle(item, t),
          "btn btn-link text-start p-0 fw-semibold text-gray-900 text-break min-w-0"
        );
        title.type = "button";
        title.addEventListener("click", () => void handleAction(item, "details", title));
        const menu = window.TaskCenterLive.actionMenu(item, t, (verb, button) => handleAction(item, verb, button));
        line.append(window.TaskCenterLive.categoryIcon(node, item), title, menu);
        row.append(line);
        window.TaskCenterLive.renderProgress(row, item, t, node, "primary", true);
        return row;
      },
      () =>
        window.TaskCenterLive.emptyState(
          node,
          t(selectedMetric === "running" ? "no_running_tasks" : "no_tasks"),
          selectedMetric === "running"
        )
    );
    bindMetrics(heading, key => {
      selectedMetric = key;
      taskRows.reset();
      list.scrollTop = 0;
      void refresh();
    });
    const renderRows = items => {
      const focusedId = document.activeElement?.closest("[data-task-center-header-row]")?.dataset.taskCenterHeaderRow;
      const rows = items
        .filter(item => item?.id && (selectedMetric !== "running" || (item.status === "running" && !item.isTerminal)))
        .slice(0, LIMIT);
      taskRows.reconcile(rows);
      if (focusedId && !taskRows.get(focusedId)) refreshButton.focus({ preventScroll: true });
    };
    async function handleAction(item, verb, opener) {
      if (detailLoading) return;
      detailLoading = true;
      statusMessage.textContent = t("loading");
      try {
        await loadScript("/api/admin/assets/js/task-center-v2.js");
        if (!active() || !isOpen) return;
        statusMessage.textContent = "";
        detailModal ||= window.renderUnifiedTaskCenterV2(modalHost, document.documentElement.lang === "vi", {
          detailOnly: true,
          onRefresh: refresh,
          restoreFocus(button, taskId) {
            clearInterval(detailPoll);
            (button?.isConnected
              ? button
              : taskRows.get(taskId)?.querySelector("button") || (isOpen ? refreshButton : toggle)
            ).focus({
              preventScroll: true
            });
          }
        });
        if (verb !== "details") {
          await detailModal.runAction(item, verb, opener);
          return;
        }
        clearInterval(detailPoll);
        detailPoll = setInterval(() => {
          if (!document.hidden) void detailModal.refresh();
        }, 5000);
        void detailModal.open(item.id, opener);
      } catch {
        if (active()) statusMessage.textContent = t("load_error");
      } finally {
        detailLoading = false;
      }
    }
    async function refresh({ announce = true } = {}) {
      if (!active() || document.hidden) return;
      if (announce) void window.TaskCenterLive.refreshSummary();
      if (!isOpen) return;
      refreshController?.abort();
      const controller = new AbortController();
      refreshController = controller;
      const { signal } = controller;
      if (announce) statusMessage.textContent = t("loading");
      try {
        const content = await App.request(
          selectedMetric === "running"
            ? "/api/admin/system/tasks/list?status=running&limit=" + LIMIT + "&live=true&metric=running"
            : "/api/admin/system/tasks/list?limit=" + LIMIT + "&metric=" + selectedMetric,
          { signal }
        );
        if (!active() || signal.aborted) return;
        const { items = [], liveItems = [] } = content.data || {};
        renderRows([...liveItems, ...items]);
        listFailed = false;
      } catch {
        if (!active() || signal.aborted) return;
        listFailed = true;
      }
      showStatus();
    }
    function scheduleRefresh() {
      if (!active() || document.hidden) return;
      if (refreshTimer || (!isOpen && !detailModal)) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refresh({ announce: false });
        void detailModal?.refresh();
      }, 250);
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        refreshController?.abort();
        return;
      }
      scheduleRefresh();
    };
    const onOutsidePointer = event => {
      if (isOpen && !host.contains(event.target)) close();
    };
    const onKeyDown = event => {
      if (
        isOpen &&
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !panel.querySelector(".dropdown-menu.show") &&
        !modalHost.querySelector("dialog[open]")
      ) {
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
      onSummary: renderSummary,
      onSummaryError() {
        summaryFailed = true;
        showStatus();
      },
      onState: setConnection,
      onSnapshot: scheduleRefresh
    });
    if (!liveRelease) setConnection("offline");

    return () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(refreshTimer);
      refreshController?.abort();
      clearInterval(detailPoll);
      taskRows.reset();
      detailModal?.destroy();
      liveRelease?.();
      liveRelease = null;
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      host.remove();
    };
  };
})();
