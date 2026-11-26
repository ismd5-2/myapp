"use strict";
(() => {
  const ACTIVE_STATUSES = [
    "scheduled",
    "queued",
    "running",
    "waiting",
    "blocked",
    "retrying",
    "rolling_back",
    "timed_out",
    "interrupted",
    "unknown"
  ];
  const STATUS_COLORS = {
    scheduled: "info",
    queued: "warning",
    running: "primary",
    waiting: "warning",
    blocked: "danger",
    retrying: "warning",
    rolling_back: "info",
    timed_out: "danger",
    interrupted: "danger",
    unknown: "secondary"
  };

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

    const t = key => App.t(`frontend.task_center_v2.${key}`);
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
    const heading = node("h2", t("title"), "fs-6 fw-bold mb-0");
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

    const metrics = node("div", "", "d-flex flex-wrap gap-4 px-4 py-3 border-bottom");
    const metricValues = {};
    for (const key of ["active", "stale", "failed24h"]) {
      const metric = node("div", "", "d-flex flex-column");
      const value = node("strong", "—", "fw-bold text-gray-900");
      value.dataset.taskCenterHeaderMetric = key;
      const label = node("span", t(key), "text-muted fs-8");
      metric.append(value, label);
      metrics.append(metric);
      metricValues[key] = value;
    }

    const statusMessage = node("div", t("loading"), "px-4 pt-4 text-muted fs-8");
    statusMessage.setAttribute("role", "status");
    statusMessage.setAttribute("aria-live", "polite");
    const list = node("div", "", "list-group list-group-flush task-center-header-list px-3");
    const footer = node("div", "", "p-3 border-top");
    const viewAll = node("a", t("header_view_all"), "btn btn-sm btn-light-primary w-100");
    viewAll.href = "/admin?tab=tasks";
    footer.append(viewAll);
    panel.append(panelHeader, metrics, statusMessage, list, footer);
    host.append(toggle, panel);
    navbar.prepend(host);

    let disposed = false;
    let viewOwnsWatch = new URLSearchParams(location.search).get("tab") === "tasks";
    let connectionState = "offline";
    let liveRelease = null;
    let requestGeneration = 0;
    let refreshController = null;
    let refreshTimer = null;
    let pollTimer = null;
    let isOpen = false;
    const adminPanel = root.querySelector("[data-admin-panel]");
    const active = () => !disposed && root.isConnected && host.isConnected;
    const close = (restoreFocus = false) => {
      if (!isOpen) return;
      isOpen = false;
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      if (restoreFocus && active()) toggle.focus({ preventScroll: true });
    };
    const setConnection = state => {
      connectionState = state;
      const color = state === "online" ? "success" : state === "offline" ? "danger" : "warning";
      connectionDot.className = "bullet bullet-dot bg-" + color + " h-8px w-8px";
      connectionText.textContent = t("connection_" + state);
    };
    const number = value => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
    };
    const renderSummary = summary => {
      const values = {
        active: number(summary?.active),
        stale: number(summary?.stale),
        failed24h: number(summary?.failed24h)
      };
      for (const [key, value] of Object.entries(values)) metricValues[key].textContent = String(value);
      badge.textContent = values.active > 99 ? "99+" : String(values.active);
      badge.hidden = values.active === 0;
      toggle.setAttribute("aria-label", t("title") + ", " + values.active + " " + t("active").toLowerCase());
    };
    const renderRows = items => {
      list.replaceChildren();
      if (!items.length) {
        list.append(node("div", t("header_no_active"), "py-5 text-center text-muted fs-7"));
        return;
      }
      for (const item of items.slice(0, 5)) {
        const row = node("a", "", "list-group-item list-group-item-action border-0 px-1 py-3 task-center-header-row");
        row.dataset.taskCenterHeaderRow = item.id;
        row.href = "/admin?tab=tasks&task=" + encodeURIComponent(item.id);
        const top = node("div", "", "d-flex align-items-start justify-content-between gap-2");
        const title = node("span", item.title || item.kind || t("unknown"), "fw-semibold text-gray-900 text-break");
        const status = ACTIVE_STATUSES.includes(item.status) ? item.status : "unknown";
        const color = STATUS_COLORS[status] || "secondary";
        const statusBadge = node("span", t("status_" + status), "badge badge-light-" + color + " flex-shrink-0");
        top.append(title, statusBadge);
        row.append(top);
        if (item.stage) row.append(node("div", item.stage, "text-muted fs-8 mt-1 text-break"));
        if (item.progressMode === "indeterminate") {
          row.append(node("div", t("indeterminate_progress"), "text-muted fs-8 mt-1"));
        } else if (item.progressMode === "determinate" && Number(item.progress) > 0) {
          const progressValue = Math.min(100, Math.max(0, number(item.progress)));
          const progress = node("div", "", "progress h-5px mt-2");
          const bar = node("div", "", "progress-bar bg-" + color);
          bar.style.width = progressValue + "%";
          bar.setAttribute("role", "progressbar");
          bar.setAttribute("aria-valuenow", String(progressValue));
          bar.setAttribute("aria-valuemin", "0");
          bar.setAttribute("aria-valuemax", "100");
          progress.append(bar);
          row.append(progress);
        }
        row.addEventListener("click", event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          close();
          Promise.resolve(App.navigate(row.href)).catch(() => {});
        });
        list.append(row);
      }
    };
    const schedulePoll = delay => {
      clearTimeout(pollTimer);
      pollTimer = null;
      if (!active() || document.hidden) return;
      pollTimer = setTimeout(() => void refresh(), delay);
    };
    async function refresh({ includeList = isOpen || !viewOwnsWatch } = {}) {
      if (!active() || document.hidden) return;
      const generation = ++requestGeneration;
      refreshController?.abort();
      refreshController = new AbortController();
      statusMessage.textContent = t("loading");
      const params = new URLSearchParams({ status: ACTIVE_STATUSES.join(","), limit: "5" });
      try {
        const [summaryResponse, listResponse] = await Promise.all([
          App.request("/api/admin/system/tasks/summary", { signal: refreshController.signal }),
          includeList
            ? App.request("/api/admin/system/tasks/list?" + params.toString(), { signal: refreshController.signal })
            : Promise.resolve(null)
        ]);
        if (!active() || generation !== requestGeneration) return;
        const summary = summaryResponse?.data || {};
        renderSummary(summary);
        if (listResponse) renderRows(Array.isArray(listResponse.data?.items) ? listResponse.data.items : []);
        statusMessage.textContent = "";
      } catch (error) {
        if (!active() || generation !== requestGeneration || error?.name === "AbortError" || App.ui?.isAbort(error))
          return;
        statusMessage.textContent = t("load_error");
      } finally {
        if (active() && generation === requestGeneration) schedulePoll(connectionState === "online" ? 60000 : 15000);
      }
    }
    function scheduleRefresh() {
      if (!active() || document.hidden) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refresh(), 250);
    }
    const onLiveChanged = () => scheduleRefresh();
    const onLiveState = state => {
      if (!active()) return;
      setConnection(state);
      schedulePoll(state === "online" ? 60000 : 15000);
      if (state === "online") scheduleRefresh();
    };
    const onLiveSnapshot = () => {
      if (!active()) return;
      setConnection("online");
      scheduleRefresh();
    };
    const onAdminViewLoaded = event => {
      if (adminPanel && event.detail?.container !== adminPanel) return;
      const nextViewOwnsWatch = event.detail?.tab === "tasks";
      if (nextViewOwnsWatch === viewOwnsWatch) return;
      viewOwnsWatch = nextViewOwnsWatch;
      scheduleRefresh();
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimeout(pollTimer);
        clearTimeout(refreshTimer);
        pollTimer = refreshTimer = null;
        setConnection("offline");
        return;
      }
      void refresh();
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
      isOpen = !isOpen;
      panel.hidden = !isOpen;
      toggle.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) void refresh();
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
    window.addEventListener("app:admin-view-loaded", onAdminViewLoaded);
    liveRelease = window.TaskCenterLive?.acquire({
      onChanged: onLiveChanged,
      onState: onLiveState,
      onSnapshot: onLiveSnapshot
    });
    if (!liveRelease) {
      setConnection("offline");
      schedulePoll(15000);
    }
    void refresh();

    return () => {
      if (disposed) return;
      disposed = true;
      requestGeneration++;
      clearTimeout(refreshTimer);
      clearTimeout(pollTimer);
      refreshController?.abort();
      liveRelease?.();
      liveRelease = null;
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("app:admin-view-loaded", onAdminViewLoaded);
      host.remove();
    };
  };
})();
