"use strict";

// Read-only cache monitor. Uses existing Metronic 8.2.1 card/progress/badge
// primitives, updates only its own nodes and never redraws the cache table.
window.renderAdminCacheMonitor = (host, vi, active) => {
  const dict = {
    title: App.t("frontend.core_platform.cc4_title"),
    subtitle: App.t("frontend.core_platform.cc4_subtitle"),
    connected: App.t("frontend.core_platform.cc4_connected"),
    l1: App.t("frontend.core_platform.cc4_l1"),
    locks: App.t("frontend.core_platform.cc4_locks"),
    contention: App.t("frontend.core_platform.cc4_contention"),
    refreshes: App.t("frontend.core_platform.cc4_refreshes"),
    errors: App.t("frontend.core_platform.cc4_errors"),
    lost: App.t("frontend.core_platform.cc4_lost"),
    latency: App.t("frontend.core_platform.cc4_latency"),
    history: App.t("frontend.core_platform.cc4_history"),
    alerts: App.t("frontend.core_platform.cc4_alerts"),
    none: App.t("frontend.core_platform.cc4_none"),
    redis_degraded: App.t("frontend.core_platform.cc4_degraded"),
    lock_lost: App.t("frontend.core_platform.cc4_lock_lost"),
    lock_contention: App.t("frontend.core_platform.cc4_lock_contention"),
    refresh_timeout: App.t("frontend.core_platform.cc4_refresh_timeout"),
    refresh_error: App.t("frontend.core_platform.cc4_refresh_error"),
    redis_errors: App.t("frontend.core_platform.cc4_redis_errors"),
    low_l1_hit_rate: App.t("frontend.core_platform.cc4_low_l1_hit_rate"),
    failure: App.t("frontend.core_platform.cc4_failure"),
    live: App.t("frontend.core_platform.cc4_live"),
    waiting: App.t("frontend.core_platform.cc4_waiting"),
    snapshot: App.t("frontend.core_platform.cache_snapshot"),
    realtimeDisconnected: App.t("frontend.core_platform.cache_realtime_disconnected"),
    offline: App.t("frontend.core_platform.cc4_offline"),
    memory: App.t("frontend.core_platform.cc4_memory"),
    online: App.t("frontend.core_platform.cc4_online"),
    time: App.t("frontend.core_platform.cc4_time")
  };

  const el = (tag, cls, content) => {
    const item = document.createElement(tag);
    item.className = cls;
    if (content !== undefined) item.textContent = String(content);
    return item;
  };
  const card = el("section", "card card-flush border border-gray-200 mt-6");
  card.setAttribute("data-cache-monitor", "");
  const header = el("div", "card-header align-items-center");
  const h = el("h3", "card-title fw-bold", dict.title);
  const status = el("span", "badge badge-light-primary", dict.waiting);
  header.append(h, status);
  const body = el("div", "card-body pt-1");
  body.append(el("p", "text-muted fs-7", dict.subtitle));
  const summary = el("div", "row g-3 mb-5");
  const values = {};
  for (const [key, label] of [
    ["connected", dict.connected],
    ["l1", dict.l1],
    ["locks", dict.locks],
    ["contention", dict.contention],
    ["refreshes", dict.refreshes],
    ["errors", dict.errors],
    ["lost", dict.lost],
    ["latency", dict.latency]
  ]) {
    const wrapper = el("div", "col-6 col-lg-3");
    const tile = el("div", "border rounded p-4 h-100");
    tile.append(el("div", "text-muted fs-8 fw-semibold mb-2", label));
    const value = el("div", "fs-3 fw-bold text-gray-900", "—");
    values[key] = value;
    tile.append(value);
    wrapper.append(tile);
    summary.append(wrapper);
  }
  body.append(summary);
  const plot = el("div", "mb-5");
  plot.append(el("div", "fw-semibold fs-7 mb-2", dict.history));
  const bars = el("div", "d-flex align-items-end gap-1 overflow-hidden", "");
  bars.style.height = "44px";
  bars.setAttribute("role", "img");
  bars.setAttribute("aria-label", dict.history);
  plot.append(bars);
  body.append(plot);
  const alertsTitle = el("div", "fw-semibold fs-7 mb-2", dict.alerts);
  const alerts = el("div", "d-flex flex-column gap-2");
  alerts.append(el("div", "text-muted fs-8", dict.none));
  const updated = el("div", "text-muted fs-8 mt-3 text-break");
  body.append(alertsTitle, alerts, updated);
  card.append(header, body);
  host.append(card);

  const number = value => Math.max(0, Number(value) || 0);
  let disposed = false;
  let generation = 0;
  let controller = null;
  let nodeId = null;
  let lastTimestamp = -1;
  let socketReady = false;
  const visible = () => !disposed && active() && !document.hidden;
  function render(result, fromSocket = false) {
    if (!visible() || !result?.latest) return;
    const incoming = result.node?.id || "local";
    if (!fromSocket && socketReady) return;
    if (nodeId !== incoming) {
      nodeId = incoming;
      lastTimestamp = -1;
    }
    const timestamp = result.latest.timestamp ?? Date.parse(result.latest.at);
    if (timestamp < lastTimestamp) return;
    lastTimestamp = timestamp;
    const recent = result.latest || {};
    const deltas = recent.changes || {};
    const trend = result.history || [];
    status.textContent = fromSocket ? dict.live : dict.snapshot;
    status.className = "badge badge-light-" + (fromSocket ? "success" : "secondary");
    values.connected.textContent = !recent.redisConfigured
      ? dict.memory
      : recent.redisConnected
        ? dict.online
        : dict.offline;
    values.l1.textContent = recent.l1HitRate == null ? "—" : recent.l1HitRate + "%";
    values.locks.textContent = number(deltas.locksAcquired);
    values.contention.textContent = recent.lockContentionPercent == null ? "—" : recent.lockContentionPercent + "%";
    values.refreshes.textContent = number(deltas.refreshes);
    values.errors.textContent = number(deltas.refreshErrors);
    values.lost.textContent = number(deltas.locksLost);
    values.latency.textContent =
      !recent.redisConnected || recent.redisLatencyMs == null ? "—" : recent.redisLatencyMs + " ms";

    // Fixed-size trend; create only miniature display bars, not the main
    // namespace table. No external chart dependency or live listeners.
    bars.replaceChildren();
    for (const point of trend.slice(-40)) {
      const percent = point.l1HitRate == null ? 2 : Math.max(2, Math.min(100, point.l1HitRate));
      const bar = el(
        "div",
        "bg-" + (!point.redisConfigured ? "secondary" : point.redisConnected ? "primary" : "danger")
      );
      bar.style.cssText = "min-width:5px;max-width:14px;flex:1;height:" + percent + "%;border-radius:3px 3px 0 0";
      bar.title = App.formatDateTime(point.at) + " · " + (point.l1HitRate == null ? "—" : point.l1HitRate + "%");
      bars.append(bar);
    }
    alerts.replaceChildren();
    if (!recent.alerts?.length) alerts.append(el("div", "text-muted fs-8", dict.none));
    for (const alert of recent.alerts || []) {
      const line = el("div", "d-flex align-items-center gap-2");
      line.append(
        el(
          "span",
          "badge badge-light-" + (alert.severity === "critical" ? "danger" : "warning"),
          alert.severity === "critical"
            ? App.t("frontend.core_platform.cc4_severity_critical")
            : App.t("frontend.core_platform.cc4_severity_warning")
        ),
        el("span", "text-gray-800 fs-8", dict[alert.code] || alert.code)
      );
      alerts.append(line);
    }
    updated.textContent =
      dict.time +
      " · " +
      (App.formatDateTime(recent.at) || "—") +
      " · " +
      (result.node?.label || result.node?.id || "—") +
      " · " +
      (trend.length || 0) +
      " / " +
      result.historyLimit;
  }
  function onData(result) {
    if (!socketReady || result?.node?.id !== nodeId) return;
    render(result, true);
  }
  function subscribe(token) {
    if (!visible() || !App.socket?.connected) return;
    App.socket.emit("cache:watch", true, result => {
      if (!visible() || token !== generation || !App.socket?.connected || !result?.latest) return;
      socketReady = true;
      render(result, true);
    });
  }
  async function refresh() {
    if (!visible()) return;
    const token = ++generation;
    controller?.abort();
    controller = new AbortController();
    socketReady = false;
    subscribe(token);
    try {
      const result = await App.request("/api/admin/core/cache/monitor", { signal: controller.signal });
      if (token === generation) render(result.data);
    } catch {
      if (visible() && token === generation && !socketReady) status.textContent = dict.failure;
    }
  }
  function suspend() {
    generation++;
    controller?.abort();
    socketReady = false;
    if (App.socket?.connected) App.socket.emit("cache:watch", false);
  }
  const visibility = () => (document.hidden ? suspend() : refresh());
  const disconnected = () => {
    socketReady = false;
    if (visible()) {
      status.textContent = dict.realtimeDisconnected;
      status.className = "badge badge-light-warning";
    }
  };
  const connected = () => subscribe(++generation);
  App.socket?.on("cache:monitor", onData);
  App.socket?.on("connect", connected);
  App.socket?.on("disconnect", disconnected);
  App.socket?.on("permissions:changed", refresh);
  App.socket?.on("admin:device-required", suspend);
  document.addEventListener("visibilitychange", visibility);
  refresh();
  return () => {
    suspend();
    disposed = true;
    App.socket?.off("cache:monitor", onData);
    App.socket?.off("connect", connected);
    App.socket?.off("disconnect", disconnected);
    App.socket?.off("permissions:changed", refresh);
    App.socket?.off("admin:device-required", suspend);
    document.removeEventListener("visibilitychange", visibility);
  };
};
