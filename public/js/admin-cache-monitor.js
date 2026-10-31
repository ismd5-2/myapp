"use strict";

// CC4 read-only monitor. Uses existing Metronic 8.2.1 card/progress/badge
// primitives, updates only its own nodes and never redraws the cache table.
window.renderAdminCacheMonitor = (host, vi, active) => {
  const dict = vi
    ? {
        title: "Giám sát Cache CC4",
        subtitle: "Cập nhật mỗi 5 giây khi đang mở trang. Dữ liệu chỉ lưu RAM, không ghi MongoDB.",
        connected: "Redis",
        l1: "Tỷ lệ trúng L1",
        locks: "Khóa thành công",
        contention: "Tỷ lệ tranh chấp",
        refreshes: "Làm mới nền",
        errors: "Lỗi làm mới",
        lost: "Mất khóa",
        latency: "Độ trễ Redis",
        history: "Xu hướng gần đây",
        alerts: "Cảnh báo",
        none: "Không có cảnh báo trong mẫu mới nhất.",
        degraded: "Mất kết nối Redis — hệ thống đang dùng cache dự phòng.",
        lock_lost: "Phát hiện mất quyền sở hữu khóa Redis.",
        lock_contention: "Tỷ lệ tranh chấp Redis lock cao.",
        refresh_timeout: "Refresh vượt thời gian cho phép.",
        refresh_error: "Refresh thất bại.",
        low_l1_hit_rate: "Tỷ lệ cache hit L1 thấp trong khoảng quan sát.",
        failure: "Không lấy được dữ liệu giám sát.",
        live: "Trực tiếp",
        waiting: "Đang lấy mẫu",
        offline: "Ngắt kết nối",
        online: "Đã kết nối",
        time: "Cập nhật"
      }
    : {
        title: "CC4 Cache Monitoring",
        subtitle: "Refreshes every 5 seconds while visible. History is held only in RAM, not MongoDB.",
        connected: "Redis",
        l1: "L1 hit rate",
        locks: "Locks acquired",
        contention: "Lock contention",
        refreshes: "Background refreshes",
        errors: "Refresh errors",
        lost: "Locks lost",
        latency: "Redis latency",
        history: "Recent samples",
        alerts: "Alerts",
        none: "No alerts in the latest sample.",
        degraded: "Redis disconnected — memory fallback is active.",
        lock_lost: "Redis lock ownership was lost.",
        lock_contention: "High Redis lock contention.",
        refresh_timeout: "Background refresh exceeded its deadline.",
        refresh_error: "Background refresh failed.",
        low_l1_hit_rate: "Low L1 cache hit rate in the sample window.",
        failure: "Cache monitoring request failed.",
        live: "Live",
        waiting: "Collecting samples",
        offline: "Disconnected",
        online: "Connected",
        time: "Updated"
      };

  const el = (tag, cls, content) => {
    const item = document.createElement(tag);
    item.className = cls;
    if (content !== undefined) item.textContent = String(content);
    return item;
  };
  const card = el("section", "card card-flush border border-gray-200 mt-6");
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
  const updated = el("div", "text-muted fs-8 mt-3");
  body.append(alertsTitle, alerts, updated);
  card.append(header, body);
  host.append(card);

  const number = value => Math.max(0, Number(value) || 0);
  let disposed = false;
  let busy = false;
  async function update() {
    if (disposed || !active() || document.hidden || busy) return;
    busy = true;
    try {
      const result = (await App.request("/api/admin/core/cache/monitor")).data;
      if (disposed || !active()) return;
      const recent = result.latest || {};
      const deltas = recent.changes || {};
      const trend = result.history || [];
      status.textContent = result.status === "degraded" ? dict.offline : dict.live;
      status.className = "badge badge-light-" + (result.status === "degraded" ? "danger" : "success");
      values.connected.textContent = recent.redisConnected ? dict.online : dict.offline;
      values.l1.textContent = recent.l1HitRate == null ? "—" : recent.l1HitRate + "%";
      values.locks.textContent = number(deltas.locksAcquired);
      values.contention.textContent = recent.lockContentionPercent == null ? "—" : recent.lockContentionPercent + "%";
      values.refreshes.textContent = number(deltas.refreshes);
      values.errors.textContent = number(deltas.refreshErrors);
      values.lost.textContent = number(deltas.locksLost);
      values.latency.textContent = recent.redisLatencyMs == null ? "—" : recent.redisLatencyMs + " ms";

      // Fixed-size trend; create only miniature display bars, not the main
      // namespace table. No external chart dependency or live listeners.
      bars.replaceChildren();
      for (const point of trend.slice(-40)) {
        const percent = point.l1HitRate == null ? 2 : Math.max(2, Math.min(100, point.l1HitRate));
        const bar = el("div", "bg-" + (point.redisConnected ? "primary" : "danger"));
        bar.style.cssText = "min-width:5px;max-width:14px;flex:1;height:" + percent + "%;border-radius:3px 3px 0 0";
        bar.title = point.at + " · " + (point.l1HitRate ?? "—") + "%";
        bars.append(bar);
      }
      alerts.replaceChildren();
      if (!recent.alerts?.length) alerts.append(el("div", "text-muted fs-8", dict.none));
      for (const alert of recent.alerts || []) {
        const line = el("div", "d-flex align-items-center gap-2");
        line.append(
          el("span", "badge badge-light-" + (alert.severity === "critical" ? "danger" : "warning"), alert.severity),
          el("span", "text-gray-800 fs-8", dict[alert.code] || alert.code)
        );
        alerts.append(line);
      }
      updated.textContent =
        dict.time + ": " + (recent.at || "—") + " · " + (trend.length || 0) + " / " + result.historyLimit;
    } catch {
      if (!disposed && active()) status.textContent = dict.failure;
    } finally {
      busy = false;
    }
  }

  update();
  const timer = setInterval(update, 5000);
  return () => {
    disposed = true;
    clearInterval(timer);
  };
};
