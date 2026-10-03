/** Metronic admin health view; one initial fetch, subsequent snapshots arrive through App.socket. */
window.renderSystemHealth = (panel, vi, openLogs) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  const labels = {
    up: t("Hoạt động", "Operational"),
    warning: t("Cần chú ý", "Attention needed"),
    down: t("Có sự cố", "Unavailable"),
    unknown: t("Chưa xác định", "Unknown"),
    unchecked: t("Chưa kiểm tra", "Not checked"),
    checking: t("Đang kiểm tra", "Checking"),
    not_configured: t("Chưa cấu hình", "Not configured")
  };
  const color = state => (state === "up" ? "success" : state === "down" ? "danger" : "warning");
  const date = value => (value ? new Date(value).toLocaleString(vi ? "vi-VN" : "en-US") : "—");
  const bytes = value => {
    if (!Number.isFinite(value)) return "—";
    let n = value,
      unit = 0;
    const units = ["B", "KB", "MB", "GB", "TB"];
    while (n >= 1024 && unit < units.length - 1) {
      n /= 1024;
      unit++;
    }
    return n.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 }) + " " + units[unit];
  };
  const levelClass = level =>
    level === "critical" ? "danger" : level === "warning" ? "warning" : level === "notice" ? "info" : "success";
  const addProgress = (host, percent, level) => {
    const progress = node("div", "", "progress h-8px my-3");
    const bar = node("div", "", "progress-bar bg-" + levelClass(level));
    const value = Math.min(100, Math.max(0, Number(percent) || 0));
    bar.style.width = value + "%";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuenow", String(value));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    progress.append(bar);
    host.append(progress);
  };
  let ended = false,
    data = null,
    requestBusy = false,
    lastDiskLevel = null;
  const socket = window.App?.socket;
  const active = () => !ended && panel.isConnected;
  const header = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mb-5");
  const title = node("div");
  title.append(node("h2", t("Trung tâm sức khỏe hệ thống", "System health center"), "fs-2 fw-bold"));
  const summary = node("span", t("Đang kiểm tra…", "Checking…"), "badge badge-light-warning");
  const updated = node("p", "", "text-muted fs-7 mt-3 mb-0");
  const connection = node("p", "", "text-muted fs-7 mt-1 mb-0");
  connection.dataset.healthConnection = "1";
  title.append(summary, updated, connection);
  const actions = node("div");
  header.append(title, actions);
  const grid = node("div", "", "row g-4 mb-5");
  const cards = {};
  for (const [key, name] of [
    ["mongodb", "MongoDB"],
    ["smtp", "SMTP"],
    ["socket", "Socket.IO"],
    ["cpu", "CPU"],
    ["memory", t("RAM / Bộ nhớ", "RAM / Memory")],
    ["disk", t("Ổ đĩa", "Disk")]
  ]) {
    const col = node("div", "", "col-12 col-md-6 col-xl-4");
    const card = node("section", "", "card border h-100 shadow-sm");
    card.dataset.healthComponent = key;
    const body = node("div", "", "card-body p-5");
    const top = node("div", "", "d-flex justify-content-between align-items-start gap-3 mb-3");
    const badge = node("span", "—", "badge badge-light-secondary");
    const details = node("div", "", "text-muted fs-7 text-break");
    top.append(node("h3", name, "fs-5 mb-0"), badge);
    body.append(top, details);
    card.append(body);
    col.append(card);
    grid.append(col);
    cards[key] = { badge, details };
  }
  const diskAlert = node("div", "", "alert d-none mb-5");
  diskAlert.dataset.healthDiskAlert = "1";
  const runtime = node("section", "", "border rounded p-5 mb-5");
  runtime.dataset.healthRuntime = "1";
  const errors = node("section", "", "border rounded p-5");
  errors.append(
    node("h3", t("Lỗi và cảnh báo trong 24 giờ gần đây", "Errors and warnings in the last 24 hours"), "fs-5")
  );
  const errorSource = node("p", "", "text-muted fs-7");
  const errorList = node("div", "", "d-flex flex-column gap-3");
  errors.append(errorSource, errorList);
  panel.replaceChildren(header, diskAlert, grid, runtime, errors);

  function renderErrors(value) {
    errorSource.textContent =
      value.source === "memory"
        ? t(
            "Dữ liệu tạm của tiến trình; hiện không đọc được nhật ký từ MongoDB.",
            "Process memory fallback; MongoDB logs are unavailable."
          )
        : t(
            "Tối đa 8 bản ghi mới nhất. Mở Nhật ký hệ thống để xem chi tiết.",
            "Latest 8 entries. Open System logs for details."
          );
    errorList.replaceChildren();
    if (!value.items.length)
      errorList.append(
        node("p", t("Không có lỗi hoặc cảnh báo gần đây.", "No recent errors or warnings."), "text-muted mb-0")
      );
    for (const entry of value.items) {
      const row = node("div", "", "border rounded p-3 text-break");
      row.append(
        node("span", entry.level, "badge badge-light-" + (entry.level === "error" ? "danger" : "warning")),
        node("small", " · " + date(entry.time), "text-muted"),
        node("p", entry.message, "font-monospace fs-7 mt-2 mb-0")
      );
      errorList.append(row);
    }
  }
  function render(value) {
    if (!active() || !value?.runtime) return;
    data = value;
    summary.textContent = labels[value.status] || labels.unknown;
    summary.className = "badge badge-light-" + color(value.status);
    updated.textContent = t("Kiểm tra lúc: ", "Checked: ") + date(value.checkedAt);
    for (const key of Object.keys(cards)) {
      const part = value[key],
        card = cards[key];
      card.badge.textContent = labels[part.status] || labels.unknown;
      card.badge.className = "badge badge-light-" + color(part.status);
      card.details.replaceChildren();
      const line = text => card.details.append(node("p", text, "mb-2"));
      if (key === "mongodb")
        line(
          part.status === "up"
            ? t("Độ trễ ping: ", "Ping latency: ") + part.latencyMs + " ms"
            : t(
                "Không kết nối được MongoDB hoặc ping quá thời gian chờ.",
                "MongoDB is disconnected or its ping timed out."
              )
        );
      if (key === "smtp") {
        line(
          t(
            "Kiểm tra kết nối/xác thực SMTP, không gửi email.",
            "Checks SMTP connection/authentication without sending email."
          )
        );
        if (part.checkedAt) line(t("Kiểm tra gần nhất: ", "Last check: ") + date(part.checkedAt));
        if (part.latencyMs !== null) line(t("Thời gian kiểm tra: ", "Check duration: ") + part.latencyMs + " ms");
        if (part.status === "unchecked")
          line(
            t(
              "Chọn Kiểm tra SMTP trong menu Thao tác. Kết quả có hiệu lực 10 phút.",
              "Choose Check SMTP in Actions. Results remain current for 10 minutes."
            )
          );
        if (part.reason && part.status === "down")
          line(
            part.reason === "authentication_failed"
              ? t(
                  "SMTP từ chối xác thực; kiểm tra tài khoản và mật khẩu.",
                  "SMTP rejected authentication; check the credentials."
                )
              : t(
                  "Không kết nối được SMTP; kiểm tra cấu hình và mạng.",
                  "SMTP connection failed; check settings and network."
                )
          );
      }
      if (key === "socket") line(t("Kết nối hiện tại: ", "Current connections: ") + part.connections);
      if (key === "cpu") {
        line(
          t("Đang sử dụng: ", "Usage: ") +
            (Number.isFinite(part.usagePercent) ? part.usagePercent.toLocaleString(vi ? "vi-VN" : "en-US") + "%" : "—")
        );
        addProgress(card.details, part.usagePercent, part.level);
        line(t("Số CPU logic: ", "Logical CPUs: ") + part.cores);
        line(
          t("Load average 1 / 5 / 15 phút: ", "Load average 1 / 5 / 15 min: ") +
            (Array.isArray(part.loadAverage) ? part.loadAverage.join(" / ") : "—")
        );
        line(
          t(
            "Ngưỡng cảnh báo: 70% chú ý · 85% cảnh báo · 95% nghiêm trọng.",
            "CPU alerts: 70% notice · 85% warning · 95% critical."
          )
        );
      }
      if (key === "memory") {
        line(
          t("Đã sử dụng: ", "Used: ") +
            bytes(part.usedBytes) +
            " / " +
            bytes(part.totalBytes) +
            " (" +
            part.usedPercent +
            "%)"
        );
        line(t("Khả dụng: ", "Available: ") + bytes(part.availableBytes));
        addProgress(card.details, part.usedPercent, part.level);
        if (part.swapTotalBytes > 0)
          line(
            "Swap: " +
              bytes(part.swapUsedBytes) +
              " / " +
              bytes(part.swapTotalBytes) +
              " (" +
              part.swapUsedPercent +
              "%)"
          );
        line(
          t(
            "RAM tính theo MemAvailable của Linux. Ngưỡng: 70% · 85% · 95%.",
            "RAM uses Linux MemAvailable. Thresholds: 70% · 85% · 95%."
          )
        );
      }
      if (key === "disk") {
        if (part.status === "unknown") line(t("Không đọc được dung lượng ổ đĩa.", "Disk capacity is unavailable."));
        else {
          line(
            t("Còn trống: ", "Available: ") +
              bytes(part.availableBytes) +
              " / " +
              bytes(part.totalBytes) +
              " (" +
              part.availablePercent +
              "%)"
          );
          line(t("Đã sử dụng: ", "Used: ") + bytes(part.usedBytes) + " (" + part.usedPercent + "%)");
          addProgress(card.details, part.usedPercent, part.level);
          line(
            t(
              "Ngưỡng cảnh báo: 70% chú ý · 80% cảnh báo · 90% nghiêm trọng.",
              "Disk alerts: 70% notice · 80% warning · 90% critical."
            )
          );
        }
      }
    }
    const diskLevel = value.disk?.level || "unknown";
    if (diskLevel === "normal" || diskLevel === "unknown") {
      diskAlert.className = "alert d-none mb-5";
      diskAlert.textContent = "";
    } else {
      const alertClass = diskLevel === "critical" ? "danger" : diskLevel === "warning" ? "warning" : "info";
      const diskMessage =
        diskLevel === "critical"
          ? t(
              "Ổ đĩa đã sử dụng từ 90% trở lên. Cần giải phóng dung lượng ngay để tránh gián đoạn dịch vụ.",
              "Disk usage is at or above 90%. Free space immediately to avoid service interruption."
            )
          : diskLevel === "warning"
            ? t(
                "Ổ đĩa đã sử dụng từ 80% trở lên. Nên dọn log, cache hoặc backup không cần thiết.",
                "Disk usage is at or above 80%. Consider cleaning logs, cache, or unnecessary backups."
              )
            : t(
                "Ổ đĩa đã sử dụng từ 70% trở lên. Hệ thống đang theo dõi sát dung lượng.",
                "Disk usage is at or above 70%. Storage is being monitored closely."
              );
      diskAlert.className = "alert alert-" + alertClass + " d-flex align-items-center gap-3 mb-5";
      diskAlert.textContent = diskMessage + " (" + value.disk.usedPercent + "%)";
      if (lastDiskLevel !== null && lastDiskLevel !== diskLevel) App.toast(diskMessage, diskLevel === "critical");
    }
    lastDiskLevel = diskLevel;

    runtime.replaceChildren(node("h3", t("Tiến trình ứng dụng", "Application process"), "fs-5"));
    const uptime =
      Math.floor(value.runtime.uptimeSeconds / 3600) +
      t(" giờ ", " hours ") +
      Math.floor((value.runtime.uptimeSeconds % 3600) / 60) +
      t(" phút", " minutes");
    runtime.append(
      node(
        "p",
        t("Phiên bản: ", "Version: ") + value.runtime.version + " · Node.js " + value.runtime.nodeVersion,
        "mb-2"
      ),
      node("p", t("Thời gian hoạt động: ", "Uptime: ") + uptime, "mb-2"),
      node(
        "p",
        t("Bộ nhớ tiến trình: ", "Process memory: ") +
          bytes(value.runtime.rssBytes) +
          " · Heap: " +
          bytes(value.runtime.heapUsedBytes),
        "mb-0"
      )
    );
    renderErrors(value.errors);
  }
  async function load(path, options) {
    if (!active() || requestBusy) return;
    requestBusy = true;
    try {
      const result = (await App.request(path, options)).data;
      render(result);
      if (active() && options?.method === "POST") {
        const ok = result.smtp.status === "up";
        App.toast(
          ok
            ? t("SMTP kết nối thành công.", "SMTP connection succeeded.")
            : result.smtp.status === "not_configured"
              ? t("SMTP chưa được cấu hình.", "SMTP is not configured.")
              : t(
                  "Không xác nhận được kết nối SMTP. Xem trạng thái để biết chi tiết.",
                  "SMTP connection was not confirmed. See its status for details."
                ),
          !ok
        );
      } else if (active() && path.includes("refresh=1")) App.toast(t("Đã cập nhật trạng thái.", "Status updated."));
    } catch (error) {
      if (active()) App.toast(error.message, true);
    } finally {
      requestBusy = false;
    }
  }
  actions.append(
    App.actionMenu(
      [
        { label: t("Làm mới", "Refresh"), action: () => load("/api/admin/system/health?refresh=1") },
        {
          label: t("Kiểm tra SMTP", "Check SMTP"),
          action: () => load("/api/admin/system/health/smtp", { method: "POST", body: {} })
        },
        { label: t("Xem nhật ký hệ thống", "Open system logs"), action: openLogs }
      ],
      { label: t("Thao tác", "Actions") }
    )
  );
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.textContent = t("Đang đồng bộ qua Socket.IO…", "Syncing through Socket.IO…");
    socket.emit("system:health-watch", true, result => {
      if (!active()) return;
      if (result?.error) {
        connection.textContent = t(
          "Chưa nhận được trạng thái; dùng Làm mới hoặc kết nối lại.",
          "Status unavailable; refresh or reconnect."
        );
        return;
      }
      render(result);
      connection.textContent = t(
        "Đang nhận qua Socket.IO · cập nhật mỗi 5 giây",
        "Live through Socket.IO · updates every 5 seconds"
      );
    });
  }
  const disconnected = () => {
    if (active())
      connection.textContent = t(
        "Mất kết nối socket; dữ liệu đang hiển thị là lần kiểm tra trước.",
        "Socket disconnected; showing the last check."
      );
  };
  const onLog = entry => {
    if (!active() || !data || new Date(entry.time).getTime() < Date.now() - 86400000) return;
    data.errors.items = [entry, ...data.errors.items].slice(0, 8);
    renderErrors(data.errors);
  };
  const visible = () => {
    if (document.hidden) socket?.emit("system:health-watch", false);
    else watch();
  };
  socket?.on("connect", watch);
  socket?.on("disconnect", disconnected);
  socket?.on("system:health", render);
  socket?.on("system:log", onLog);
  document.addEventListener("visibilitychange", visible);
  if (socket?.connected) watch();
  else disconnected();
  void load("/api/admin/system/health");
  return () => {
    ended = true;
    socket?.emit("system:health-watch", false);
    socket?.off("connect", watch);
    socket?.off("disconnect", disconnected);
    socket?.off("system:health", render);
    socket?.off("system:log", onLog);
    document.removeEventListener("visibilitychange", visible);
  };
};
