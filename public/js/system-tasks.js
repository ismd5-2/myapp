/** Admin background task center. Initial state + live updates come through Socket.IO; no polling. */
window.renderSystemTasks = (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const socket = window.App?.socket;
  let ended = false;
  const active = () => !ended && panel.isConnected;
  const date = value => (value ? new Date(value).toLocaleString(vi ? "vi-VN" : "en-US") : "—");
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
      running: [t("Đang chạy", "Running"), "primary"],
      success: [t("Thành công", "Success"), "success"],
      failed: [t("Thất bại", "Failed"), "danger"]
    })[status] || [t("Không xác định", "Unknown"), "secondary"];
  const kindLabel = kind =>
    ({
      backup: t("Sao lưu", "Backup"),
      restore: t("Khôi phục", "Restore"),
      addon_install: t("Cài tiện ích", "Addon install"),
      admin_export: t("Xuất dữ liệu quản trị", "Admin export")
    })[kind] || kind;

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const heading = node("div");
  heading.append(
    node("h2", t("Trung tâm tác vụ nền", "Background task center"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Theo dõi tác vụ dài của hệ thống theo thời gian thực. Không dùng polling định kỳ.",
        "Track long-running system work in real time without periodic polling."
      ),
      "text-muted"
    )
  );
  const connection = node("span", t("Đang kết nối…", "Connecting…"), "badge badge-light-warning");
  header.append(heading, connection);

  const summary = node("div", "", "row g-4 mb-5");
  const summaryCards = {};
  for (const [key, label] of [
    ["running", t("Đang chạy", "Running")],
    ["cron", t("Cron đang chạy", "Cron running")],
    ["queue", t("Hàng đợi analytics", "Analytics queue")],
    ["failed", t("Lỗi 24 giờ", "Failed in 24h")]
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
  title.append(
    node("h3", t("Tác vụ gần đây", "Recent tasks"), "fw-bold mb-1"),
    node(
      "span",
      t(
        "Lưu lịch sử 30 ngày; tiến trình cập nhật ngay khi trạng thái thay đổi.",
        "History is kept for 30 days; progress updates when state changes."
      ),
      "text-muted fs-7"
    )
  );
  cardHead.append(title);
  const body = node("div", "", "card-body pt-0");
  const list = node("div", "", "d-flex flex-column gap-3");
  body.append(list);
  card.append(cardHead, body);
  panel.replaceChildren(header, summary, card);

  const render = data => {
    if (!active() || !data?.summary || !Array.isArray(data.items)) return;
    summaryCards.running.textContent = String(data.summary.running || 0);
    summaryCards.cron.textContent =
      String(data.summary.cronRunning || 0) + " / " + String(data.summary.cronEnabled || 0);
    summaryCards.queue.textContent =
      String(data.summary.analyticsActive || 0) + " + " + String(data.summary.analyticsPending || 0);
    summaryCards.failed.textContent = String(data.summary.failed24h || 0);
    list.replaceChildren();

    if (!data.items.length) {
      list.append(
        node(
          "div",
          t("Chưa có tác vụ nền nào được ghi nhận.", "No background tasks have been recorded yet."),
          "text-muted py-8 text-center"
        )
      );
      return;
    }

    for (const item of data.items) {
      const [statusText, statusColor] = statusInfo(item.status);
      const row = node("div", "", "border rounded p-4");
      const top = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3");
      const info = node("div", "", "flex-grow-1");
      const nameRow = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-1");
      nameRow.append(
        node("span", item.title || kindLabel(item.kind), "fw-bold text-gray-900"),
        node("span", kindLabel(item.kind), "badge badge-light-secondary")
      );
      const meta = node("div", "", "text-muted fs-7");
      meta.append(
        document.createTextNode(t("Bắt đầu: ", "Started: ") + date(item.startedAt)),
        document.createTextNode(" · " + t("Thời lượng: ", "Duration: ") + duration(item))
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
        node("span", item.message || t("Đang xử lý…", "Processing…"), "text-muted text-break"),
        node("span", percent + "%", "fw-semibold text-gray-700")
      );
      row.append(bottom);
      list.append(row);
    }
  };

  const subscribe = () => {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.textContent = t("Đang đồng bộ qua Socket.IO…", "Syncing through Socket.IO…");
    connection.className = "badge badge-light-warning";
    socket.emit("system:tasks-watch", true, result => {
      if (!active()) return;
      if (result?.error) {
        connection.textContent = t("Không thể nhận dữ liệu realtime", "Realtime unavailable");
        connection.className = "badge badge-light-danger";
        return;
      }
      render(result);
      connection.textContent = t("Realtime qua Socket.IO", "Live via Socket.IO");
      connection.className = "badge badge-light-success";
    });
  };
  const disconnected = () => {
    if (!active()) return;
    connection.textContent = t("Socket.IO đã ngắt", "Socket.IO disconnected");
    connection.className = "badge badge-light-danger";
  };
  const visible = () => {
    if (document.hidden) socket?.emit("system:tasks-watch", false);
    else subscribe();
  };
  const refresh = async () => {
    try {
      render((await App.request("/api/admin/system/tasks?limit=50")).data);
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
    socket?.emit("system:tasks-watch", false);
    socket?.off("connect", subscribe);
    socket?.off("disconnect", disconnected);
    socket?.off("system:tasks", render);
    document.removeEventListener("visibilitychange", visible);
  };
};
