"use strict";
/**
 * Giao diện trang quản trị (/admin).
 *
 * Toàn bộ trang được dựng bằng JavaScript thuần (không framework): mỗi tab là một hàm
 * async tự vẽ lại vùng [data-admin-panel] bằng các helper node()/cell()/button().
 *
 * Các tab: Thống kê, Người dùng, Website, Cấu hình, Tác vụ (cron), Sao lưu,
 * Nhật ký hệ thống, Email đã gửi, Nhật ký kiểm toán.
 *
 * Quy ước:
 *   - request(...)  gọi API qua App.request (tự đính kèm CSRF token).
 *   - perform(...)  bọc một thao tác ghi: hiện thông báo thành công/thất bại.
 *   - words         bảng chữ song ngữ vi/en dùng cho nhãn giao diện.
 */
(() => {
  // AJAX navigation can execute this file again with a new Admin DOM.
  // Dispose the previous instance first so timers/socket handlers never accumulate.
  window.__adminPageCleanup?.();

  function init() {
    App.ensureRecentAuth = window.ensureRecentAdminAuth;
    const root = document.querySelector("[data-admin-root]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = root.dataset.lang === "vi";
    const words = vi
      ? {
          analytics: "Thống kê",
          users: "Người dùng",
          admins: "Quản trị viên",
          site: "Website",
          configs: "Cấu hình",
          cron: "Tác vụ",
          backups: "Bản sao lưu",
          logs: "Nhật ký hệ thống",
          emails: "Email đã gửi",
          key: "Khóa",
          value: "Giá trị",
          type: "Kiểu",
          description: "Mô tả",
          public: "Công khai",
          name: "Tên",
          role: "Vai trò",
          status: "Trạng thái",
          login: "Đăng nhập",
          actions: "Thao tác",
          save: "Lưu",
          create: "Tạo",
          edit: "Sửa",
          remove: "Xóa",
          run: "Chạy",
          inspect: "Kiểm tra",
          restore: "Khôi phục",
          time: "Thời gian",
          actor: "Người thực hiện",
          target: "Đối tượng",
          search: "Tìm người dùng",
          more: "Tải thêm",
          empty: "Không có dữ liệu",
          yes: "Có",
          no: "Không",
          saved: "Đã lưu",
          removed: "Đã xóa",
          created: "Đã tạo",
          failed: "Yêu cầu thất bại",
          confirm: "Xác nhận xóa?",
          maintenance: "Hãy bật chế độ bảo trì trước khi khôi phục.",
          prompt: "Nhập chính xác chuỗi xác nhận sau để khôi phục:",
          backup: "Sao lưu ngay",
          cancel: "Hủy",
          enable: "Bật",
          disable: "Tắt",
          next: "Lần chạy tiếp theo",
          history: "Lịch sử",
          response: "Phản hồi",
          active: "Hoạt động",
          inactive: "Tạm khóa",
          editUser: "Chỉnh sửa người dùng",
          access: "Quyền truy cập",
          secretSet: "Đã thiết lập (ẩn)",
          secretEmpty: "Chưa thiết lập",
          secretKeep: "Để trống nếu không muốn đổi"
        }
      : {
          analytics: "Analytics",
          users: "Users",
          admins: "Admins",
          site: "Website",
          configs: "Configs",
          cron: "Jobs",
          backups: "Backups",
          logs: "System logs",
          emails: "Sent emails",
          key: "Key",
          value: "Value",
          type: "Type",
          description: "Description",
          public: "Public",
          name: "Name",
          role: "Role",
          status: "Status",
          login: "Login",
          actions: "Actions",
          save: "Save",
          create: "Create",
          edit: "Edit",
          remove: "Delete",
          run: "Run",
          inspect: "Inspect",
          restore: "Restore",
          time: "Time",
          actor: "Actor",
          target: "Target",
          search: "Search users",
          more: "Load more",
          empty: "No data",
          yes: "Yes",
          no: "No",
          saved: "Saved",
          removed: "Deleted",
          created: "Created",
          failed: "Request failed",
          confirm: "Confirm deletion?",
          maintenance: "Enable maintenance mode before restoring.",
          prompt: "Type this exact confirmation to restore:",
          backup: "Back up now",
          cancel: "Cancel",
          enable: "Enable",
          disable: "Disable",
          next: "Next run",
          history: "History",
          response: "Response",
          active: "Active",
          inactive: "Inactive",
          editUser: "Edit user",
          access: "Access",
          secretSet: "Set (hidden)",
          secretEmpty: "Not set",
          secretKeep: "Leave empty to keep the current value"
        };
    const panel = root.querySelector("[data-admin-panel]");
    const subtabs = root.querySelector("[data-admin-subtabs-container]");
    const message = root.querySelector("[data-admin-message]");
    const TABLE_PAGE_SIZE = 10;
    let tab = "analytics",
      userPage = 1,
      userHasMore = false,
      emailCursor = null,
      editingKey = null;
    let userInfinite = null,
      emailInfinite = null;
    let analyticsOnlineHandler = null,
      analyticsConnectHandler = null,
      analyticsDisconnectHandler = null,
      analyticsChart = null;
    let logConnectHandler = null,
      logSocketHandler = null,
      logSession = 0,
      adminPresenceHandler = null,
      disposed = false;
    let healthCleanup = null,
      tasksCleanup = null,
      updatesCleanup = null,
      sshCleanup = null,
      auditCleanup = null;
    let viewGeneration = 0;
    window.__adminOperationsCleanup?.();
    window.__adminOperationsCleanup = null;

    function stopSystemLogsLive() {
      logSession += 1;
      if (logConnectHandler) {
        window.App?.socket?.off("connect", logConnectHandler);
        logConnectHandler = null;
      }
      if (logSocketHandler) {
        window.App?.socket?.off("system:log", logSocketHandler);
        logSocketHandler = null;
      }
    }

    function stopTableInfinite() {
      userInfinite?.destroy();
      userInfinite = null;
      emailInfinite?.destroy();
      emailInfinite = null;
    }

    function cleanupAdminPage() {
      if (disposed) return;
      disposed = true;
      stopSystemLogsLive();
      stopTableInfinite();
      window.__layoutEditorCleanup?.();
      auditCleanup?.();
      auditCleanup = null;
      window.__adminOperationsCleanup?.();
      window.__adminOperationsCleanup = null;
      healthCleanup?.();
      healthCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (analyticsOnlineHandler) {
        window.removeEventListener("analytics:online", analyticsOnlineHandler);
        analyticsOnlineHandler = null;
      }
      if (analyticsConnectHandler) {
        window.App?.socket?.off("connect", analyticsConnectHandler);
        analyticsConnectHandler = null;
      }
      if (analyticsDisconnectHandler) {
        window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        analyticsDisconnectHandler = null;
      }
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
        analyticsChart = null;
      }
      if (adminPresenceHandler) {
        window.App?.socket?.off("admin:user-presence", adminPresenceHandler);
        adminPresenceHandler = null;
      }
      window.removeEventListener("app:page-loaded", handleAdminPageLoaded);
      if (window.__adminPageCleanup === cleanupAdminPage) window.__adminPageCleanup = null;
    }

    function handleAdminPageLoaded() {
      if (!root.isConnected) cleanupAdminPage();
    }

    window.__adminPageCleanup = cleanupAdminPage;
    window.addEventListener("app:page-loaded", handleAdminPageLoaded);
    const node = (tag, text = "", cls = "") => {
      const item = document.createElement(tag);
      item.textContent = text == null ? "" : String(text);
      if (cls) item.className = cls;
      return item;
    };
    const button = (label, action, cls = "btn btn-sm btn-light") => {
      const item = node("button", label, cls);
      item.type = "button";
      item.addEventListener("click", action);
      return item;
    };
    const input = (value = "", type = "text") => {
      const item = document.createElement("input");
      item.type = type;
      item.className = "form-control form-control-sm";
      if (type === "checkbox") item.checked = Boolean(value);
      else item.value = value == null ? "" : String(value);
      return item;
    };
    const select = (values, current) => {
      const item = document.createElement("select");
      item.className = "form-select form-select-sm";
      values.forEach(value => {
        const opt = node("option", value);
        opt.value = value;
        item.append(opt);
      });
      item.value = current;
      return item;
    };
    const cell = (row, content) => {
      const td = document.createElement("td");
      if (content instanceof Node) td.append(content);
      else td.textContent = content == null ? "" : String(content);
      row.append(td);
      return td;
    };
    const table = labels => {
      const wrap = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-bordered align-middle");
      const head = document.createElement("thead"),
        tr = document.createElement("tr");
      labels.forEach(label => tr.append(node("th", label)));
      head.append(tr);
      t.append(head);
      const body = document.createElement("tbody");
      t.append(body);
      wrap.append(t);
      panel.append(wrap);
      return body;
    };
    const field = (form, label, control) => {
      const wrap = node("label", "", "d-block mb-3");
      wrap.append(node("span", label, "form-label"), control);
      form.append(wrap);
      return control;
    };
    const request = async (url, options) => (await App.request(url, options)).data;
    const note = (value, error = false, anchor = null) => {
      const target = typeof anchor === "function" ? anchor() : anchor;
      if (target) return App.actionNotice(target, value, error);
      return App.toast(value, error);
    };
    async function perform(task, success, anchor = null) {
      try {
        await task();
        note(success || words.saved, false, anchor);
        await summary();
      } catch (error) {
        note(error.message || words.failed, true, anchor);
      }
    }
    const heading = title => panel.append(node("h2", title, "fs-3 mb-5"));
    const empty = body => {
      if (!body.children.length) {
        const row = document.createElement("tr");
        cell(row, words.empty);
        body.append(row);
      }
    };
    const formatted = value => (value == null ? "" : App.formatDateTime(value, vi ? "vi-VN" : "en-US"));
    const valueText = value => (typeof value === "string" ? value : JSON.stringify(value));
    const parseValue = (raw, type) => {
      if (type === "string") return raw;
      if (type === "null") return null;
      if (type === "number") {
        const number = Number(raw);
        if (!raw.trim() || !Number.isFinite(number)) throw new Error("Invalid number");
        return number;
      }
      if (type === "boolean") {
        if (raw !== "true" && raw !== "false") throw new Error("Use true or false");
        return raw === "true";
      }
      const parsed = JSON.parse(raw);
      if (type === "array" && !Array.isArray(parsed)) throw new Error("Expected array");
      if (type === "object" && (parsed === null || Array.isArray(parsed) || typeof parsed !== "object"))
        throw new Error("Expected object");
      return parsed;
    };
    async function summary() {
      const result = await request("/api/admin");
      root.dataset.adminUserId = result.user?._id || "";
      const box = root.querySelector("[data-admin-summary]");
      box.replaceChildren();
      for (const [key, value] of [
        ["users", result.users],
        ["admins", result.admins],
        ["cron", result.cronJobs],
        ["backups", result.backups]
      ]) {
        if (value == null) continue;
        const col = node("div", "", "col-6 col-lg-3"),
          card = node("div", "", "card card-body");
        card.append(node("div", words[key], "text-muted"), node("strong", value, "fs-2"));
        col.append(card);
        box.append(col);
      }
    }
    const durationText = value => {
      const seconds = Math.max(0, Math.round(Number(value || 0) / 1000));
      if (seconds < 60) return seconds + "s";
      const minutes = Math.floor(seconds / 60);
      const rest = seconds % 60;
      if (minutes < 60) return minutes + "m " + rest + "s";
      const hours = Math.floor(minutes / 60);
      return hours + "h " + (minutes % 60) + "m";
    };

    async function analyticsDashboard(days = 7) {
      stopSystemLogsLive();
      window.__layoutEditorCleanup?.();
      auditCleanup?.();
      auditCleanup = null;
      window.__adminOperationsCleanup?.();
      window.__adminOperationsCleanup = null;
      healthCleanup?.();
      healthCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (analyticsOnlineHandler) {
        window.removeEventListener("analytics:online", analyticsOnlineHandler);
        analyticsOnlineHandler = null;
      }
      if (analyticsConnectHandler) {
        window.App?.socket?.off("connect", analyticsConnectHandler);
        analyticsConnectHandler = null;
      }
      if (analyticsDisconnectHandler) {
        window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        analyticsDisconnectHandler = null;
      }
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
        analyticsChart = null;
      }

      panel.replaceChildren();
      const [data, tracking] = await Promise.all([
        request("/api/admin/analytics/dashboard?days=" + days),
        request("/api/admin/analytics/tracking")
      ]);
      if (tab !== "analytics") return;

      const header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
      const title = node("div");
      title.append(node("h2", vi ? "Thống kê truy cập" : "Traffic analytics", "fs-2 fw-bold mb-0"));
      const ranges = node("div", "", "d-flex flex-wrap gap-1 bg-light rounded p-1");
      for (const item of [
        [1, vi ? "Hôm nay" : "Today"],
        [7, "7 " + (vi ? "ngày" : "days")],
        [15, "15 " + (vi ? "ngày" : "days")],
        [30, "30 " + (vi ? "ngày" : "days")]
      ]) {
        ranges.append(
          button(
            item[1],
            () => analyticsDashboard(item[0]).catch(error => note(error.message, true)),
            "btn btn-sm px-4 " + (days === item[0] ? "btn-primary" : "btn-light")
          )
        );
      }
      const controls = node("div", "", "d-flex flex-wrap align-items-center gap-3");
      const analyticsConnection = node(
        "span",
        "",
        "bullet bullet-dot h-10px w-10px " + (window.App?.socket?.connected ? "bg-success" : "bg-danger")
      );
      analyticsConnection.setAttribute(
        "aria-label",
        window.App?.socket?.connected ? (vi ? "Đã kết nối" : "Connected") : vi ? "Mất kết nối" : "Disconnected"
      );
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const trackingSwitch = input(tracking.enabled, "checkbox");
      trackingSwitch.className = "form-check-input";
      trackingSwitch.setAttribute("role", "switch");
      trackingSwitch.setAttribute("aria-label", vi ? "Bật thống kê truy cập" : "Enable traffic analytics");
      const switchLabel = node("span", vi ? "Thu thập thống kê" : "Collect analytics", "form-check-label fw-semibold");
      switchWrap.append(trackingSwitch, switchLabel);
      trackingSwitch.addEventListener("change", async () => {
        trackingSwitch.disabled = true;
        try {
          await request("/api/admin/analytics/tracking", { method: "PUT", body: { enabled: trackingSwitch.checked } });
          note(
            trackingSwitch.checked
              ? vi
                ? "Đã bật thống kê."
                : "Analytics enabled."
              : vi
                ? "Đã tắt thống kê."
                : "Analytics disabled."
          );
          await analyticsDashboard(days);
        } catch (error) {
          trackingSwitch.checked = !trackingSwitch.checked;
          note(error.message || words.failed, true);
        } finally {
          trackingSwitch.disabled = false;
        }
      });
      controls.append(analyticsConnection, switchWrap, ranges);
      header.append(title, controls);
      panel.append(header);

      const stats = node("div", "", "row g-4 mb-6");
      const cards = [
        [vi ? "Đang online" : "Online now", data.online?.visitors || 0, "success", "people"],
        [vi ? "Người truy cập" : "Visitors", data.stats?.visitors || 0, "primary", "profile-user"],
        [vi ? "Phiên truy cập" : "Sessions", data.stats?.sessions || 0, "info", "abstract-26"],
        [vi ? "Lượt xem trang" : "Page views", data.stats?.pageViews || 0, "warning", "eye"],
        [vi ? "Ở lại trung bình" : "Avg. time", durationText(data.stats?.averageDurationMs), "dark", "time"]
      ];
      for (const [label, value, colorName, iconName] of cards) {
        const col = node("div", "", "col-6 col-xl");
        const card = node("div", "", "card card-flush border border-gray-200 h-100 shadow-sm");
        const body = node("div", "", "card-body p-5");
        const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-4");
        const symbol = node("span", "", "symbol symbol-40px");
        const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
        symbolLabel.append(node("i", "", "ki-duotone ki-" + iconName + " fs-2 text-" + colorName));
        symbol.append(symbolLabel);
        top.append(node("div", label, "text-muted fw-semibold fs-7"), symbol);
        body.append(top, node("div", value, "fs-2x fw-bold text-gray-900"));
        card.append(body);
        col.append(card);
        stats.append(col);
      }
      panel.append(stats);

      const chartCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const chartHead = node("div", "", "card-header border-0 pt-5");
      const chartTitle = node("div", "", "card-title flex-column align-items-start");
      chartTitle.append(
        node("h3", vi ? "Lưu lượng truy cập theo ngày" : "Daily traffic", "fw-bold mb-1"),
        node(
          "span",
          vi
            ? "Các thẻ phía trên là tổng của khoảng thời gian; biểu đồ thể hiện từng ngày và không giới hạn ở 800."
            : "Cards above are range totals; the chart shows each day and is not capped at 800.",
          "text-muted fs-8"
        )
      );
      chartHead.append(chartTitle);
      const chartBody = node("div", "", "card-body pt-2");
      const chartHost = node("div", "", "min-h-250px");
      chartBody.append(chartHost);
      chartCard.append(chartHead, chartBody);
      panel.append(chartCard);

      if (window.ApexCharts && Array.isArray(data.daily) && data.daily.length) {
        analyticsChart = new window.ApexCharts(chartHost, {
          chart: { type: "area", height: 280, toolbar: { show: false } },
          dataLabels: { enabled: false },
          stroke: { curve: "smooth", width: 2 },
          series: [
            { name: vi ? "Lượt xem" : "Page views", data: data.daily.map(item => item.pageViews) },
            { name: vi ? "Người truy cập" : "Visitors", data: data.daily.map(item => item.visitors) }
          ],
          xaxis: { categories: data.daily.map(item => item.date) },
          legend: { position: "top" }
        });
        analyticsChart.render();
      } else {
        const fallback = node("div", "", "d-flex flex-wrap gap-2");
        for (const item of data.daily || []) {
          fallback.append(
            node("span", item.date + ": " + item.pageViews + " / " + item.visitors, "badge badge-light-primary")
          );
        }
        chartHost.append(fallback);
      }

      const row = node("div", "", "row g-6 mb-6");
      const pagesCol = node("div", "", "col-xl-8");
      const pagesCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const pagesHead = node("div", "", "card-header border-0 pt-5");
      pagesHead.append(node("h3", vi ? "URL được truy cập nhiều nhất" : "Top pages", "card-title fw-bold"));
      const pagesBody = node("div", "", "card-body pt-2 p-0");
      const pagesWrap = node("div", "", "table-responsive");
      const pagesTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const ph = node("thead"),
        phr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        "#",
        vi ? "URL" : "URL",
        vi ? "Lượt xem" : "Views",
        vi ? "Người" : "Visitors",
        vi ? "Ở lại TB" : "Avg. time"
      ].forEach(x => phr.append(node("th", x)));
      ph.append(phr);
      pagesTable.append(ph);
      const pb = node("tbody");
      for (const [index, item] of (data.topPages || []).entries()) {
        const tr = node("tr");
        cell(tr, node("span", index + 1, "badge badge-light-secondary"));
        cell(tr, node("span", item.path || "/", "fw-semibold text-gray-900 text-break"));
        cell(tr, item.pageViews);
        cell(tr, item.uniqueVisitors);
        cell(tr, durationText(item.averageDurationMs));
        pb.append(tr);
      }
      empty(pb);
      pagesTable.append(pb);
      pagesWrap.append(pagesTable);
      pagesBody.append(pagesWrap);
      pagesCard.append(pagesHead, pagesBody);
      pagesCol.append(pagesCard);
      row.append(pagesCol);

      const breakdownCol = node("div", "", "col-xl-4");
      const breakdownCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const breakdownBody = node("div", "", "card-body p-5");
      breakdownBody.append(node("h3", vi ? "Thiết bị & trình duyệt" : "Devices & browsers", "fw-bold mb-5"));
      const addBreakdown = (caption, items) => {
        const values = (items || []).slice(0, 6);
        const total = values.reduce((sum, item) => sum + Number(item.count || 0), 0) || 1;
        breakdownBody.append(node("div", caption, "text-muted fw-semibold fs-7 text-uppercase mb-3"));
        const wrap = node("div", "", "d-flex flex-column gap-3 mb-5");
        for (const item of values) {
          const line = node("div");
          const top = node("div", "", "d-flex justify-content-between gap-3 fs-7 mb-1");
          top.append(
            node(
              "span",
              item._id === "Other" || !item._id ? (vi ? "Khác" : "Other") : item._id,
              "fw-semibold text-gray-800 text-break"
            ),
            node("span", item.count, "text-muted")
          );
          const progress = node("div", "", "progress h-5px");
          const bar = node("div", "", "progress-bar bg-primary");
          bar.style.width = Math.max(4, Math.round((Number(item.count || 0) / total) * 100)) + "%";
          progress.append(bar);
          line.append(top, progress);
          wrap.append(line);
        }
        breakdownBody.append(wrap);
      };
      addBreakdown(vi ? "Trình duyệt" : "Browsers", data.browsers);
      addBreakdown(vi ? "Thiết bị" : "Devices", data.devices);
      addBreakdown(vi ? "Hệ điều hành" : "Operating systems", data.operatingSystems);
      breakdownCard.append(breakdownBody);
      breakdownCol.append(breakdownCard);
      row.append(breakdownCol);
      panel.append(row);

      const onlineCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const onlineHead = node("div", "", "card-header border-0 pt-5");
      const onlineTitle = node("h3", "", "card-title fw-bold");
      const onlineCount = node("span", "", "badge badge-light-success ms-3");
      onlineTitle.append(document.createTextNode(vi ? "Đang truy cập website" : "Currently online"), onlineCount);
      onlineHead.append(onlineTitle);
      const onlineBodyWrap = node("div", "", "card-body pt-0 p-0");
      const onlineTableWrap = node("div", "", "table-responsive");
      const onlineTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const oh = node("thead"),
        ohr = node("tr", "", "text-muted fs-7 text-uppercase");
      [vi ? "Visitor / IP" : "Visitor / IP", "URL", vi ? "Thiết bị" : "Device", vi ? "Hoạt động" : "Activity"].forEach(
        x => ohr.append(node("th", x))
      );
      oh.append(ohr);
      onlineTable.append(oh);
      const onlineBody = node("tbody");
      onlineTable.append(onlineBody);
      onlineTableWrap.append(onlineTable);
      onlineBodyWrap.append(onlineTableWrap);
      onlineCard.append(onlineHead, onlineBodyWrap);
      panel.append(onlineCard);

      const renderOnline = snapshot => {
        onlineBody.replaceChildren();
        onlineCount.textContent = String(snapshot?.visitors || 0);
        for (const item of snapshot?.items || []) {
          const tr = node("tr");
          const who = node("div");
          who.append(
            node("div", item.visitorId || "—", "fw-semibold fs-7 text-gray-900"),
            node("div", item.ip || "—", "text-muted fs-8")
          );
          cell(tr, who);
          cell(tr, item.path || "/");
          const device = node("div");
          device.append(
            node("div", item.client?.platform || "—", "fw-semibold"),
            node(
              "div",
              [item.client?.viewportWidth, item.client?.viewportHeight].every(Boolean)
                ? item.client.viewportWidth + "×" + item.client.viewportHeight
                : "",
              "text-muted fs-8"
            )
          );
          cell(tr, device);
          cell(tr, formatted(item.lastActivity));
          onlineBody.append(tr);
        }
        empty(onlineBody);
      };
      renderOnline(data.online);
      const setAnalyticsConnection = connected => {
        analyticsConnection.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
        analyticsConnection.setAttribute(
          "aria-label",
          connected ? (vi ? "Đã kết nối" : "Connected") : vi ? "Mất kết nối" : "Disconnected"
        );
      };
      analyticsOnlineHandler = event => {
        if (tab !== "analytics") return;
        setAnalyticsConnection(true);
        renderOnline(event.detail);
      };
      analyticsConnectHandler = () => setAnalyticsConnection(true);
      analyticsDisconnectHandler = () => setAnalyticsConnection(false);
      window.addEventListener("analytics:online", analyticsOnlineHandler);
      window.App?.socket?.on("connect", analyticsConnectHandler);
      window.App?.socket?.on("disconnect", analyticsDisconnectHandler);

      const visitorCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const visitorHead = node("div", "", "card-header border-0 pt-5");
      const visitorTitle = node("div", "", "card-title");
      visitorTitle.append(node("h3", vi ? "Khách truy cập" : "Visitors", "fw-bold mb-0"));
      const visitorSearchWrap = node("div", "", "card-toolbar w-100 w-md-300px");
      const visitorSearch = input("", "search");
      visitorSearch.className = "form-control form-control-sm form-control-solid";
      visitorSearch.placeholder = vi ? "Tìm IP, Visitor ID, trình duyệt..." : "Search IP, Visitor ID, browser...";
      visitorSearchWrap.append(visitorSearch);
      visitorHead.append(visitorTitle, visitorSearchWrap);
      const visitorBodyWrap = node("div", "", "card-body pt-0 p-0");
      const visitorTableWrap = node("div", "", "table-responsive");
      const visitorTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const vh = node("thead"),
        vhr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        vi ? "IP / Visitor" : "IP / Visitor",
        vi ? "Trình duyệt" : "Browser",
        vi ? "Thiết bị" : "Device",
        vi ? "Lần cuối" : "Last seen",
        words.actions
      ].forEach(x => vhr.append(node("th", x)));
      vh.append(vhr);
      visitorTable.append(vh);
      const visitorBody = node("tbody");
      visitorTable.append(visitorBody);
      visitorTableWrap.append(visitorTable);
      visitorBodyWrap.append(visitorTableWrap);
      const moreHost = node("div", "", "p-4 pt-0");
      visitorBodyWrap.append(moreHost);
      visitorCard.append(visitorHead, visitorBodyWrap);
      panel.append(visitorCard);

      const detailHost = node("div", "", "mb-6");
      panel.append(detailHost);

      let visitorPage = 1;
      async function showVisitorDetail(visitor) {
        detailHost.replaceChildren();

        const historyUrl = visitor.ip
          ? "/api/admin/analytics/ips/" + encodeURIComponent(visitor.ip) + "/visits?limit=200"
          : "/api/admin/analytics/visitors/" + encodeURIComponent(visitor.visitorId) + "/visits?limit=200";
        const visits = await request(historyUrl);

        const detail = node("div", "", "card border border-primary border-dashed");
        const dh = node("div", "", "card-header border-0 pt-5");
        const dt = node("div", "", "card-title flex-column align-items-start");
        dt.append(
          node("h3", vi ? "Thông tin theo IP" : "IP visitor details", "fw-bold mb-1"),
          node("span", visitor.ip || "—", "text-muted font-monospace fs-7")
        );
        dh.append(
          dt,
          button(words.cancel, () => detailHost.replaceChildren(), "btn btn-sm btn-light")
        );
        const db = node("div", "", "card-body pt-2");

        const accounts = [
          ...new Set(
            (visits || [])
              .flatMap(item => {
                const user = item.userId;
                if (!user) return [];
                return [user.email || user.username || user.name || String(user._id || "")];
              })
              .filter(Boolean)
          )
        ];

        const visitorIds =
          Array.isArray(visitor.visitorIds) && visitor.visitorIds.length
            ? visitor.visitorIds
            : [visitor.visitorId].filter(Boolean);

        const meta = node("div", "", "row g-4 mb-6");
        const pairs = [
          ["IP", visitor.ip],
          [vi ? "Số Visitor ID" : "Visitor IDs", visitor.visitorCount || visitorIds.length || 1],
          [vi ? "Tài khoản đã nhận diện" : "Known accounts", accounts.length ? accounts.join(", ") : "Guest"],
          [
            vi ? "Trình duyệt gần nhất" : "Latest browser",
            (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : "")
          ],
          ["OS", (visitor.os || "Other") + (visitor.osVersion ? " " + visitor.osVersion : "")],
          [vi ? "Thiết bị gần nhất" : "Latest device", visitor.device],
          [vi ? "Ngôn ngữ" : "Language", visitor.language],
          [vi ? "URL cuối" : "Last URL", visitor.lastPath],
          [vi ? "Lần đầu" : "First seen", formatted(visitor.firstSeen)],
          [vi ? "Lần cuối" : "Last seen", formatted(visitor.lastSeen)]
        ];
        for (const [key, value] of pairs) {
          const col = node("div", "", "col-md-6 col-xl-4");
          col.append(
            node("div", key, "text-muted fs-8 text-uppercase"),
            node("div", value || "—", "fw-semibold text-break")
          );
          meta.append(col);
        }
        db.append(meta);

        const idsLabel = node(
          "div",
          vi ? "Các Visitor ID thuộc IP này" : "Visitor IDs on this IP",
          "text-muted fs-8 text-uppercase mb-2"
        );
        const idsWrap = node("div", "", "d-flex flex-wrap gap-2 mb-5");
        for (const id of visitorIds) {
          const badge = node("span", id, "badge badge-light-primary font-monospace");
          badge.title = id;
          idsWrap.append(badge);
        }
        db.append(idsLabel, idsWrap);

        db.append(
          node("div", vi ? "User-Agent gần nhất" : "Latest User-Agent", "text-muted fs-8 text-uppercase mb-1"),
          node("div", visitor.userAgent || "—", "font-monospace fs-8 text-break mb-5")
        );
        db.append(
          node(
            "div",
            vi ? "Thông tin client gần nhất" : "Latest client information",
            "text-muted fs-8 text-uppercase mb-1"
          )
        );
        const clientPre = node("pre", JSON.stringify(visitor.client || {}, null, 2), "bg-light p-4 rounded fs-8 mb-6");
        clientPre.style.whiteSpace = "pre-wrap";
        db.append(clientPre);

        db.append(node("h4", vi ? "Lịch sử truy cập của IP" : "IP visit history", "fw-bold mb-4"));
        const vw = node("div", "", "table-responsive");
        const vt = node("table", "", "table table-sm table-row-dashed align-middle");
        const vth = node("thead"),
          vthr = node("tr", "", "text-muted fs-7 text-uppercase");
        [
          words.time,
          "Visitor ID",
          "URL",
          vi ? "Ở lại" : "Duration",
          "HTTP",
          vi ? "Nguồn" : "Referrer",
          words.actions
        ].forEach(x => vthr.append(node("th", x)));
        vth.append(vthr);
        vt.append(vth);
        const vtb = node("tbody");

        for (const visit of visits) {
          const tr = node("tr");
          cell(tr, formatted(visit.createdAt));
          const visitId = node("span", String(visit.visitorId || "—"), "badge badge-light-secondary font-monospace");
          visitId.title = String(visit.visitorId || "");
          cell(tr, visitId);
          cell(tr, visit.path || "/");
          cell(tr, durationText(visit.durationMs));
          cell(tr, visit.statusCode || "—");
          cell(tr, visit.referer || "Direct");
          cell(
            tr,
            button(
              vi ? "Xem" : "View",
              () => {
                const existing = tr.nextElementSibling?.dataset?.visitDetail === String(visit._id);
                if (existing) {
                  tr.nextElementSibling.remove();
                  return;
                }
                const detailRow = node("tr");
                detailRow.dataset.visitDetail = String(visit._id);
                const detailCell = node("td");
                detailCell.colSpan = 7;
                const payload = {
                  visitorId: visit.visitorId,
                  sessionId: visit.sessionId,
                  user: visit.userId || null,
                  ip: visit.ip,
                  host: visit.host,
                  protocol: visit.protocol,
                  path: visit.path,
                  pageTitle: visit.pageTitle,
                  referer: visit.referer,
                  statusCode: visit.statusCode,
                  browser: visit.browser,
                  browserVersion: visit.browserVersion,
                  os: visit.os,
                  osVersion: visit.osVersion,
                  device: visit.device,
                  language: visit.language,
                  isBot: visit.isBot,
                  userAgent: visit.userAgent,
                  headers: visit.headers,
                  client: visit.client,
                  createdAt: visit.createdAt,
                  lastActivityAt: visit.lastActivityAt,
                  endedAt: visit.endedAt,
                  durationMs: visit.durationMs
                };
                const pre = node("pre", JSON.stringify(payload, null, 2), "bg-light p-4 rounded fs-8 mb-0");
                pre.style.whiteSpace = "pre-wrap";
                detailCell.append(pre);
                detailRow.append(detailCell);
                tr.after(detailRow);
              },
              "btn btn-sm btn-light-info"
            )
          );
          vtb.append(tr);
        }

        empty(vtb);
        vt.append(vtb);
        vw.append(vt);
        db.append(vw);
        detail.append(dh, db);
        detailHost.append(detail);
        detail.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      async function loadVisitors(page = 1) {
        const q = visitorSearch.value.trim();
        const result = await request(
          "/api/admin/analytics/visitors?days=" + days + "&page=" + page + "&limit=25&q=" + encodeURIComponent(q)
        );
        if (page === 1) visitorBody.replaceChildren();

        for (const visitor of result.items || []) {
          const tr = node("tr");
          const identity = node("div", "", "d-flex flex-column gap-1");
          identity.append(node("div", visitor.ip || "—", "fw-bold text-gray-900 font-monospace text-nowrap"));
          const badges = node("div", "", "d-flex flex-wrap gap-2");
          badges.append(
            node(
              "span",
              (visitor.visitorCount || visitor.visitorIds?.length || 1) + " " + (vi ? "Visitor ID" : "Visitor IDs"),
              "badge badge-light-primary"
            )
          );
          if (visitor.isBot) badges.append(node("span", "Bot", "badge badge-light-warning"));
          identity.append(badges);
          cell(tr, identity);
          cell(tr, (visitor.browser || "Other") + (visitor.browserVersion ? " " + visitor.browserVersion : ""));
          cell(tr, (visitor.device || "Other") + " · " + (visitor.os || "Other"));
          cell(tr, formatted(visitor.lastSeen));
          cell(
            tr,
            button(
              vi ? "Chi tiết" : "Details",
              () => showVisitorDetail(visitor).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
          visitorBody.append(tr);
        }

        empty(visitorBody);
        moreHost.replaceChildren();
        visitorPage = page;
        if (page * result.limit < result.total) {
          moreHost.append(
            button(
              words.more,
              () => loadVisitors(visitorPage + 1).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
        }
      }

      let searchTimer = null;
      visitorSearch.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadVisitors(1).catch(error => note(error.message, true)), 300);
      });
      await loadVisitors(1);
    }

    async function users(page = 1, query = "") {
      if (page === 1 && !panel.querySelector("[data-admin-users-body]")) {
        panel.replaceChildren();
        const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
        toolbar.dataset.userToolbar = "1";
        const toolbarTitle = node("div");
        toolbarTitle.append(node("h2", words.users, "fs-2 fw-bold mb-0"));
        toolbar.append(toolbarTitle);
        const searchWrap = node("div", "", "position-relative w-100 w-md-350px");
        const searchIcon = node(
          "i",
          "",
          "ki-duotone ki-magnifier fs-3 position-absolute top-50 translate-middle-y ms-4"
        );
        const search = input(query, "search");
        search.className = "form-control form-control-solid ps-12";
        search.placeholder = words.search;
        search.dataset.adminSearch = "1";
        searchWrap.append(searchIcon, search);
        toolbar.append(searchWrap);
        panel.append(toolbar);

        const summary = node("div", "", "row g-4 mb-6");
        summary.dataset.userSummary = "1";
        panel.append(summary);

        const editorHost = node("div", "", "mb-6");
        editorHost.dataset.userEditorHost = "1";
        panel.append(editorHost);

        const card = node("div", "", "card card-flush border border-gray-200 shadow-sm");
        const cardHead = node("div", "", "card-header border-0 pt-5");
        const cardTitle = node("div", "", "card-title d-flex align-items-center gap-2");
        cardTitle.append(
          node("h3", vi ? "Danh sách người dùng" : "User list", "fw-bold mb-0"),
          node("span", "0", "badge badge-light-primary")
        );
        const countBadge = cardTitle.lastElementChild;
        countBadge.dataset.usersCount = "1";
        cardHead.append(cardTitle);
        const bodyWrap = node("div", "", "card-body pt-0 p-0");
        const responsive = node("div", "", "table-responsive");
        const t = node("table", "", "table table-row-dashed align-middle gy-5 mb-0");
        const thead = node("thead");
        const header = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
        [words.users, vi ? "Trực tuyến" : "Online", words.role, words.status, words.access, words.actions].forEach(
          value => header.append(node("th", value))
        );
        thead.append(header);
        t.append(thead);
        const tbody = node("tbody");
        tbody.dataset.adminUsersBody = "1";
        t.append(tbody);
        responsive.append(t);
        bodyWrap.append(responsive);
        card.append(cardHead, bodyWrap);
        panel.append(card);

        const reload = () => {
          userPage = 1;
          userHasMore = false;
          panel.querySelector("[data-user-editor-host]")?.replaceChildren();
          users(1, search.value.trim()).catch(error => note(error.message, true));
        };
        let searchTimer = null;
        search.addEventListener("input", () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(reload, 300);
        });
        search.addEventListener("search", reload);
      }

      const search = panel.querySelector("[data-admin-search]");
      const summaryHost = panel.querySelector("[data-user-summary]");
      const editorHost = panel.querySelector("[data-user-editor-host]");
      const body = panel.querySelector("[data-admin-users-body]");
      if (!search || !summaryHost || !editorHost || !body) return;
      if (page === 1) {
        userPage = 1;
        body.replaceChildren();
      }
      if (!userInfinite) {
        userInfinite = App.infiniteTable({
          target: body,
          threshold: 0.7,
          hasMore: () => tab === "users" && userHasMore,
          loadMore: async () => {
            const nextPage = userPage + 1;
            await users(nextPage, search.value.trim());
            userPage = nextPage;
          }
        });
      }

      async function showEditor(user) {
        const activity = await request("/api/admin/users/" + encodeURIComponent(user._id) + "/activity");
        editorHost.replaceChildren();
        const card = node("div", "", "card card-flush border border-gray-200 shadow-sm");
        const head = node("div", "", "card-header border-0 pt-5");
        const title = node("div", "", "card-title d-flex align-items-center gap-3");
        const editorSymbol = node("div", "", "symbol symbol-50px");
        if (user.avatar) {
          const avatar = document.createElement("img");
          avatar.src = user.avatar;
          avatar.alt = user.name || user.username || "";
          avatar.className = "object-fit-cover";
          editorSymbol.append(avatar);
        } else {
          editorSymbol.append(
            node(
              "div",
              String(user.name || user.username || user.email || "?")
                .charAt(0)
                .toUpperCase(),
              "symbol-label fs-3 fw-bold bg-light-primary text-primary"
            )
          );
        }
        const editorIdentity = node("div");
        editorIdentity.append(
          node("h3", user.name || user.username || words.editUser, "fw-bold mb-1"),
          node("div", user.email || "", "text-muted fs-7")
        );
        title.append(editorSymbol, editorIdentity);
        const closeEditor = button(words.cancel, () => editorHost.replaceChildren(), "btn btn-sm btn-light");
        const headTools = node("div", "", "card-toolbar");
        headTools.append(closeEditor);
        head.append(title, headTools);
        card.append(head);
        const cardBody = node("div", "", "card-body pt-0");
        const info = node("div", "", "row g-4 mb-7 p-5 bg-light rounded");
        const detail = (caption, value) => {
          const col = node("div", "", "col-md-6 col-xl-4");
          const result = node("div", value || "—", "fw-semibold text-break");
          col.append(node("div", caption, "text-muted fs-8 text-uppercase"), result);
          info.append(col);
          return result;
        };
        const presence = activity.presence || {};
        const stateNode = detail(
          vi ? "Trạng thái" : "Status",
          presence.online
            ? "Online"
            : "Offline" + (activity.lastSeenAt ? " · " + durationText(Date.now() - new Date(activity.lastSeenAt)) : "")
        );
        const pathNode = detail(
          vi ? "URL hiện tại / cuối cùng" : "Current / last URL",
          presence.online ? presence.path : activity.lastPath
        );
        stateNode.dataset.presenceStateUserId = user._id;
        pathNode.dataset.presencePathUserId = user._id;
        detail(vi ? "Đăng nhập lần cuối" : "Last login", formatted(activity.lastLoginAt));
        detail(vi ? "IP đăng nhập" : "Login IP", activity.lastLoginIp);
        detail(
          vi ? "Trình duyệt" : "Browser",
          (activity.browser?.name || "") + " " + (activity.browser?.version || "")
        );
        detail(
          vi ? "Vị trí theo múi giờ trình duyệt" : "Browser timezone",
          (presence.client || activity.lastClient)?.timezone
        );
        cardBody.append(info);
        const form = document.createElement("form");
        form.className = "border-top pt-6";
        const grid = node("div", "", "row g-5");

        const addControl = (caption, control, cls = "col-md-6") => {
          const col = node("div", "", cls);
          col.append(node("label", caption, "form-label fw-semibold"), control);
          grid.append(col);
        };

        const name = input(user.name || "");
        name.className = "form-control";
        name.maxLength = 200;
        name.required = true;
        const role = select(["user", "moderator", "admin"], user.role || "user");
        role.className = "form-select";
        const status = select(["active", "disabled", "banned"], user.status || "active");
        status.className = "form-select";
        addControl(words.name, name);
        addControl(words.role, role);
        addControl(words.status, status);

        const accessCol = node("div", "", "col-md-6");
        accessCol.append(node("label", words.access, "form-label fw-semibold d-block"));
        const switches = node("div", "", "d-flex flex-wrap gap-6 pt-2");
        const makeSwitch = (caption, checked) => {
          const wrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
          const check = document.createElement("input");
          check.type = "checkbox";
          check.className = "form-check-input";
          check.checked = checked;
          wrap.append(check, node("span", caption, "form-check-label fw-semibold"));
          switches.append(wrap);
          return check;
        };
        const active = makeSwitch(words.active, user.active !== false);
        const login = makeSwitch(words.login, user.permissions?.login !== false);
        accessCol.append(switches);
        grid.append(accessCol);

        const adminGrants = (await request("/api/admin/permissions")).grants;
        const grantBox = node("div", "", "col-12");
        grantBox.append(node("h4", vi ? "Quyền quản trị được giao" : "Delegated administration", "fs-5"));
        const grantInputs = [];
        if (root.dataset.adminRole === "admin")
          for (const grant of adminGrants) {
            const wrap = node("label", "", "form-check form-check-inline mb-3");
            const control = input("", "checkbox");
            control.checked = user.permissions?.admin?.includes(grant);
            control.className = "form-check-input";
            wrap.append(control, node("span", grant, "form-check-label"));
            grantBox.append(wrap);
            grantInputs.push({ grant, control });
          }
        grid.append(grantBox);
        form.append(node("h4", vi ? "Thông tin tài khoản" : "Account information", "fw-bold mb-5"), grid);
        const actions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
        actions.append(button(words.cancel, () => editorHost.replaceChildren(), "btn btn-light"));
        const save = node("button", words.save, "btn btn-primary");
        save.type = "submit";
        actions.append(save);
        form.append(actions);
        form.addEventListener("submit", event => {
          event.preventDefault();
          save.disabled = true;
          perform(
            async () => {
              const nextGrants = grantInputs.filter(item => item.control.checked).map(item => item.grant);
              const changingAuthority =
                role.value !== user.role ||
                (root.dataset.adminRole === "admin" &&
                  JSON.stringify(nextGrants) !== JSON.stringify(user.permissions?.admin || []));
              if (changingAuthority && !(await App.ensureRecentAuth())) return;
              await request("/api/admin/users/" + encodeURIComponent(user._id), {
                method: "PATCH",
                body: {
                  name: name.value.trim(),
                  role: role.value,
                  status: status.value,
                  active: active.checked,
                  permissions: {
                    login: login.checked,
                    ...(root.dataset.adminRole === "admin" ? { admin: nextGrants } : {})
                  }
                }
              });
              editorHost.replaceChildren();
              await users(1, search.value.trim());
            },
            words.saved,
            () => panel.querySelector("[data-user-toolbar]")
          ).finally(() => {
            save.disabled = false;
          });
        });
        cardBody.append(form);
        const security = node("div", "", "border-top pt-6 mt-6");
        security.append(node("h4", vi ? "Bảo mật tài khoản" : "Account security", "fw-bold mb-4"));
        const passwordForm = document.createElement("form");
        passwordForm.className = "d-flex flex-wrap gap-3 align-items-end mb-5";
        const passwordField = node("div", "", "flex-grow-1");
        passwordField.append(
          node("label", vi ? "Mật khẩu mới (ít nhất 8 ký tự)" : "New password (8 characters minimum)", "form-label")
        );
        const newPassword = input("", "password");
        newPassword.className = "form-control";
        newPassword.minLength = 8;
        newPassword.maxLength = 128;
        newPassword.required = true;
        newPassword.autocomplete = "new-password";
        passwordField.append(newPassword);
        passwordForm.append(passwordField);
        const reset = node("button", vi ? "Đổi mật khẩu" : "Change password", "btn btn-light-warning");
        reset.type = "submit";
        reset.disabled = String(user._id) === String(root.dataset.adminUserId);
        passwordForm.append(reset);
        passwordForm.addEventListener("submit", async event => {
          event.preventDefault();
          if (
            !(await App.confirm(
              vi ? "Đổi mật khẩu và đăng xuất user khỏi các thiết bị?" : "Change password and sign out this user?"
            ))
          )
            return;
          reset.disabled = true;
          perform(
            async () => {
              await request("/api/admin/users/" + encodeURIComponent(user._id) + "/password", {
                method: "POST",
                body: { password: newPassword.value }
              });
              newPassword.value = "";
            },
            words.saved,
            passwordForm
          ).finally(() => {
            reset.disabled = false;
          });
        });
        security.append(passwordForm);
        const factor = activity.twoFactor || {};
        const factorRow = node("div", "", "d-flex flex-wrap align-items-center gap-4");
        factorRow.append(
          node(
            "span",
            factor.enrolled
              ? factor.active
                ? "2FA · " + (vi ? "Đang bật" : "Enabled")
                : "2FA · " + (vi ? "Tạm tắt" : "Paused")
              : vi
                ? "User chưa đăng ký 2FA"
                : "User has not enrolled in 2FA",
            "badge badge-light-info fs-7"
          )
        );
        if (factor.enrolled) {
          const toggle = button(
            factor.active ? (vi ? "Tạm tắt 2FA" : "Pause 2FA") : vi ? "Bật lại 2FA" : "Resume 2FA",
            async () => {
              if (
                !(await App.confirm(
                  vi
                    ? "Đổi trạng thái 2FA và đăng xuất user? Mã xác thực đã đăng ký sẽ được giữ lại."
                    : "Change 2FA status and sign out this user? The enrolled authenticator will be kept."
                ))
              )
                return;
              toggle.disabled = true;
              perform(
                async () => {
                  await request("/api/admin/users/" + encodeURIComponent(user._id) + "/2fa", {
                    method: "PATCH",
                    body: { active: !factor.active }
                  });
                  await users(1, search.value.trim());
                },
                words.saved,
                () => panel.querySelector("[data-user-toolbar]")
              ).finally(() => {
                toggle.disabled = false;
              });
            },
            "btn btn-sm btn-light-primary"
          );
          toggle.disabled = String(user._id) === String(root.dataset.adminUserId);
          factorRow.append(toggle);
        }
        security.append(factorRow);

        const control = user.accountControl || {};
        const lockedUntilDate = control.lockedUntil ? new Date(control.lockedUntil) : null;
        const locked = Boolean(lockedUntilDate && lockedUntilDate.getTime() > Date.now());
        const isSelf = String(user._id) === String(root.dataset.adminUserId);
        const advanced = node("div", "", "border-top pt-6 mt-6");
        const advancedHead = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
        const advancedTitle = node("div");
        advancedTitle.append(
          node("h4", vi ? "Kiểm soát tài khoản nâng cao" : "Advanced account controls", "fw-bold mb-0")
        );
        const advancedBadges = node("div", "", "d-flex flex-wrap gap-2");
        if (locked)
          advancedBadges.append(
            node("span", (vi ? "Khóa đến " : "Locked until ") + formatted(lockedUntilDate), "badge badge-light-danger")
          );
        if (control.forcePasswordChange === true)
          advancedBadges.append(
            node("span", vi ? "Buộc đổi mật khẩu" : "Password change required", "badge badge-light-warning")
          );
        advancedHead.append(advancedTitle, advancedBadges);
        advanced.append(advancedHead);

        if (locked && control.lockReason) {
          const reasonAlert = node("div", "", "alert alert-light-danger d-flex flex-column mb-5");
          reasonAlert.append(
            node("span", vi ? "Lý do khóa" : "Lock reason", "fw-bold mb-1"),
            node("span", control.lockReason, "text-gray-700")
          );
          advanced.append(reasonAlert);
        }

        const controlForm = document.createElement("form");
        const controlGrid = node("div", "", "row g-4 align-items-end");

        const untilCol = node("div", "", "col-lg-4");
        untilCol.append(node("label", vi ? "Khóa đến" : "Lock until", "form-label fw-semibold"));
        const lockUntil = input("", "datetime-local");
        lockUntil.className = "form-control";
        if (locked) {
          const localDate = new Date(lockedUntilDate.getTime() - lockedUntilDate.getTimezoneOffset() * 60000);
          lockUntil.value = localDate.toISOString().slice(0, 16);
        }
        lockUntil.disabled = isSelf;
        untilCol.append(
          lockUntil,
          node(
            "div",
            vi ? "Để trống nếu không muốn khóa tài khoản." : "Leave empty when no temporary lock is needed.",
            "form-text"
          )
        );

        const reasonCol = node("div", "", "col-lg-4");
        reasonCol.append(node("label", vi ? "Lý do khóa" : "Lock reason", "form-label fw-semibold"));
        const lockReason = input(locked ? control.lockReason || "" : "");
        lockReason.className = "form-control";
        lockReason.maxLength = 500;
        lockReason.placeholder = vi ? "Bắt buộc khi đặt thời gian khóa" : "Required when setting a lock";
        lockReason.disabled = isSelf;
        reasonCol.append(lockReason);

        const forceCol = node("div", "", "col-lg-4");
        forceCol.append(node("label", vi ? "Đăng nhập kế tiếp" : "Next login", "form-label fw-semibold d-block"));
        const forceWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
        const forcePassword = document.createElement("input");
        forcePassword.type = "checkbox";
        forcePassword.className = "form-check-input";
        forcePassword.checked = control.forcePasswordChange === true;
        forcePassword.disabled = isSelf;
        forceWrap.append(
          forcePassword,
          node("span", vi ? "Buộc đổi mật khẩu" : "Require password change", "form-check-label fw-semibold")
        );
        forceCol.append(forceWrap);

        controlGrid.append(untilCol, reasonCol, forceCol);
        controlForm.append(controlGrid);

        const controlActions = node("div", "", "d-flex flex-wrap justify-content-end gap-3 mt-5");
        const saveControl = node("button", vi ? "Lưu kiểm soát" : "Save controls", "btn btn-sm btn-primary");
        saveControl.type = "submit";
        saveControl.disabled = isSelf;
        controlActions.append(saveControl);

        if (!isSelf) {
          const menuItems = [];
          if (locked) {
            menuItems.push({
              label: vi ? "Mở khóa tài khoản" : "Unlock account",
              action: async () => {
                if (!(await App.confirm(vi ? "Mở khóa tài khoản này?" : "Unlock this account?"))) return;
                await perform(
                  async () => {
                    await request("/api/admin/users/" + encodeURIComponent(user._id) + "/account-control", {
                      method: "PATCH",
                      body: { lockedUntil: null }
                    });
                    await users(1, search.value.trim());
                  },
                  vi ? "Đã mở khóa tài khoản" : "Account unlocked",
                  () => panel.querySelector("[data-user-toolbar]")
                );
              }
            });
          }
          menuItems.push({
            label: vi ? "Thu hồi toàn bộ phiên" : "Revoke all sessions",
            danger: true,
            action: async () => {
              if (
                !(await App.confirm(
                  vi
                    ? "Đăng xuất user khỏi tất cả thiết bị ngay lập tức?"
                    : "Sign this user out from every device immediately?"
                ))
              )
                return;
              await perform(
                () =>
                  request("/api/admin/users/" + encodeURIComponent(user._id) + "/revoke-sessions", {
                    method: "POST"
                  }),
                vi ? "Đã thu hồi toàn bộ phiên" : "All sessions revoked",
                advanced
              );
            }
          });
          controlActions.append(App.actionMenu(menuItems, { label: vi ? "Thao tác khác" : "More actions" }));
        }
        controlForm.append(controlActions);
        controlForm.addEventListener("submit", event => {
          event.preventDefault();
          if (isSelf) return;
          const untilValue = lockUntil.value.trim();
          const reasonValue = lockReason.value.trim();
          if (untilValue && !reasonValue) {
            App.toast(vi ? "Hãy nhập lý do khóa tài khoản." : "Enter a lock reason.", true);
            return;
          }
          const payload = { forcePasswordChange: forcePassword.checked };
          if (untilValue) {
            payload.lockedUntil = new Date(untilValue).toISOString();
            payload.lockReason = reasonValue;
          } else if (locked) {
            payload.lockedUntil = null;
          }
          saveControl.disabled = true;
          perform(
            async () => {
              await request("/api/admin/users/" + encodeURIComponent(user._id) + "/account-control", {
                method: "PATCH",
                body: payload
              });
              await users(1, search.value.trim());
            },
            vi ? "Đã lưu kiểm soát tài khoản" : "Account controls saved",
            () => panel.querySelector("[data-user-toolbar]")
          ).finally(() => {
            saveControl.disabled = false;
          });
        });

        advanced.append(controlForm);
        security.append(advanced);
        cardBody.append(security);
        card.append(cardBody);
        editorHost.append(card);
        card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }

      const result = await request(
        "/api/admin/users?page=" + page + "&limit=" + TABLE_PAGE_SIZE + "&q=" + encodeURIComponent(query)
      );
      if (tab !== "users") return;
      userHasMore = page * TABLE_PAGE_SIZE < result.total;
      if (page === 1) {
        summaryHost.replaceChildren();
        const summaryCards = [
          [vi ? "Tổng tài khoản" : "Total accounts", result.summary?.total || 0, "primary", "people"],
          [vi ? "Đang online" : "Online now", result.summary?.online || 0, "success", "pulse"],
          [
            "Admin / Moderator",
            (result.summary?.admins || 0) + " / " + (result.summary?.moderators || 0),
            "info",
            "shield-tick"
          ],
          [vi ? "Bị hạn chế" : "Restricted", result.summary?.restricted || 0, "warning", "lock-2"]
        ];
        for (const [label, value, colorName, iconName] of summaryCards) {
          const col = node("div", "", "col-6 col-xl-3");
          const card = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
          const cardBody = node("div", "", "card-body p-5");
          const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-3");
          const symbol = node("span", "", "symbol symbol-40px");
          const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
          symbolLabel.append(node("i", "", "ki-duotone ki-" + iconName + " fs-2 text-" + colorName));
          symbol.append(symbolLabel);
          top.append(node("span", label, "text-muted fw-semibold fs-7"), symbol);
          const valueNode = node("div", value, "fs-2x fw-bold text-gray-900");
          if (label === (vi ? "Đang online" : "Online now")) valueNode.dataset.usersOnlineCount = "1";
          cardBody.append(top, valueNode);
          card.append(cardBody);
          col.append(card);
          summaryHost.append(col);
        }
        const countBadge = panel.querySelector("[data-users-count]");
        if (countBadge) countBadge.textContent = String(result.total || 0);
      }
      for (const user of result.items) {
        const row = node("tr");
        const identity = node("div", "", "d-flex align-items-center");
        const symbol = node("div", "", "symbol symbol-45px me-4");
        if (user.avatar) {
          const avatar = document.createElement("img");
          avatar.src = user.avatar;
          avatar.alt = user.name || user.username || "";
          avatar.className = "object-fit-cover";
          symbol.append(avatar);
        } else {
          symbol.append(
            node(
              "div",
              String(user.name || user.username || user.email || "?")
                .charAt(0)
                .toUpperCase(),
              "symbol-label fs-5 fw-bold"
            )
          );
        }
        const meta = node("div");
        meta.append(
          node("div", user.name || user.username || user.email, "fw-bold text-gray-900"),
          node("div", user.email || "", "text-muted fs-7")
        );
        if (user.username) meta.append(node("div", "@" + user.username, "text-muted fs-8"));
        identity.append(symbol, meta);
        cell(row, identity);
        const presenceStatus = node("span", "", "d-inline-flex align-items-center gap-2 fw-semibold fs-7");
        presenceStatus.dataset.presenceUserId = user._id;
        const presenceDot = node(
          "span",
          "",
          "bullet bullet-dot h-8px w-8px " + (user.presence?.online ? "bg-success" : "bg-secondary")
        );
        presenceDot.dataset.presenceDot = "1";
        const presenceLabel = node("span", user.presence?.online ? "Online" : "Offline", "text-gray-700");
        presenceLabel.dataset.presenceLabel = "1";
        presenceStatus.append(presenceDot, presenceLabel);
        cell(row, presenceStatus);
        cell(
          row,
          node(
            "span",
            user.role || "user",
            "badge badge-light-" +
              (user.role === "admin" ? "primary" : user.role === "moderator" ? "info" : "secondary")
          )
        );
        const statusText =
          { active: words.active, disabled: vi ? "Đã vô hiệu" : "Disabled", banned: vi ? "Đã cấm" : "Banned" }[
            user.status
          ] || user.status;
        cell(row, node("span", statusText, "badge badge-light-" + (user.status === "active" ? "success" : "danger")));
        const access = node("div", "", "d-flex flex-column gap-1");
        access.append(
          node(
            "span",
            user.active !== false ? words.active : words.inactive,
            "badge badge-light-" + (user.active !== false ? "success" : "warning")
          )
        );
        access.append(
          node(
            "span",
            words.login + ": " + (user.permissions?.login !== false ? words.yes : words.no),
            "text-muted fs-8"
          )
        );
        const rowLockUntil = user.accountControl?.lockedUntil ? new Date(user.accountControl.lockedUntil) : null;
        if (rowLockUntil && rowLockUntil.getTime() > Date.now()) {
          access.append(
            node(
              "span",
              (vi ? "Khóa đến " : "Locked until ") + formatted(rowLockUntil),
              "badge badge-light-danger text-wrap"
            )
          );
        }
        if (user.accountControl?.forcePasswordChange === true) {
          access.append(
            node("span", vi ? "Buộc đổi mật khẩu" : "Password change required", "badge badge-light-warning text-wrap")
          );
        }
        cell(row, access);
        cell(
          row,
          button(
            words.edit,
            () => showEditor(user).catch(error => note(error.message, true)),
            "btn btn-sm btn-light-primary"
          )
        );
        body.append(row);
      }
      empty(body);
    }

    async function configs() {
      editingKey = null;
      panel.replaceChildren();

      const toolbar = node("div", "", "d-flex align-items-center justify-content-between mb-6");
      toolbar.append(node("h2", words.configs, "fs-2 fw-bold mb-0"));
      panel.append(toolbar);

      const editorCard = node("div", "", "card border border-gray-200 shadow-sm mb-8");
      const editorBody = node("div", "", "card-body p-6");
      const form = document.createElement("form");
      const grid = node("div", "", "row g-5");
      const addControl = (caption, control, cls = "col-md-6") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        grid.append(col);
      };

      const key = input();
      key.className = "form-control";
      key.required = true;
      const type = select(["string", "number", "boolean", "array", "object", "null"], "string");
      type.className = "form-select";
      const value = document.createElement("textarea");
      value.className = "form-control font-monospace";
      value.rows = 4;
      const description = input();
      description.className = "form-control";
      addControl(words.key, key);
      addControl(words.type, type);
      addControl(words.value, value, "col-12");
      addControl(words.description, description, "col-md-8");

      const publicCol = node("div", "", "col-md-4");
      publicCol.append(node("label", words.public, "form-label fw-semibold d-block"));
      const publicWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const publicInput = document.createElement("input");
      publicInput.type = "checkbox";
      publicInput.className = "form-check-input";
      publicWrap.append(publicInput, node("span", words.public, "form-check-label fw-semibold"));
      publicCol.append(publicWrap);
      grid.append(publicCol);

      form.append(grid);
      const actions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
      actions.dataset.configActions = "1";
      const cancel = button(words.cancel, () => resetConfigForm(), "btn btn-light");
      const submit = node("button", words.save, "btn btn-primary");
      submit.type = "submit";
      actions.append(cancel, submit);
      form.append(actions);
      editorBody.append(form);
      editorCard.append(editorBody);
      panel.append(editorCard);

      function resetConfigForm() {
        editingKey = null;
        form.reset();
        key.disabled = false;
        type.value = "string";
        publicInput.checked = false;
        submit.textContent = words.save;
      }

      form.addEventListener("submit", event => {
        event.preventDefault();
        submit.disabled = true;
        perform(
          async () => {
            const payload = {
              value: parseValue(value.value, type.value),
              type: type.value,
              description: description.value.trim(),
              public: publicInput.checked
            };
            if (editingKey)
              await request("/api/admin/configs/" + encodeURIComponent(editingKey), { method: "PUT", body: payload });
            else await request("/api/admin/configs", { method: "POST", body: { key: key.value.trim(), ...payload } });
            await configs();
          },
          editingKey ? words.saved : words.created,
          () => panel.querySelector("[data-config-actions]")
        ).finally(() => {
          submit.disabled = false;
        });
      });

      const listCard = node("div", "", "card border border-gray-200 shadow-sm");
      const listBody = node("div", "", "card-body p-0");
      const responsive = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-dashed align-middle gy-5 mb-0");
      const thead = node("thead");
      const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
      [words.key, words.value, words.type, words.public, words.actions].forEach(label => tr.append(node("th", label)));
      thead.append(tr);
      t.append(thead);
      const body = node("tbody");
      t.append(body);
      responsive.append(t);
      listBody.append(responsive);
      listCard.append(listBody);
      panel.append(listCard);

      const items = await request("/api/admin/configs");
      for (const item of items) {
        const row = node("tr");
        cell(row, node("span", item.key, "fw-bold text-gray-900"));
        // Cấu hình bí mật (mật khẩu/token/API key) được server che giá trị: chỉ báo "đã có giá trị".
        const valueCell = item.masked
          ? node("span", item.hasValue ? words.secretSet : words.secretEmpty, "badge badge-light-warning")
          : node("code", valueText(item.value), "text-gray-700");
        cell(row, valueCell);
        cell(row, node("span", item.type, "badge badge-light-dark"));
        cell(
          row,
          node(
            "span",
            item.public ? words.yes : words.no,
            "badge badge-light-" + (item.public ? "success" : "secondary")
          )
        );
        let rowActions;
        rowActions = App.actionMenu(
          [
            {
              label: words.edit,
              action: () => {
                editingKey = item.key;
                key.value = item.key;
                key.disabled = true;
                type.value = item.type;
                value.value = item.masked ? "" : valueText(item.value);
                // Với cấu hình bí mật: để trống nghĩa là giữ nguyên giá trị cũ (server không ghi đè).
                value.placeholder = item.masked ? words.secretKeep : "";
                description.value = item.description || "";
                publicInput.checked = item.public === true;
                submit.textContent = words.save;
                editorCard.scrollIntoView({ behavior: "smooth", block: "start" });
                value.focus({ preventScroll: true });
              }
            },
            { divider: true },
            {
              label: words.remove,
              danger: true,
              action: async () => {
                if (!(await App.confirm(words.confirm))) return;
                perform(
                  async () => {
                    await request("/api/admin/configs/" + encodeURIComponent(item.key), { method: "DELETE" });
                    row.classList.add("opacity-50");
                    setTimeout(() => row.remove(), 900);
                  },
                  words.removed,
                  rowActions
                );
              }
            }
          ],
          { label: words.actions }
        );
        cell(row, rowActions);
        body.append(row);
      }
      empty(body);
    }

    async function cron() {
      const label = (v, e) => (vi ? v : e);
      const icon = (name, text) => {
        const el = node("span", "", "d-inline-flex align-items-center gap-2");
        const i = node("i", "", "ki-duotone ki-" + name + " fs-4");
        el.append(i, node("span", text));
        return el;
      };
      panel.replaceChildren();
      const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
      const title = node("div");
      title.append(
        node("h2", words.cron, "fs-2 fw-bold mb-1"),
        node(
          "p",
          label("Lên lịch sao lưu và gọi HTTP/HTTPS tự động", "Schedule backups and HTTP/HTTPS requests"),
          "text-muted mb-0"
        )
      );
      toolbar.append(title);
      panel.append(toolbar);
      const formCard = node("div", "", "card border border-gray-200 shadow-sm mb-8");
      const form = document.createElement("form");
      form.className = "card-body p-5 p-lg-8";
      formCard.append(form);
      panel.append(formCard);
      const formTitle = node("h3", label("Tạo tác vụ", "Create job"), "fw-bold mb-6");
      const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-5");
      top.append(formTitle);
      form.append(top);
      const grid = node("div", "", "row g-5");
      form.append(grid);
      function column(size = "col-md-6") {
        const col = node("div", "", size);
        grid.append(col);
        return col;
      }
      function control(parent, caption, el, hint) {
        const wrap = node("div", "", "mb-2");
        wrap.append(node("label", caption, "form-label fw-semibold fs-6"), el);
        if (hint) wrap.append(node("div", hint, "form-text"));
        parent.append(wrap);
        return el;
      }
      const name = control(
        column(),
        words.name,
        input(),
        label("Tên dễ nhận biết trong danh sách", "A recognizable name")
      );
      name.required = true;
      name.maxLength = 120;
      const cleanupTasks = [
        "backup_cleanup",
        "audit_cleanup",
        "analytics_cleanup",
        "email_cleanup",
        "system_log_cleanup"
      ];
      const task = select(["http", "backup", "backup_verify", "tmproxy", ...cleanupTasks], "http");
      const retentionTaskOption = node("option");
      retentionTaskOption.value = "retention_cleanup";
      task.append(retentionTaskOption);
      for (const opt of task.options)
        opt.textContent = {
          http: label("Gọi HTTP/HTTPS", "HTTP/HTTPS request"),
          backup_verify: label("Kiểm tra phục hồi backup", "Verify backup restore"),
          backup: label("Sao lưu dữ liệu", "Database backup"),
          tmproxy: label("Làm mới TMProxy", "Refresh TMProxy"),
          backup_cleanup: label("Xóa bản sao lưu cũ", "Delete old backups"),
          audit_cleanup: label("Xóa nhật ký quản trị cũ", "Delete old audit logs"),
          analytics_cleanup: label("Xóa nhật ký thống kê cũ", "Delete old analytics logs"),
          email_cleanup: label("Xóa lịch sử email cũ", "Delete old email history"),
          system_log_cleanup: label("Xóa log hệ thống cũ", "Delete old system logs"),
          retention_cleanup: label("Dọn dữ liệu retention lõi", "Core retention cleanup")
        }[opt.value];
      control(column(), label("Loại tác vụ", "Job type"), task);
      const httpSection = node("div", "", "card bg-light-primary border-0 my-7");
      const httpBody = node("div", "", "card-body p-5");
      httpSection.append(httpBody);
      form.append(httpSection);
      httpBody.append(node("h4", label("Yêu cầu HTTP/HTTPS", "HTTP/HTTPS request"), "fw-bold mb-4"));
      const httpGrid = node("div", "", "row g-4");
      httpBody.append(httpGrid);
      const methodCol = node("div", "", "col-md-3"),
        urlCol = node("div", "", "col-md-9");
      httpGrid.append(methodCol, urlCol);
      const method = select(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], "GET");
      control(methodCol, label("Phương thức", "Method"), method);
      const url = input();
      url.type = "url";
      url.placeholder = "https://example.com/endpoint";
      url.maxLength = 2048;
      control(
        urlCol,
        "URL (HTTP/HTTPS)",
        url,
        label("Hỗ trợ HTTP và HTTPS tới địa chỉ công khai", "Supports public HTTP and HTTPS destinations")
      );
      const advanced = document.createElement("details");
      advanced.className = "mt-3";
      advanced.append(
        node(
          "summary",
          label("Cài đặt HTTP nâng cao", "Advanced HTTP options"),
          "fw-semibold text-primary cursor-pointer"
        )
      );
      const advancedGrid = node("div", "", "row g-4 mt-1");
      advanced.append(advancedGrid);
      httpBody.append(advanced);
      const timeoutCol = node("div", "", "col-md-4"),
        redirectCol = node("div", "", "col-md-8");
      advancedGrid.append(timeoutCol, redirectCol);
      const timeout = input(10, "number");
      timeout.min = "1";
      timeout.max = "300";
      control(timeoutCol, label("Giới hạn (giây)", "Timeout (seconds)"), timeout);
      const redirect = input(false, "checkbox");
      redirect.className = "form-check-input";
      const redirectWrap = node("label", "", "form-check form-switch mt-md-9");
      redirectWrap.append(
        redirect,
        node("span", label("Xem 3xx là thành công", "Treat 3xx as success"), "form-check-label")
      );
      redirectCol.append(redirectWrap);
      const saveResponse = input(true, "checkbox");
      saveResponse.className = "form-check-input";
      const saveResponseCol = node("div", "", "col-12");
      const saveResponseWrap = node("label", "", "form-check form-switch");
      saveResponseWrap.append(
        saveResponse,
        node(
          "span",
          label(
            "Lưu phản hồi vào lịch sử (tối đa 1 MB; có thể chứa dữ liệu nhạy cảm)",
            "Save response in history (up to 1 MB; may contain sensitive data)"
          ),
          "form-check-label"
        )
      );
      saveResponseCol.append(saveResponseWrap);
      advancedGrid.append(saveResponseCol);
      const headersCol = node("div", "", "col-md-6"),
        bodyCol = node("div", "", "col-md-6");
      advancedGrid.append(headersCol, bodyCol);
      const headers = document.createElement("textarea");
      headers.className = "form-control font-monospace";
      headers.rows = 4;
      headers.placeholder = "Authorization: Bearer ...\nContent-Type: application/json";
      control(headersCol, label("Header (mỗi dòng: Tên: giá trị)", "Headers (one Name: value per line)"), headers);
      const bodyInput = document.createElement("textarea");
      bodyInput.className = "form-control font-monospace";
      bodyInput.rows = 4;
      bodyInput.maxLength = 8192;
      control(bodyCol, label("Nội dung gửi", "Request body"), bodyInput);

      const cleanupSection = node("div", "", "card bg-light-warning border-0 my-7 d-none");
      const cleanupBody = node("div", "", "card-body p-5");
      cleanupBody.append(
        node("h4", label("Chính sách lưu giữ", "Retention policy"), "fw-bold mb-4"),
        node(
          "div",
          label(
            "Tác vụ chỉ xóa dữ liệu cũ hơn số ngày này.",
            "Only data older than this number of days will be deleted."
          ),
          "text-muted fs-7 mb-4"
        )
      );
      const cleanupDays = input(30, "number");
      cleanupDays.className = "form-control";
      cleanupDays.min = "1";
      cleanupDays.max = "3650";
      const cleanupDaysWrap = node("div", "", "mw-300px");
      control(cleanupDaysWrap, label("Lưu giữ (ngày)", "Retention days"), cleanupDays);
      cleanupBody.append(cleanupDaysWrap);
      cleanupSection.append(cleanupBody);
      form.append(cleanupSection);

      form.append(node("h4", label("Lịch chạy", "Schedule"), "fw-bold mb-4"));
      const scheduleGrid = node("div", "", "row g-4");
      form.append(scheduleGrid);
      const scheduleCol = cls => {
        const col = node("div", "", cls);
        scheduleGrid.append(col);
        return col;
      };
      const scheduleType = select(["interval", "daily", "weekly", "monthly"], "daily");
      for (const opt of scheduleType.options)
        opt.textContent = {
          interval: label("Theo khoảng thời gian", "Interval"),
          daily: label("Hằng ngày", "Daily"),
          weekly: label("Hằng tuần", "Weekly"),
          monthly: label("Hằng tháng", "Monthly")
        }[opt.value];
      control(scheduleCol("col-md-4"), label("Tần suất", "Frequency"), scheduleType);
      const timezone = document.createElement("select");
      timezone.className = "form-select form-select-sm";
      const zones = [
        "UTC",
        "Asia/Ho_Chi_Minh",
        "Asia/Bangkok",
        "Asia/Singapore",
        "Asia/Tokyo",
        "Europe/London",
        "Europe/Berlin",
        "America/New_York",
        "America/Los_Angeles"
      ];
      for (const zone of [
        ...new Set([...zones, ...(Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [])])
      ]) {
        const opt = node("option", zone);
        opt.value = zone;
        timezone.append(opt);
      }
      timezone.value = "Asia/Ho_Chi_Minh";
      const timezoneWrap = scheduleCol("col-md-4");
      control(timezoneWrap, label("Múi giờ", "Time zone"), timezone);
      const dailyTime = input("03:00", "time");
      dailyTime.required = true;
      const timeWrap = scheduleCol("col-md-4");
      control(timeWrap, label("Giờ chạy", "Run at"), dailyTime);
      const interval = input(60, "number");
      interval.min = "5";
      interval.max = "31536000";
      interval.step = "1";
      const intervalWrap = scheduleCol("col-md-4 d-none");
      control(intervalWrap, label("Mỗi (giây)", "Every (seconds)"), interval);
      const weekdaysWrap = scheduleCol("col-12 d-none");
      weekdaysWrap.append(node("div", label("Ngày trong tuần", "Days of week"), "form-label fw-semibold"));
      const weekdays = [
        label("CN", "Sun"),
        label("T2", "Mon"),
        label("T3", "Tue"),
        label("T4", "Wed"),
        label("T5", "Thu"),
        label("T6", "Fri")
      ].map((day, index) => {
        const item = node("label", "", "btn btn-sm btn-outline btn-outline-primary me-2 mb-2");
        const check = input(index === 1, "checkbox");
        check.className = "form-check-input me-2";
        item.append(check, node("span", day));
        weekdaysWrap.append(item);
        return check;
      });
      const monthWrap = scheduleCol("col-12 d-none");
      monthWrap.append(node("div", label("Ngày trong tháng", "Days of month"), "form-label fw-semibold"));
      const monthDays = Array.from({ length: 31 }, (_, index) => {
        const item = node("label", "", "btn btn-sm btn-outline btn-outline-primary me-2 mb-2");
        const check = input(index === 0, "checkbox");
        check.className = "form-check-input me-2";
        item.append(check, node("span", index + 1));
        monthWrap.append(item);
        return check;
      });
      const expiry = input("", "datetime-local");
      control(scheduleCol("col-md-6"), label("Dừng sau (tùy chọn)", "Stop after (optional)"), expiry);
      const enabled = input(true, "checkbox");
      enabled.className = "form-check-input";
      const enabledCol = scheduleCol("col-md-6 d-flex align-items-end pb-3");
      const enabledLabel = node("label", "", "form-check form-switch");
      enabledLabel.append(
        enabled,
        node("span", label("Kích hoạt tác vụ", "Enable job"), "form-check-label fw-semibold")
      );
      enabledCol.append(enabledLabel);
      const previewBox = node("div", "", "card bg-light-info border-0 mt-6");
      const previewBody = node("div", "", "card-body p-5");
      previewBox.append(previewBody);
      const previewHeading = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-3");
      previewHeading.append(icon("time", label("5 lần chạy sắp tới", "Next 5 runs")));
      const previewButton = button(label("Xem lịch", "Preview"), () => refreshPreview(), "btn btn-sm btn-light-info");
      previewHeading.append(previewButton);
      const previewItems = node(
        "div",
        label("Chọn lịch và xem trước", "Select a schedule to preview"),
        "text-muted small"
      );
      previewBody.append(previewHeading, previewItems);
      form.append(previewBox);
      const actions = node("div", "", "d-flex flex-wrap gap-3 mt-7");
      actions.dataset.cronFormActions = "1";
      const save = node("button", words.create, "btn btn-primary");
      save.type = "submit";
      const cancel = button(words.cancel, () => resetForm(), "btn btn-light");
      actions.append(save, cancel);
      form.append(actions);
      let editingId = null;
      function updateFields() {
        httpSection.classList.toggle("d-none", task.value !== "http");
        url.required = task.value === "http";
        cleanupSection.classList.toggle("d-none", !cleanupTasks.includes(task.value));
        const isInterval = scheduleType.value === "interval";
        intervalWrap.classList.toggle("d-none", !isInterval);
        timeWrap.classList.toggle("d-none", isInterval);
        timezoneWrap.classList.toggle("d-none", isInterval);
        dailyTime.required = !isInterval;
        weekdaysWrap.classList.toggle("d-none", scheduleType.value !== "weekly");
        monthWrap.classList.toggle("d-none", scheduleType.value !== "monthly");
        bodyInput.disabled = method.value === "GET" || method.value === "HEAD";
      }
      function scheduleValue() {
        return {
          type: scheduleType.value,
          timezone: timezone.value,
          time: dailyTime.value || "03:00",
          intervalSeconds: Number(interval.value),
          weekdays: weekdays.flatMap((el, i) => (el.checked ? [i] : [])),
          monthDays: monthDays.flatMap((el, i) => (el.checked ? [i + 1] : [])),
          expiresAt: expiry.value ? new Date(expiry.value).toISOString() : null
        };
      }
      async function refreshPreview() {
        try {
          const data = await request("/api/admin/cron/preview", {
            method: "POST",
            body: { schedule: scheduleValue() }
          });
          previewItems.replaceChildren();
          if (!data.times.length)
            previewItems.append(node("span", label("Không có lần chạy trước hạn dừng", "No runs before expiration")));
          for (const time of data.times)
            previewItems.append(
              node(
                "span",
                formatted(time) +
                  " · " +
                  (scheduleType.value === "interval" ? label("theo khoảng", "interval") : timezone.value),
                "badge badge-light-primary me-2 mb-2 fs-7"
              )
            );
        } catch (error) {
          App.toast(error.message || words.failed, true);
        }
      }
      function resetForm() {
        editingId = null;
        form.reset();
        name.value = "";
        task.value = "http";
        scheduleType.value = "daily";
        timezone.value = "Asia/Ho_Chi_Minh";
        dailyTime.value = "03:00";
        interval.value = "60";
        expiry.value = "";
        enabled.checked = true;
        redirect.checked = false;
        saveResponse.checked = true;
        cleanupDays.value = "30";
        weekdays.forEach((el, i) => {
          el.checked = i === 1;
        });
        monthDays.forEach((el, i) => {
          el.checked = i === 0;
        });
        formTitle.textContent = label("Tạo tác vụ", "Create job");
        save.textContent = words.create;
        previewItems.textContent = label("Chọn lịch và xem trước", "Select a schedule to preview");
        updateFields();
      }
      function editJob(job) {
        editingId = job._id;
        name.value = job.name;
        task.value = job.task;
        enabled.checked = job.enabled;
        scheduleType.value = job.schedule?.type || "daily";
        if (![...timezone.options].some(opt => opt.value === job.schedule?.timezone)) {
          const opt = node("option", job.schedule?.timezone || "UTC");
          opt.value = job.schedule?.timezone || "UTC";
          timezone.append(opt);
        }
        timezone.value = job.schedule?.timezone || "UTC";
        dailyTime.value = job.schedule?.time || "03:00";
        interval.value = String(
          job.schedule?.intervalSeconds ?? Math.max(5, Math.round(Number(job.schedule?.intervalMinutes || 1) * 60))
        );
        const expiryDate = job.schedule?.expiresAt ? new Date(job.schedule.expiresAt) : null;
        expiry.value =
          expiryDate && !Number.isNaN(expiryDate.getTime())
            ? new Date(expiryDate.getTime() - expiryDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
            : "";
        weekdays.forEach((el, i) => {
          el.checked = (job.schedule?.weekdays || []).includes(i);
        });
        monthDays.forEach((el, i) => {
          el.checked = (job.schedule?.monthDays || []).includes(i + 1);
        });
        method.value = job.request?.method || "GET";
        url.value = job.request?.url || "";
        timeout.value = job.request?.timeoutSeconds || 10;
        redirect.checked = job.request?.redirectSuccess === true;
        saveResponse.checked = job.request?.saveResponse === true;
        headers.value = Object.entries(job.request?.headers || {})
          .map(([key, value]) => key + ": " + value)
          .join("\n");
        bodyInput.value = job.request?.body || "";
        advanced.open = Boolean(headers.value || bodyInput.value);
        cleanupDays.value = String(job.cleanup?.retentionDays || (job.task === "backup_cleanup" ? 30 : 90));
        formTitle.textContent = label("Chỉnh sửa tác vụ", "Edit job") + " · " + job.name;
        save.textContent = words.save;
        updateFields();
        refreshPreview();
        formCard.scrollIntoView({ behavior: "smooth", block: "start" });
        name.focus({ preventScroll: true });
      }
      task.addEventListener("change", updateFields);
      scheduleType.addEventListener("change", () => {
        updateFields();
        refreshPreview();
      });
      method.addEventListener("change", updateFields);
      for (const el of [timezone, dailyTime, interval, expiry, ...weekdays, ...monthDays])
        el.addEventListener("change", refreshPreview);
      resetForm();
      form.addEventListener("submit", event => {
        event.preventDefault();
        perform(
          async () => {
            const headerValues = {};
            for (const line of headers.value.split("\n")) {
              if (!line.trim()) continue;
              const at = line.indexOf(":");
              if (at < 1) throw new Error(label("Header phải có dạng Tên: giá trị", "Use Name: value for headers"));
              const key = line.slice(0, at).trim();
              if (Object.prototype.hasOwnProperty.call(headerValues, key))
                throw new Error(label("Header bị trùng", "Duplicate header"));
              headerValues[key] = line.slice(at + 1).trim();
            }
            const payload = {
              name: name.value.trim(),
              task: task.value,
              enabled: enabled.checked,
              schedule: scheduleValue()
            };
            if (task.value === "http")
              payload.request = {
                url: url.value.trim(),
                method: method.value,
                timeoutSeconds: Number(timeout.value),
                headers: headerValues,
                body: bodyInput.disabled ? "" : bodyInput.value,
                redirectSuccess: redirect.checked,
                saveResponse: saveResponse.checked
              };
            if (cleanupTasks.includes(task.value)) payload.cleanup = { retentionDays: Number(cleanupDays.value) };
            await request("/api/admin/cron" + (editingId ? "/" + encodeURIComponent(editingId) : ""), {
              method: editingId ? "PATCH" : "POST",
              body: payload
            });
            await cron();
          },
          editingId ? words.saved : words.created,
          () => panel.querySelector("[data-cron-form-actions]")
        );
      });
      const listCard = node("div", "", "card border border-gray-200 shadow-sm");
      const listHead = node("div", "", "card-header border-0 pt-6");
      listHead.append(node("h3", label("Danh sách tác vụ", "Scheduled jobs"), "card-title fw-bold"));
      listCard.append(listHead);
      const listBody = node("div", "", "card-body pt-0");
      listCard.append(listBody);
      panel.append(listCard);
      const wrap = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-dashed align-middle gy-5");
      const thead = node("thead");
      const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
      [words.name, label("Lịch", "Schedule"), words.next, words.status, words.actions].forEach(text =>
        tr.append(node("th", text))
      );
      thead.append(tr);
      t.append(thead);
      const body = node("tbody");
      t.append(body);
      wrap.append(t);
      listBody.append(wrap);
      async function showHistory(job, row) {
        const existing =
          row.nextElementSibling?.dataset?.cronHistory === String(job._id) ? row.nextElementSibling : null;
        if (existing) {
          existing.remove();
          return;
        }
        const historyRow = document.createElement("tr");
        historyRow.dataset.cronHistory = String(job._id);
        const historyCell = document.createElement("td");
        historyCell.colSpan = 5;
        historyRow.append(historyCell);
        const card = node("div", "", "card bg-light border-0 my-2");
        const cardBody = node("div", "", "card-body p-4");
        cardBody.append(node("h4", words.history + " · " + job.name, "fw-bold mb-3"));
        card.append(cardBody);
        historyCell.append(card);
        row.after(historyRow);
        try {
          const runs = await request("/api/admin/cron/" + encodeURIComponent(job._id) + "/runs?limit=25");
          if (!runs.length) {
            cardBody.append(node("div", words.empty, "text-muted"));
            return;
          }
          const wrap = node("div", "", "table-responsive");
          const historyTable = node("table", "", "table table-sm table-row-dashed align-middle mb-0");
          const head = node("thead");
          const headerRow = node("tr", "", "text-muted fs-7 text-uppercase");
          [words.time, words.status, "HTTP", label("Thời lượng", "Duration"), words.response].forEach(value =>
            headerRow.append(node("th", value))
          );
          head.append(headerRow);
          historyTable.append(head);
          const historyBody = node("tbody");
          historyTable.append(historyBody);
          wrap.append(historyTable);
          cardBody.append(wrap);
          for (const run of runs) {
            const item = node("tr");
            cell(item, formatted(run.finishedAt || run.createdAt));
            const state = node(
              "span",
              run.status === "success" ? label("Thành công", "Success") : label("Thất bại", "Failed"),
              "badge badge-light-" + (run.status === "success" ? "success" : "danger")
            );
            cell(item, state);
            cell(item, run.httpStatus || "—");
            cell(item, run.durationMs == null ? "—" : run.durationMs + " ms");
            const details = node("div", "", "mw-400px");
            if (run.message)
              details.append(node("div", run.message, run.status === "failed" ? "text-danger" : "text-muted"));
            if (run.response) {
              const pre = node("pre", run.response, "bg-light-primary p-3 rounded mt-2 mb-0 text-wrap");
              pre.style.maxHeight = "180px";
              pre.style.overflow = "auto";
              details.append(pre);
            }
            cell(item, details);
            historyBody.append(item);
          }
        } catch (error) {
          App.toast(error.message || words.failed, true);
        }
      }
      const items = await request("/api/admin/cron");
      for (const job of items) {
        const row = node("tr");
        const info = node("div");
        const taskLabel =
          job.task === "http"
            ? "HTTP(S) · " + (job.request?.method || "GET")
            : job.task === "tmproxy"
              ? label("Làm mới TMProxy", "TMProxy refresh")
              : job.task === "backup_cleanup"
                ? label("Dọn backup", "Backup cleanup") + " · " + (job.cleanup?.retentionDays || 30) + "d"
                : job.task === "audit_cleanup"
                  ? label("Dọn audit", "Audit cleanup") + " · " + (job.cleanup?.retentionDays || 90) + "d"
                  : job.task === "analytics_cleanup"
                    ? label("Dọn analytics", "Analytics cleanup") + " · " + (job.cleanup?.retentionDays || 90) + "d"
                    : job.task === "email_cleanup"
                      ? label("Dọn email", "Email cleanup") + " · " + (job.cleanup?.retentionDays || 90) + "d"
                      : job.task === "system_log_cleanup"
                        ? label("Dọn log hệ thống", "System log cleanup") +
                          " · " +
                          (job.cleanup?.retentionDays || 90) +
                          "d"
                        : job.task === "retention_cleanup"
                          ? label("Dọn retention lõi", "Core retention cleanup")
                          : label("Sao lưu dữ liệu", "Backup");
        info.append(
          node("div", job.name, "fw-bold text-gray-900"),
          node("span", taskLabel, "badge badge-light-primary mt-1")
        );
        cell(row, info);
        const scheduleName =
          {
            interval:
              label("Mỗi", "Every") +
              " " +
              (job.schedule?.intervalSeconds ??
                Math.max(5, Math.round(Number(job.schedule?.intervalMinutes || 1) * 60))) +
              " " +
              label("giây", "sec"),
            daily: label("Hằng ngày", "Daily"),
            weekly: label("Hằng tuần", "Weekly"),
            monthly: label("Hằng tháng", "Monthly")
          }[job.schedule?.type] || "";
        const scheduleInfo = node("div");
        scheduleInfo.append(
          node("div", scheduleName, "fw-semibold"),
          node(
            "small",
            job.schedule?.type === "interval"
              ? ""
              : (job.schedule?.time || "") + " · " + (job.schedule?.timezone || "UTC"),
            "text-muted"
          )
        );
        cell(row, scheduleInfo);
        cell(row, job.enabled ? formatted(job.nextRunAt) : label("Đã tắt", "Disabled"));
        const status = node(
          "span",
          {
            idle: label("Chưa chạy", "Idle"),
            running: label("Đang chạy", "Running"),
            success: label("Thành công", "Success"),
            failed: label("Thất bại", "Failed")
          }[job.lastStatus] || job.lastStatus,
          "badge badge-light-" +
            { success: "success", failed: "danger", running: "warning", idle: "secondary" }[job.lastStatus]
        );
        const statusBox = node("div");
        statusBox.append(status);
        if (job.lastRunAt)
          statusBox.append(
            node(
              "div",
              formatted(job.lastRunAt) + (job.lastHttpStatus ? " · HTTP " + job.lastHttpStatus : ""),
              "text-muted fs-8 mt-1"
            )
          );
        if (job.lastMessage && job.lastStatus === "failed")
          statusBox.append(node("small", job.lastMessage, "text-danger d-block text-break"));
        cell(row, statusBox);
        let actions;
        actions = App.actionMenu(
          [
            { label: words.edit, action: () => editJob(job) },
            {
              label: job.enabled ? words.disable : words.enable,
              action: () =>
                perform(
                  async () => {
                    await request("/api/admin/cron/" + job._id, {
                      method: "PATCH",
                      body: { enabled: !job.enabled }
                    });
                    await cron();
                  },
                  words.saved,
                  () => panel.querySelector("[data-cron-form-actions]")
                )
            },
            {
              label: words.run,
              action: () =>
                perform(
                  async () => {
                    const result = await request("/api/admin/cron/" + job._id + "/run", { method: "POST" });
                    if (result.lastStatus === "failed") throw new Error(result.lastMessage || words.failed);
                    await cron();
                  },
                  words.saved,
                  () => panel.querySelector("[data-cron-form-actions]")
                )
            },
            { label: words.history, action: () => showHistory(job, row) },
            { divider: true },
            {
              label: words.remove,
              danger: true,
              action: async () => {
                if (!(await App.confirm(words.confirm))) return;
                perform(
                  async () => {
                    await request("/api/admin/cron/" + job._id, { method: "DELETE" });
                    row.classList.add("opacity-50");
                    setTimeout(() => row.remove(), 900);
                  },
                  words.removed,
                  actions
                );
              }
            }
          ],
          { label: words.actions }
        );
        cell(row, actions);
        body.append(row);
      }
      empty(body);
    }
    async function site() {
      const label = (viText, enText) => (vi ? viText : enText);
      panel.replaceChildren();

      const [data, codeData, smtpData, siteCronJobs, emailTemplates] = await Promise.all([
        request("/api/admin/site-settings"),
        hasGrant("layout.read") ? request("/api/admin/site-code") : {},
        hasGrant("email.read") ? request("/api/admin/smtp") : {},
        hasGrant("cron.read") ? request("/api/admin/cron") : [],
        hasGrant("email.read") ? request("/api/admin/email-templates") : {}
      ]);

      const header = node("div", "", "mb-6");
      header.append(
        node("h2", label("Cài đặt website", "Site settings"), "fs-2 fw-bold mb-1"),
        node(
          "p",
          label("Mỗi tab có nút lưu và thông báo kết quả riêng.", "Each tab has its own save action and result alert."),
          "text-muted mb-0"
        )
      );
      panel.append(header);

      const localAlert = () => node("div", "", "alert d-none mb-5");
      const showLocal = (host, value, error = false) => {
        App.toast(value || (error ? words.failed : words.saved), error);
      };
      const clearLocal = host => {
        host.textContent = "";
        host.className = "alert d-none mb-5";
      };

      const nav = node("div", "", "mb-6 overflow-hidden");
      const navTabs = node(
        "div",
        "",
        "nav nav-pills bg-light rounded-3 p-1 flex-nowrap overflow-auto gap-1 admin-settings-tabs"
      );

      nav.append(navTabs);
      panel.append(nav);

      const panes = node("div");
      panel.append(panes);

      const tabs = {};
      const addTab = (key, titleText) => {
        const tabButton = button(
          titleText,
          () => activateTab(key),
          "nav-link btn btn-sm btn-color-gray-600 btn-active-primary px-3 py-2 text-nowrap"
        );
        tabButton.dataset.siteSettingsTab = key;
        navTabs.append(tabButton);

        const pane = node("div", "", "d-none");
        pane.dataset.siteSettingsPane = key;
        panes.append(pane);
        tabs[key] = { button: tabButton, pane };
        return pane;
      };

      const basicPane = addTab("basic", label("Cơ bản", "General"));
      const loginPane = addTab("login", label("Đăng nhập và CAPTCHA", "Sign-in and CAPTCHA"));
      window.renderLoginMethodsSettings(loginPane, data.loginMethods, vi, hasGrant("settings.write"));
      const announcementPane = addTab("announcement", label("Thông báo", "Announcement"));
      const smtpPane = addTab("smtp", "SMTP");
      const emailPane = addTab("email", label("Mẫu email", "Email templates"));
      const automationPane = addTab("automation", label("Tự động", "Automation"));
      const cssPane = addTab("css", "CSS");
      const jsPane = addTab("js", "JS");

      for (const key of ["smtp", "email", "automation", "css", "js"]) {
        const grant = ["css", "js"].includes(key) ? "layout.read" : key === "automation" ? "cron.read" : "email.read";
        tabs[key].button.hidden = !hasGrant(grant);
      }

      function activateTab(key) {
        for (const [name, item] of Object.entries(tabs)) {
          const active = name === key;
          item.button.classList.toggle("active", active);
          item.button.setAttribute("aria-selected", String(active));
          item.pane.classList.toggle("d-none", !active);
        }
      }

      // General settings tab.
      const basicForm = document.createElement("form");
      const basicCard = node("div", "", "card border border-gray-200 shadow-sm");
      const basicHead = node("div", "", "card-header border-0 pt-6");
      basicHead.append(node("h3", label("Thông tin website", "Website details"), "card-title fw-bold"));
      const basicBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const basicGrid = node("div", "", "row g-6");

      const addBasicControl = (caption, control, cls = "col-md-6", hint = "") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        if (hint) col.append(node("div", hint, "form-text"));
        basicGrid.append(col);
        return control;
      };

      const appName = input(data.appName || "");
      appName.className = "form-control";
      appName.maxLength = 120;
      appName.required = true;
      addBasicControl(label("Tên ứng dụng", "Application name"), appName);

      const availableLanguages = await request("/api/system/languages");
      const language = select(
        availableLanguages.map(item => item.code),
        data.language || "vi"
      );
      language.className = "form-select";
      for (const option of language.options)
        option.textContent = availableLanguages.find(item => item.code === option.value)?.name || option.value;
      addBasicControl(label("Ngôn ngữ mặc định", "Default language"), language);

      const description = document.createElement("textarea");
      description.className = "form-control";
      description.rows = 4;
      description.maxLength = 500;
      description.value = data.description || "";
      addBasicControl(label("Mô tả website", "Site description"), description, "col-12");

      const theme = select(["system", "light", "dark"], data.theme || "system");
      theme.className = "form-select";
      for (const option of theme.options) {
        option.textContent = {
          system: label("Theo hệ thống", "System"),
          light: label("Sáng", "Light"),
          dark: label("Tối", "Dark")
        }[option.value];
      }
      addBasicControl(label("Giao diện mặc định", "Default theme"), theme);

      const maintenanceCol = node("div", "", "col-md-6");
      maintenanceCol.append(
        node("label", label("Chế độ bảo trì", "Maintenance mode"), "form-label fw-semibold d-block")
      );
      const maintenanceWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const maintenance = document.createElement("input");
      maintenance.type = "checkbox";
      maintenance.className = "form-check-input";
      maintenance.checked = data.maintenance === true;
      maintenanceWrap.append(
        maintenance,
        node("span", label("Bật bảo trì", "Enable maintenance"), "form-check-label fw-semibold")
      );
      maintenanceCol.append(
        maintenanceWrap,
        node(
          "div",
          label(
            "Khi bật, user/guest chỉ thấy trang bảo trì; admin đã đăng nhập vẫn hoạt động bình thường.",
            "When enabled, users/guests only see maintenance; signed-in admins continue normally."
          ),
          "form-text"
        )
      );
      basicGrid.append(maintenanceCol);

      const emailVerificationCol = node("div", "", "col-md-6");
      emailVerificationCol.append(
        node("label", label("Xác minh tài khoản mới", "New account verification"), "form-label fw-semibold d-block")
      );
      const emailVerificationWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const requireEmailVerification = document.createElement("input");
      requireEmailVerification.type = "checkbox";
      requireEmailVerification.className = "form-check-input";
      requireEmailVerification.checked = data.requireEmailVerification === true;
      emailVerificationWrap.append(
        requireEmailVerification,
        node(
          "span",
          label("Yêu cầu xác minh email khi tạo tài khoản", "Require email verification for new accounts"),
          "form-check-label fw-semibold"
        )
      );
      emailVerificationCol.append(
        emailVerificationWrap,
        node(
          "div",
          label(
            "Chỉ áp dụng cho tài khoản tạo mới khi tùy chọn này đang bật. Cần cấu hình SMTP để gửi liên kết xác minh.",
            "Only applies to accounts created while this option is enabled. SMTP must be configured to send the verification link."
          ),
          "form-text"
        )
      );
      basicGrid.append(emailVerificationCol);
      const sessionsCol = node("div", "", "col-md-6");
      const sessionsWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const singleLoginSession = document.createElement("input");
      singleLoginSession.type = "checkbox";
      singleLoginSession.className = "form-check-input";
      singleLoginSession.dataset.singleLoginSession = "1";
      singleLoginSession.checked = data.singleLoginSession !== false;
      sessionsWrap.append(
        singleLoginSession,
        node(
          "span",
          label("Chỉ một phiên đăng nhập duy nhất", "Only one active login session"),
          "form-check-label fw-semibold"
        )
      );
      sessionsCol.append(
        sessionsWrap,
        node(
          "div",
          label(
            "Bật: giữ phiên còn hiệu lực mới nhất, đăng xuất các phiên cũ. Tắt: cho phép nhiều phiên và user tự đăng xuất từng phiên tại Bảo mật.",
            "On: keep the latest valid session and sign out older sessions. Off: allow multiple sessions; users can sign out individual sessions in Security."
          ),
          "form-text"
        )
      );
      basicGrid.append(sessionsCol);

      const logoCol = node("div", "", "col-12");
      logoCol.append(node("label", "Logo", "form-label fw-semibold d-block"));
      const logoBox = node("div", "", "d-flex flex-wrap align-items-center gap-5");
      const logoPreviewWrap = node("div", "", "symbol symbol-100px bg-light rounded p-3");
      const logoPreview = document.createElement("img");
      logoPreview.src = data.logo || "/media/logos/logo-2.svg";
      logoPreview.alt = "Logo";
      logoPreview.className = "mw-100 mh-100px object-fit-contain";
      logoPreviewWrap.append(logoPreview);
      const logoActions = node("div", "", "d-flex flex-column gap-2");
      const logoInput = document.createElement("input");
      logoInput.type = "file";
      logoInput.accept = "image/jpeg,image/png,image/webp";
      logoInput.className = "d-none";
      const chooseLogo = button(
        label("Chọn logo mới", "Choose new logo"),
        () => logoInput.click(),
        "btn btn-light-primary"
      );
      logoActions.append(
        chooseLogo,
        node("span", label("JPEG, PNG hoặc WebP · tối đa 2 MB", "JPEG, PNG or WebP · max 2 MB"), "text-muted fs-8")
      );
      logoBox.append(logoPreviewWrap, logoActions, logoInput);
      logoCol.append(logoBox);
      basicGrid.append(logoCol);

      const faviconCol = node("div", "", "col-12");
      faviconCol.append(node("label", "Favicon", "form-label fw-semibold d-block"));
      const faviconBox = node("div", "", "d-flex flex-wrap align-items-center gap-5");
      const faviconPreviewWrap = node("div", "", "symbol symbol-64px bg-light rounded p-2");
      const faviconPreview = document.createElement("img");
      faviconPreview.src = data.favicon || "/media/logos/favicon.ico";
      faviconPreview.alt = "Favicon";
      faviconPreview.className = "mw-100 mh-50px object-fit-contain";
      faviconPreviewWrap.append(faviconPreview);
      const faviconActions = node("div", "", "d-flex flex-column gap-2");
      const faviconInput = document.createElement("input");
      faviconInput.type = "file";
      faviconInput.accept = ".ico,image/x-icon,image/vnd.microsoft.icon";
      faviconInput.className = "d-none";
      const chooseFavicon = button(
        label("Chọn favicon.ico mới", "Choose new favicon.ico"),
        () => faviconInput.click(),
        "btn btn-light-primary"
      );
      faviconActions.append(
        chooseFavicon,
        node("span", label("ICO · tối đa 512 KB", "ICO · max 512 KB"), "text-muted fs-8")
      );
      faviconBox.append(faviconPreviewWrap, faviconActions, faviconInput);
      faviconCol.append(faviconBox);
      basicGrid.append(faviconCol);

      const maintenanceNotice = node("div", "", "alert alert-warning d-flex align-items-center mt-6");
      maintenanceNotice.classList.toggle("d-none", !maintenance.checked);
      maintenanceNotice.append(
        node("i", "", "ki-duotone ki-shield-tick fs-2x me-4"),
        node(
          "div",
          label(
            "Lối đăng nhập quản trị khi bảo trì: /login?admin=1",
            "Admin sign-in path during maintenance: /login?admin=1"
          ),
          "fw-semibold"
        )
      );
      maintenance.addEventListener("change", () => maintenanceNotice.classList.toggle("d-none", !maintenance.checked));

      const basicAlert = localAlert();
      basicAlert.dataset.siteSettingsAlert = "basic";

      logoInput.addEventListener("change", () => {
        const file = logoInput.files?.[0];
        if (!file) return;
        clearLocal(basicAlert);
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
          showLocal(
            basicAlert,
            label("Logo không hợp lệ hoặc vượt quá 2 MB.", "Invalid logo or file exceeds 2 MB."),
            true
          );
          logoInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", async () => {
          chooseLogo.disabled = true;
          try {
            const updated = await request("/api/admin/site-settings/logo", {
              method: "POST",
              body: { data: reader.result }
            });
            logoPreview.src = updated.logo;
            showLocal(basicAlert, label("Đã cập nhật logo.", "Logo updated."));
          } catch (error) {
            showLocal(basicAlert, error.message || words.failed, true);
          } finally {
            chooseLogo.disabled = false;
            logoInput.value = "";
          }
        });
        reader.readAsDataURL(file);
      });

      const pwaPng = (file, size) =>
        new Promise((resolve, reject) => {
          const objectUrl = URL.createObjectURL(file);
          const image = new Image();
          image.onload = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = size;
              canvas.height = size;
              const context = canvas.getContext("2d");
              const padding = Math.round(size * 0.125);
              const available = size - padding * 2;
              const scale = Math.min(available / image.naturalWidth, available / image.naturalHeight);
              const width = Math.max(1, Math.round(image.naturalWidth * scale));
              const height = Math.max(1, Math.round(image.naturalHeight * scale));
              context.clearRect(0, 0, size, size);
              context.drawImage(image, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
              resolve(canvas.toDataURL("image/png"));
            } catch (error) {
              reject(error);
            } finally {
              URL.revokeObjectURL(objectUrl);
            }
          };
          image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error(label("Không thể đọc favicon.ico.", "Unable to decode favicon.ico.")));
          };
          image.src = objectUrl;
        });

      faviconInput.addEventListener("change", () => {
        const file = faviconInput.files?.[0];
        if (!file) return;
        clearLocal(basicAlert);
        if (!file.name.toLowerCase().endsWith(".ico") || file.size > 512 * 1024) {
          showLocal(
            basicAlert,
            label("Favicon phải là file .ico và không vượt quá 512 KB.", "Favicon must be an .ico file up to 512 KB."),
            true
          );
          faviconInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", async () => {
          chooseFavicon.disabled = true;
          try {
            const [icon192, icon512, appleIcon] = await Promise.all([
              pwaPng(file, 192),
              pwaPng(file, 512),
              pwaPng(file, 180)
            ]);
            const updated = await request("/api/admin/site-settings/favicon", {
              method: "POST",
              body: {
                data: reader.result,
                pwa: { icon192, icon512, appleIcon }
              }
            });
            const version = updated.pwa?.version || Date.now();
            const url = updated.favicon + "?v=" + version;
            faviconPreview.src = url;
            for (const icon of document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]')) {
              icon.href = url;
            }
            const apple = document.querySelector('link[rel="apple-touch-icon"]');
            if (apple) apple.href = "/pwa/apple-touch-icon.png?v=" + version;
            const manifest = document.querySelector('link[rel="manifest"]');
            if (manifest) manifest.href = "/manifest.webmanifest?v=" + version;
            navigator.serviceWorker
              ?.getRegistration?.()
              .then(registration => registration?.update())
              .catch(() => {});
            showLocal(basicAlert, label("Đã cập nhật favicon và icon PWA.", "Favicon and PWA icons updated."));
          } catch (error) {
            showLocal(basicAlert, error.message || words.failed, true);
          } finally {
            chooseFavicon.disabled = false;
            faviconInput.value = "";
          }
        });
        reader.readAsDataURL(file);
      });

      const basicActions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
      const saveBasic = node("button", words.save, "btn btn-primary");
      saveBasic.type = "submit";
      saveBasic.dataset.siteSettingsSave = "basic";
      basicActions.append(saveBasic);

      basicForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(basicAlert);
        saveBasic.disabled = true;
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              appName: appName.value.trim(),
              description: description.value.trim(),
              theme: theme.value,
              language: language.value,
              maintenance: maintenance.checked,
              requireEmailVerification: requireEmailVerification.checked,
              singleLoginSession: singleLoginSession.checked
            }
          });
          showLocal(basicAlert, label("Đã lưu cài đặt cơ bản.", "General settings saved."));
        } catch (error) {
          showLocal(basicAlert, error.message || words.failed, true);
        } finally {
          saveBasic.disabled = false;
        }
      });

      basicBody.append(basicGrid, maintenanceNotice, basicAlert, basicActions);
      basicCard.append(basicHead, basicBody);
      basicForm.append(basicCard);
      basicPane.append(basicForm);

      // Visitor announcement tab.
      const announcementForm = document.createElement("form");
      const announcementCard = node("div", "", "card border border-gray-200 shadow-sm");
      const announcementHead = node("div", "", "card-header border-0 pt-6");
      const announcementTitleBox = node("div", "", "card-title flex-column align-items-start");
      announcementTitleBox.append(
        node("h3", label("Thông báo khách truy cập", "Visitor announcement"), "fw-bold mb-1"),
        node(
          "span",
          label(
            "Hiển thị bằng modal AJAX và cho phép khách ẩn trong 1 hoặc 3 ngày.",
            "Loaded as an AJAX modal and can be hidden for 1 or 3 days."
          ),
          "text-muted fs-7"
        )
      );
      announcementHead.append(announcementTitleBox);
      const announcementBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const announcementGrid = node("div", "", "row g-6");

      const announcementEnabled = document.createElement("input");
      announcementEnabled.type = "checkbox";
      announcementEnabled.className = "form-check-input";
      announcementEnabled.checked = data.announcement?.enabled === true;
      const announcementSwitch = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      announcementSwitch.append(
        announcementEnabled,
        node("span", label("Bật thông báo", "Enable announcement"), "form-check-label fw-semibold")
      );
      const announcementSwitchCol = node("div", "", "col-12");
      announcementSwitchCol.append(announcementSwitch);
      announcementGrid.append(announcementSwitchCol);

      const announcementTitle = input(data.announcement?.title || "");
      announcementTitle.className = "form-control";
      announcementTitle.maxLength = 160;
      const titleCol = node("div", "", "col-12");
      titleCol.append(node("label", label("Tiêu đề", "Title"), "form-label fw-semibold"), announcementTitle);
      announcementGrid.append(titleCol);

      const announcementContent = document.createElement("textarea");
      announcementContent.className = "form-control";
      announcementContent.rows = 6;
      announcementContent.maxLength = 5000;
      announcementContent.value = data.announcement?.content || "";
      const contentCol = node("div", "", "col-12");
      contentCol.append(
        node("label", label("Nội dung", "Content"), "form-label fw-semibold"),
        announcementContent,
        node(
          "div",
          label(
            "Nội dung được hiển thị dạng văn bản an toàn và giữ nguyên xuống dòng.",
            "Content is rendered as safe text and preserves line breaks."
          ),
          "form-text"
        )
      );
      announcementGrid.append(contentCol);

      const announcementAlert = localAlert();
      announcementAlert.dataset.siteSettingsAlert = "announcement";
      const announcementActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const previewAnnouncement = button(
        label("Xem thử modal", "Preview modal"),
        async () => {
          clearLocal(announcementAlert);
          previewAnnouncement.disabled = true;
          try {
            await App.loadModal("site", "announcement", {
              preview: true,
              title: announcementTitle.value.trim(),
              content: announcementContent.value.trim()
            });
          } catch (error) {
            showLocal(announcementAlert, error.message || words.failed, true);
          } finally {
            previewAnnouncement.disabled = false;
          }
        },
        "btn btn-light-primary"
      );
      const saveAnnouncement = node("button", words.save, "btn btn-primary");
      saveAnnouncement.type = "submit";
      saveAnnouncement.dataset.siteSettingsSave = "announcement";
      announcementActions.append(previewAnnouncement, saveAnnouncement);

      announcementForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(announcementAlert);
        saveAnnouncement.disabled = true;
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              announcementEnabled: announcementEnabled.checked,
              announcementTitle: announcementTitle.value.trim(),
              announcementContent: announcementContent.value.trim()
            }
          });
          showLocal(announcementAlert, label("Đã lưu thông báo website.", "Visitor announcement saved."));
        } catch (error) {
          showLocal(announcementAlert, error.message || words.failed, true);
        } finally {
          saveAnnouncement.disabled = false;
        }
      });

      announcementBody.append(announcementGrid, announcementAlert, announcementActions);
      announcementCard.append(announcementHead, announcementBody);
      announcementForm.append(announcementCard);
      announcementPane.append(announcementForm);

      // SMTP tab.
      const smtpForm = document.createElement("form");
      const smtpCard = node("div", "", "card border border-gray-200 shadow-sm");
      const smtpHead = node("div", "", "card-header border-0 pt-6");
      const smtpTitle = node("div", "", "card-title flex-column align-items-start");
      smtpTitle.append(
        node("h3", "SMTP", "fw-bold mb-1"),
        node(
          "span",
          label(
            "Cấu hình máy chủ gửi email cho xác minh tài khoản, quên mật khẩu và thông báo.",
            "Configure the mail server used for verification, password recovery and notifications."
          ),
          "text-muted fs-7"
        )
      );
      smtpHead.append(smtpTitle);
      const smtpBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const smtpGrid = node("div", "", "row g-5");

      const smtpField = (caption, control, cls = "col-md-6", hint = "") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        if (hint) col.append(node("div", hint, "form-text"));
        smtpGrid.append(col);
        return control;
      };

      const smtpHost = input(smtpData.host || "");
      smtpHost.className = "form-control";
      smtpHost.required = true;
      smtpHost.maxLength = 255;
      smtpField("Host", smtpHost);

      const smtpPort = input(smtpData.port || 587, "number");
      smtpPort.className = "form-control";
      smtpPort.min = "1";
      smtpPort.max = "65535";
      smtpPort.required = true;
      smtpField("Port", smtpPort);

      const smtpUsername = input(smtpData.username || "");
      smtpUsername.className = "form-control";
      smtpUsername.autocomplete = "username";
      smtpField(label("Tên đăng nhập", "Username"), smtpUsername);

      const smtpPassword = input("", "password");
      smtpPassword.placeholder = smtpData.hasPassword
        ? label("Để trống để giữ mật khẩu hiện tại", "Leave blank to keep current password")
        : "";
      smtpPassword.className = "form-control";
      smtpPassword.autocomplete = "new-password";
      smtpField(label("Mật khẩu", "Password"), smtpPassword);

      const smtpFromName = input(smtpData.fromName || "", "text");
      smtpFromName.className = "form-control";
      smtpFromName.maxLength = 120;
      smtpFromName.placeholder = data.appName || "Website";
      smtpField(
        label("Tên người gửi", "Sender name"),
        smtpFromName,
        "col-md-6",
        label(
          "Tên hiển thị trong hộp thư người nhận, ví dụ tên website của bạn.",
          "Display name shown in the recipient inbox, for example your website name."
        )
      );

      const smtpFromEmail = input(smtpData.fromEmail || "", "email");
      smtpFromEmail.className = "form-control";
      smtpFromEmail.required = true;
      smtpFromEmail.maxLength = 320;
      smtpFromEmail.placeholder = "noreply@example.com";
      smtpField(
        label("Email người gửi", "Sender email"),
        smtpFromEmail,
        "col-md-6",
        label(
          "Email phải được nhà cung cấp SMTP cho phép gửi.",
          "This address must be authorized by your SMTP provider."
        )
      );

      const senderPreviewCol = node("div", "", "col-12");
      const senderPreview = node("div", "", "alert alert-light-primary d-flex align-items-center gap-3 mb-0");
      senderPreview.append(node("i", "", "ki-duotone ki-sms fs-2 text-primary"));
      const senderPreviewText = node("div", "", "fw-semibold text-gray-800");
      senderPreview.append(senderPreviewText);
      senderPreviewCol.append(senderPreview);
      smtpGrid.append(senderPreviewCol);
      const updateSenderPreview = () => {
        const name = smtpFromName.value.trim() || data.appName || label("Website", "Website");
        const email = smtpFromEmail.value.trim() || "noreply@example.com";
        senderPreviewText.textContent = label("Xem trước Gmail: ", "Gmail preview: ") + name + " • " + email;
      };
      smtpFromName.addEventListener("input", updateSenderPreview);
      smtpFromEmail.addEventListener("input", updateSenderPreview);
      updateSenderPreview();

      const secureCol = node("div", "", "col-md-6 d-flex align-items-end pb-3");
      const smtpSecureWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const smtpSecure = input(smtpData.secure === true, "checkbox");
      smtpSecure.className = "form-check-input";
      smtpSecureWrap.append(
        smtpSecure,
        node(
          "span",
          label("SSL/TLS trực tiếp (thường port 465)", "Direct SSL/TLS (usually port 465)"),
          "form-check-label fw-semibold"
        )
      );
      secureCol.append(smtpSecureWrap);
      smtpGrid.append(secureCol);

      const smtpTestTo = input("", "email");
      smtpTestTo.className = "form-control";
      smtpTestTo.placeholder = "you@example.com";
      smtpField(
        label("Email nhận thư thử", "Test recipient"),
        smtpTestTo,
        "col-md-6",
        label(
          "Nút Gửi thử sẽ lưu cấu hình hiện tại trước khi gửi.",
          "Test will save the current settings before sending."
        )
      );

      const smtpAlert = localAlert();
      smtpAlert.dataset.siteSettingsAlert = "smtp";
      const smtpActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const testSmtp = button(
        label("Lưu & gửi thử", "Save & send test"),
        async () => {
          clearLocal(smtpAlert);
          if (!smtpTestTo.value.trim()) {
            showLocal(smtpAlert, label("Hãy nhập email nhận thư thử.", "Enter a test recipient."), true);
            return;
          }
          testSmtp.disabled = true;
          try {
            await request("/api/admin/smtp", {
              method: "PUT",
              body: {
                host: smtpHost.value.trim(),
                port: Number(smtpPort.value),
                username: smtpUsername.value.trim(),
                password: smtpPassword.value || undefined,
                secure: smtpSecure.checked,
                fromName: smtpFromName.value.trim(),
                fromEmail: smtpFromEmail.value.trim()
              }
            });
            await request("/api/admin/smtp/test", {
              method: "POST",
              body: { to: smtpTestTo.value.trim() }
            });
            showLocal(smtpAlert, label("Đã lưu SMTP và gửi thư thử thành công.", "SMTP saved and test email sent."));
          } catch (error) {
            showLocal(smtpAlert, error.message || words.failed, true);
          } finally {
            testSmtp.disabled = false;
          }
        },
        "btn btn-light-primary"
      );

      const saveSmtp = node("button", words.save, "btn btn-primary");
      saveSmtp.type = "submit";
      saveSmtp.dataset.siteSettingsSave = "smtp";
      smtpActions.append(testSmtp, saveSmtp);

      smtpForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(smtpAlert);
        saveSmtp.disabled = true;
        try {
          await request("/api/admin/smtp", {
            method: "PUT",
            body: {
              host: smtpHost.value.trim(),
              port: Number(smtpPort.value),
              username: smtpUsername.value.trim(),
              password: smtpPassword.value || undefined,
              secure: smtpSecure.checked,
              fromName: smtpFromName.value.trim(),
              fromEmail: smtpFromEmail.value.trim()
            }
          });
          showLocal(smtpAlert, label("Đã lưu cấu hình SMTP.", "SMTP settings saved."));
        } catch (error) {
          showLocal(smtpAlert, error.message || words.failed, true);
        } finally {
          saveSmtp.disabled = false;
        }
      });

      smtpBody.append(smtpGrid, smtpAlert, smtpActions);
      smtpCard.append(smtpHead, smtpBody);
      smtpForm.append(smtpCard);
      smtpPane.append(smtpForm);

      // Plain-text templates render inside a controlled email layout.
      emailPane.append(
        node(
          "div",
          label(
            "Biến: {{name}}, {{appName}}, {{link}}, {{expiry}}, {{time}}, {{message}}, {{ip}}, {{userAgent}}. {{code}} chỉ dùng trong nội dung mẫu mã phê duyệt đăng nhập và bắt buộc giữ lại.",
            "Variables: {{name}}, {{appName}}, {{link}}, {{expiry}}, {{time}}, {{message}}, {{ip}}, {{userAgent}}. {{code}} is required and allowed only in the login approval body."
          ),
          "alert alert-light-primary mb-5"
        )
      );
      for (const [kind, titleText] of [
        ["welcome", label("Chào mừng tài khoản", "Account welcome")],
        ["verification", label("Xác minh email", "Email verification")],
        ["reset", label("Quên mật khẩu", "Password recovery")],
        ["login_alert", label("Cảnh báo đăng nhập mới", "New login alert")],
        ["login_approval", label("Mã phê duyệt đăng nhập", "Login approval code")],
        ["smtp_test", label("Kiểm tra SMTP", "SMTP test")],
        ["critical", label("Sự cố nghiêm trọng", "Critical system error")]
      ]) {
        const template = emailTemplates[kind] || {};
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-5");
        const head = node("div", "", "card-header border-0 pt-5");
        head.append(node("h3", titleText, "card-title fw-bold"));
        const body = node("div", "", "card-body pt-2 p-5");
        const form = document.createElement("form");
        const subject = input(template.subject || "");
        subject.className = "form-control";
        subject.maxLength = 200;
        subject.required = true;
        const subjectField = node("div", "", "mb-4");
        subjectField.append(node("label", label("Tiêu đề", "Subject"), "form-label fw-semibold"), subject);
        const content = document.createElement("textarea");
        content.className = "form-control";
        content.rows = 6;
        content.maxLength = 12000;
        content.required = true;
        content.value = template.body || "";
        const contentField = node("div", "", "mb-4");
        contentField.append(node("label", label("Nội dung", "Body"), "form-label fw-semibold"), content);
        const alertBox = localAlert();
        alertBox.dataset.siteSettingsAlert = "email-" + kind;
        const previewFrame = document.createElement("iframe");
        previewFrame.className = "w-100 border rounded d-none mt-4";
        previewFrame.style.height = "250px";
        previewFrame.setAttribute("sandbox", "");
        previewFrame.title = label("Xem trước email", "Email preview");
        const actionRow = node("div", "", "d-flex justify-content-end gap-2");
        const previewBtn = button(
          label("Xem trước", "Preview"),
          async () => {
            previewBtn.disabled = true;
            clearLocal(alertBox);
            try {
              const result = await request("/api/admin/email-templates/" + kind + "/preview", {
                method: "POST",
                body: { subject: subject.value, body: content.value }
              });
              previewFrame.srcdoc = result.html;
              previewFrame.classList.remove("d-none");
            } catch (error) {
              showLocal(alertBox, error.message || words.failed, true);
            } finally {
              previewBtn.disabled = false;
            }
          },
          "btn btn-light-primary"
        );
        const saveBtn = node("button", words.save, "btn btn-primary");
        saveBtn.type = "submit";
        saveBtn.dataset.siteSettingsSave = "email-" + kind;
        actionRow.append(previewBtn, saveBtn);
        form.append(subjectField, contentField, alertBox, actionRow, previewFrame);
        form.addEventListener("submit", async event => {
          event.preventDefault();
          saveBtn.disabled = true;
          clearLocal(alertBox);
          try {
            await request("/api/admin/email-templates/" + kind, {
              method: "PUT",
              body: { subject: subject.value, body: content.value }
            });
            showLocal(alertBox, label("Đã lưu mẫu email.", "Email template saved."));
          } catch (error) {
            showLocal(alertBox, error.message || words.failed, true);
          } finally {
            saveBtn.disabled = false;
          }
        });
        body.append(form);
        card.append(head, body);
        emailPane.append(card);
      }

      // Automatic cleanup tab. These are native Cron jobs and still appear in the Cron manager.
      const automationCard = node("div", "", "card border border-gray-200 shadow-sm");
      const automationHead = node("div", "", "card-header border-0 pt-6");
      const automationTitle = node("div", "", "card-title flex-column align-items-start");
      automationTitle.append(
        node("h3", label("Tự động dọn dẹp", "Automatic cleanup"), "fw-bold mb-1"),
        node(
          "span",
          label(
            "Các tác vụ này chạy bằng Cron scheduler chung của ứng dụng.",
            "These jobs run through the application's shared Cron scheduler."
          ),
          "text-muted fs-7"
        )
      );
      automationHead.append(automationTitle);
      const automationBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const cleanupList = node("div", "", "d-flex flex-column gap-5");
      const automationAlert = localAlert();
      automationAlert.dataset.siteSettingsAlert = "automation";

      const cleanupSpecs = [
        {
          task: "backup_cleanup",
          name: "Cleanup old backups",
          label: label("Xóa bản sao lưu cũ", "Delete old backups"),
          days: 30,
          time: "03:30"
        },
        {
          task: "audit_cleanup",
          name: "Cleanup audit logs",
          label: label("Xóa nhật ký quản trị cũ", "Delete old admin logs"),
          days: 90,
          time: "03:40"
        },
        {
          task: "analytics_cleanup",
          name: "Cleanup analytics logs",
          label: label("Xóa nhật ký thống kê truy cập cũ", "Delete old analytics logs"),
          days: 90,
          time: "03:50"
        }
      ];
      const cleanupControls = [];

      for (const spec of cleanupSpecs) {
        const job = siteCronJobs.find(item => item.task === spec.task) || null;
        const box = node("div", "", "border border-gray-200 rounded-3 p-4 p-md-5");
        const boxTop = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
        const boxTitle = node("div");
        boxTitle.append(
          node("div", spec.label, "fw-bold text-gray-900"),
          node(
            "div",
            label("Dữ liệu cũ hơn số ngày lưu giữ sẽ bị xóa.", "Data older than the retention period will be deleted."),
            "text-muted fs-8"
          )
        );
        const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
        const cleanupEnabled = input(job?.enabled === true, "checkbox");
        cleanupEnabled.className = "form-check-input";
        enabledWrap.append(cleanupEnabled, node("span", label("Bật", "Enabled"), "form-check-label fw-semibold"));
        boxTop.append(boxTitle, enabledWrap);

        const row = node("div", "", "row g-4");
        const daysCol = node("div", "", "col-md-4");
        const daysInput = input(job?.cleanup?.retentionDays || spec.days, "number");
        daysInput.className = "form-control";
        daysInput.min = "1";
        daysInput.max = "3650";
        daysCol.append(node("label", label("Lưu giữ (ngày)", "Retention days"), "form-label fw-semibold"), daysInput);

        const timeCol = node("div", "", "col-md-4");
        const timeInput = input(job?.schedule?.time || spec.time, "time");
        timeInput.className = "form-control";
        timeCol.append(node("label", label("Giờ chạy", "Run at"), "form-label fw-semibold"), timeInput);

        const zoneCol = node("div", "", "col-md-4");
        const zoneInput = select(["Asia/Ho_Chi_Minh", "UTC"], job?.schedule?.timezone || "Asia/Ho_Chi_Minh");
        zoneInput.className = "form-select";
        zoneCol.append(node("label", label("Múi giờ", "Time zone"), "form-label fw-semibold"), zoneInput);

        row.append(daysCol, timeCol, zoneCol);
        box.append(boxTop, row);
        cleanupList.append(box);
        cleanupControls.push({
          spec,
          job,
          enabled: cleanupEnabled,
          days: daysInput,
          time: timeInput,
          timezone: zoneInput
        });
      }

      const automationActions = node("div", "", "d-flex justify-content-end mt-6");
      const saveAutomation = node("button", words.save, "btn btn-primary");
      saveAutomation.type = "button";
      saveAutomation.dataset.siteSettingsSave = "automation";
      automationActions.append(saveAutomation);

      saveAutomation.addEventListener("click", async () => {
        clearLocal(automationAlert);
        saveAutomation.disabled = true;
        try {
          for (const item of cleanupControls) {
            const payload = {
              name: item.job?.name || item.spec.name,
              task: item.spec.task,
              enabled: item.enabled.checked,
              cleanup: { retentionDays: Number(item.days.value) },
              schedule: {
                ...(item.job?.schedule || {}),
                type: item.job?.schedule?.type || "daily",
                time: item.time.value || item.spec.time,
                timezone: item.timezone.value
              }
            };
            if (item.job?._id) {
              await request("/api/admin/cron/" + encodeURIComponent(item.job._id), { method: "PATCH", body: payload });
            } else {
              const created = await request("/api/admin/cron", { method: "POST", body: payload });
              item.job = created;
            }
          }
          showLocal(automationAlert, label("Đã lưu lịch tự động dọn dẹp.", "Cleanup schedules saved."));
        } catch (error) {
          showLocal(automationAlert, error.message || words.failed, true);
        } finally {
          saveAutomation.disabled = false;
        }
      });

      automationBody.append(cleanupList, automationAlert, automationActions);
      automationCard.append(automationHead, automationBody);
      automationPane.append(automationCard);

      for (const [type, pane] of [
        ["css", cssPane],
        ["js", jsPane]
      ]) {
        pane.append(
          node(
            "p",
            label(
              "Chỉnh sửa và xuất bản CSS/JS cùng bố cục trong Studio giao diện.",
              "Edit and publish CSS/JS with the layout in Website studio."
            ),
            "text-muted"
          )
        );
        pane.append(
          button(
            label("Mở Studio", "Open studio"),
            () => {
              history.replaceState({}, "", "/admin?tab=layout&editor=" + type);
              show("layout");
            },
            "btn btn-primary"
          )
        );
      }
      activateTab("basic");
    }

    async function backups() {
      panel.replaceChildren();
      const formatBytes = value => {
        const bytes = Number(value || 0);
        if (!Number.isFinite(bytes) || bytes <= 0) return "—";
        const units = ["B", "KB", "MB", "GB", "TB"];
        let size = bytes;
        let unit = 0;
        while (size >= 1024 && unit < units.length - 1) {
          size /= 1024;
          unit += 1;
        }
        return size.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 }) + " " + units[unit];
      };
      const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
      toolbar.dataset.backupToolbar = "1";
      toolbar.append(
        node("h2", words.backups, "fs-3 mb-0"),
        button(
          words.backup,
          () =>
            perform(
              async () => {
                await request("/api/admin/backups", { method: "POST" });
                await backups();
              },
              words.created,
              () => panel.querySelector("[data-backup-toolbar]")
            ),
          "btn btn-primary"
        )
      );
      panel.append(toolbar);

      const body = table([vi ? "Bản sao lưu" : "Backup", words.time, vi ? "Dung lượng" : "Size", words.actions]);
      await window.renderOffsiteSettings(panel, vi);
      const items = await request("/api/admin/backups");
      for (const item of items) {
        const row = document.createElement("tr");
        const identity = node("div");
        identity.append(
          node(
            "div",
            (vi ? "Bản sao " : "Backup ") + (item.createdAt ? formatted(item.createdAt) : item.id),
            "fw-semibold text-gray-900"
          ),
          node("div", item.reason || item.id, "text-muted fs-8 text-break")
        );
        cell(row, identity);
        cell(row, formatted(item.createdAt));
        cell(row, formatBytes(item.sizeBytes));
        let actions;
        actions = App.actionMenu(
          [
            {
              label: words.inspect,
              action: () =>
                perform(
                  async () => {
                    const info = await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/inspect");
                    if (!info.restorable) throw new Error(info.reason || words.failed);
                    const summary = (info.collections || [])
                      .map(collection => collection.name + ": " + collection.documents)
                      .join("\n");
                    const integrity = info.checksummed
                      ? vi
                        ? "Đã kiểm tra dữ liệu và checksum SHA-256."
                        : "Data and SHA-256 checksums verified."
                      : vi
                        ? "Đã kiểm tra dữ liệu và số bản ghi. Bản sao cũ không có checksum."
                        : "Data and document counts verified. This older backup has no checksums.";
                    const confirmation = await App.prompt(
                      words.prompt + "\n" + summary + "\n" + integrity + "\n" + info.confirmation
                    );
                    if (confirmation !== info.confirmation) return;
                    const mode = await Swal.fire({
                      title: vi ? "Chọn phạm vi phục hồi" : "Restore scope",
                      input: "select",
                      inputOptions: {
                        database: vi ? "Dữ liệu MongoDB" : "MongoDB data",
                        files: vi ? "Dữ liệu và tệp tải lên/mã tùy chỉnh" : "Data and uploaded files/custom code"
                      },
                      inputValue: "database",
                      showCancelButton: true
                    });
                    if (!mode.isConfirmed) return;
                    const files = mode.value === "files";
                    if (!(await App.ensureRecentAuth())) return;
                    await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/restore", {
                      method: "POST",
                      body: { confirmation, files }
                    });
                    await backups();
                  },
                  words.saved,
                  () => panel.querySelector("[data-backup-toolbar]")
                )
            },
            {
              label: vi ? "Kiểm tra phục hồi cách ly" : "Verify isolated restore",
              action: async () => {
                try {
                  await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/verify", {
                    method: "POST",
                    body: {}
                  });
                  App.toast(
                    vi
                      ? "Backup phục hồi thành công trong môi trường kiểm tra."
                      : "Backup restored successfully in isolation."
                  );
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            },
            {
              label: vi ? "Gửi lên kho ngoài VPS" : "Upload offsite",
              action: async () => {
                try {
                  await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/offsite", {
                    method: "POST",
                    body: {}
                  });
                  App.toast(vi ? "Đã gửi bản sao mã hóa." : "Encrypted snapshot uploaded.");
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            },
            {
              label: vi ? "Tải xuống" : "Download",
              href: "/api/admin/backups/" + encodeURIComponent(item.id) + "/download",
              download: true
            },
            { divider: true },
            {
              label: words.remove,
              danger: true,
              action: async () => {
                if (!(await App.confirm((vi ? "Xóa bản sao lưu này?" : "Delete this backup?") + "\n" + item.id)))
                  return;
                perform(
                  async () => {
                    await request("/api/admin/backups/" + encodeURIComponent(item.id), { method: "DELETE" });
                    row.classList.add("opacity-50");
                    setTimeout(() => row.remove(), 900);
                  },
                  words.removed,
                  actions
                );
              }
            }
          ],
          { label: words.actions }
        );

        const actionCell = node("div", "", "d-flex flex-wrap align-items-center gap-2");
        const download = node("a", vi ? "Tải xuống" : "Download", "btn btn-sm btn-light-primary");
        download.href = "/api/admin/backups/" + encodeURIComponent(item.id) + "/download";
        download.setAttribute("download", "");
        actionCell.append(download, actions);
        cell(row, actionCell);
        body.append(row);
      }
      empty(body);
      panel.append(node("p", words.maintenance, "text-muted mt-3"));
    }
    function audit() {
      auditCleanup = window.renderAuditLog(panel, vi);
    }

    async function emails(cursor = null) {
      if (!cursor) {
        emailCursor = null;
        panel.replaceChildren();
        panel.append(
          node("h2", words.emails, "fs-2 fw-bold mb-2"),
          node(
            "p",
            vi
              ? "Thư đã gửi và lần gửi thất bại. Email mới được lưu đầy đủ nội dung text/HTML để quản trị viên đối soát."
              : "Sent and failed messages. New messages retain full text/HTML content for administrator diagnostics.",
            "text-muted mb-6"
          )
        );
        const details = node("div", "", "mb-6");
        details.dataset.emailDetails = "1";
        panel.append(details);
        const wrap = node("div", "", "card border border-gray-200 shadow-sm");
        const responsive = node("div", "", "table-responsive");
        const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
        const head = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
        [words.time, words.status, vi ? "Đến" : "To", vi ? "Tiêu đề" : "Subject", words.actions].forEach(label =>
          head.append(node("th", label))
        );
        const thead = node("thead");
        thead.append(head);
        table.append(thead);
        const body = node("tbody");
        body.dataset.emailRows = "1";
        table.append(body);
        responsive.append(table);
        wrap.append(responsive);
        panel.append(wrap);
      }
      const body = panel.querySelector("[data-email-rows]");
      if (!emailInfinite) {
        emailInfinite = App.infiniteTable({
          target: body,
          threshold: 0.7,
          hasMore: () => tab === "emails" && Boolean(emailCursor),
          loadMore: () => emails(emailCursor)
        });
      }
      const result = await request(
        "/api/admin/emails?limit=" + TABLE_PAGE_SIZE + (cursor ? "&before=" + encodeURIComponent(cursor) : "")
      );
      emailCursor = result.nextCursor;
      for (const item of result.items) {
        const row = node("tr");
        cell(row, formatted(item.createdAt));
        cell(
          row,
          node(
            "span",
            item.status === "sent" ? (vi ? "Đã gửi" : "Sent") : vi ? "Thất bại" : "Failed",
            "badge badge-light-" + (item.status === "sent" ? "success" : "danger")
          )
        );
        cell(row, (item.to || []).join(", "));
        cell(row, item.subject);
        cell(
          row,
          button(
            words.inspect,
            async () => {
              try {
                const detail = await request("/api/admin/emails/" + encodeURIComponent(item._id));
                const host = panel.querySelector("[data-email-details]");
                host.replaceChildren();
                const card = node("div", "", "card border border-primary border-dashed");
                const content = node("div", "", "card-body");
                content.append(node("h3", detail.subject || words.inspect, "fw-bold mb-4"));
                for (const [caption, value] of [
                  ["ID", detail.messageId],
                  [vi ? "Trạng thái" : "Status", detail.status],
                  ["From", detail.from],
                  ["To", (detail.to || []).join(", ")],
                  [vi ? "Đã nhận" : "Accepted", (detail.accepted || []).join(", ")],
                  [vi ? "Từ chối" : "Rejected", (detail.rejected || []).join(", ")],
                  [vi ? "Phản hồi SMTP" : "SMTP response", detail.response]
                ])
                  content.append(node("div", caption + ": " + (value || "—"), "text-break mb-2"));
                if (detail.error)
                  content.append(
                    node("pre", JSON.stringify(detail.error, null, 2), "bg-light rounded p-4 overflow-auto")
                  );
                if (detail.text) content.append(node("pre", detail.text, "bg-light rounded p-4 overflow-auto"));
                if (detail.html) content.append(node("pre", detail.html, "bg-light rounded p-4 overflow-auto"));
                card.append(content);
                host.append(card);
                card.scrollIntoView({ behavior: "smooth", block: "nearest" });
              } catch (error) {
                note(error.message, true);
              }
            },
            "btn btn-sm btn-light-primary"
          )
        );
        body.append(row);
      }
      empty(body);
    }
    async function systemLogs() {
      const session = ++logSession;
      panel.replaceChildren();

      const title = node("div", "", "mb-6");
      title.append(
        node("h2", vi ? "Nhật ký hệ thống" : "System logs", "fs-2 fw-bold mb-1"),
        node(
          "p",
          vi
            ? "Lỗi và cảnh báo mới được thêm vào danh sách mà không làm mới nội dung đang xem."
            : "New errors and warnings are appended without refreshing the content you are viewing.",
          "text-muted mb-0"
        )
      );
      panel.append(title);

      const settings = await request("/api/admin/system/alerts");
      if (session !== logSession || tab !== "logs") return;

      const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
      const head = node("div", "", "card-header border-0 pt-5");
      head.append(node("h3", vi ? "Email cảnh báo lỗi nghiêm trọng" : "Critical error email", "card-title fw-bold"));
      const body = node("div", "", "card-body pt-2 p-5");
      const form = document.createElement("form");
      const row = node("div", "", "row g-4 align-items-end");
      const recipientCol = node("div", "", "col-md-8");
      const recipient = input(settings.recipient || "", "email");
      recipient.className = "form-control";
      recipient.placeholder = "admin@example.com";
      recipientCol.append(
        node("label", vi ? "Email nhận cảnh báo" : "Alert recipient", "form-label fw-semibold"),
        recipient
      );
      const enabledCol = node("div", "", "col-md-4 pb-3");
      const toggle = node("label", "", "form-check form-switch");
      const enabled = input(settings.enabled, "checkbox");
      enabled.className = "form-check-input";
      toggle.append(enabled, node("span", vi ? "Bật cảnh báo" : "Enable alerts", "form-check-label"));
      enabledCol.append(toggle);
      row.append(recipientCol, enabledCol);
      const hint = node(
        "p",
        vi
          ? "Gửi khi có lỗi máy chủ hoặc sự cố tiến trình. Cùng một loại lỗi chỉ gửi tối đa một thư mỗi 15 phút; cần cấu hình SMTP."
          : "Sent for server failures or process incidents. Similar errors are limited to one email per 15 minutes; SMTP must be configured.",
        "text-muted fs-7 mt-3"
      );
      const alertBox = node("div", "", "alert d-none mt-3");
      const save = node("button", words.save, "btn btn-primary mt-4");
      save.type = "submit";
      form.append(row, hint, alertBox, save);
      body.append(form);
      card.append(head, body);
      panel.append(card);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await request("/api/admin/system/alerts", {
            method: "PUT",
            body: { recipient: recipient.value.trim(), enabled: enabled.checked }
          });
          App.toast(vi ? "Đã lưu cảnh báo." : "Alert settings saved.");
        } catch (error) {
          App.toast(error.message || words.failed, true);
        } finally {
          save.disabled = false;
        }
      });

      const logsCard = node("div", "", "card border border-gray-200 shadow-sm");
      const logsHead = node("div", "", "card-header border-0 pt-5");
      const logsTitle = node("div", "", "card-title flex-column align-items-start");
      logsTitle.append(node("h3", vi ? "Lỗi và cảnh báo đã lưu" : "Stored errors and warnings", "fw-bold mb-1"));
      const logStatus = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
      logStatus.setAttribute("aria-label", vi ? "Đang kết nối" : "Connecting");
      logsTitle.append(logStatus);
      logsHead.append(logsTitle);

      const logsBody = node("div", "", "card-body p-5");
      const list = node("div", "", "d-flex flex-column gap-3");
      logsBody.append(list);
      logsCard.append(logsHead, logsBody);
      panel.append(logsCard);

      let cursor = null;
      let syncBusy = false;
      let syncPending = false;
      const seen = new Set();
      const logKey = entry =>
        [
          entry.time || "",
          entry.level || "",
          entry.message || "",
          entry.requestId || "",
          entry.method || "",
          entry.path || "",
          entry.statusCode || ""
        ].join("\u001f");

      function appendLog(entry) {
        const key = logKey(entry);
        if (seen.has(key)) return false;
        seen.add(key);

        list.querySelector("[data-log-empty]")?.remove();
        const item = node("div", "", "border border-gray-200 rounded p-3");
        item.dataset.logKey = key;
        const top = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-2");
        top.append(
          node("span", entry.level, "badge badge-light-" + (entry.level === "error" ? "danger" : "warning")),
          node("small", formatted(entry.time), "text-muted"),
          node("strong", entry.message, "text-gray-900")
        );
        item.append(top);
        if (entry.requestId) item.append(node("div", "ID: " + entry.requestId, "text-muted fs-8"));
        if (entry.error?.message) item.append(node("div", entry.error.message, "font-monospace fs-7 text-break"));

        const details = node("details", "", "mt-2");
        details.append(
          node(
            "summary",
            vi ? "Xem chi tiết lỗi, stack trace và ngữ cảnh" : "Show error, stack and request context",
            "text-primary cursor-pointer"
          )
        );
        const raw = { ...entry };
        delete raw._id;
        delete raw.__v;
        details.append(
          node("pre", JSON.stringify(raw, null, 2), "bg-light rounded p-4 mt-3 text-break overflow-auto fs-8")
        );
        item.append(details);
        list.prepend(item);

        while (list.childElementCount > 50) {
          const old = list.lastElementChild;
          if (!old) break;
          if (old.dataset.logKey) seen.delete(old.dataset.logKey);
          old.remove();
        }
        return true;
      }

      async function refreshLogs() {
        if (session !== logSession || tab !== "logs") return;
        if (syncBusy) {
          syncPending = true;
          return;
        }
        syncBusy = true;
        syncPending = false;
        try {
          const query = cursor
            ? "/api/admin/system/logs?limit=100&after=" + encodeURIComponent(cursor)
            : "/api/admin/system/logs?limit=50";
          const entries = await request(query);
          if (session !== logSession || tab !== "logs") return;

          if (!cursor) {
            for (const entry of [...entries].reverse()) appendLog(entry);
            cursor = entries[0]?._id || null;
            if (!entries.length) {
              const emptyItem = node("div", words.empty, "text-muted");
              emptyItem.dataset.logEmpty = "1";
              list.append(emptyItem);
            }
          } else {
            for (const entry of entries) appendLog(entry);
            if (entries.length) cursor = entries[entries.length - 1]._id || cursor;
            if (entries.length === 100) syncPending = true;
          }

          logStatus.className = "bullet bullet-dot bg-success h-10px w-10px";
          logStatus.setAttribute("aria-label", vi ? "Đã kết nối" : "Connected");
        } catch (error) {
          if (session !== logSession || tab !== "logs") return;
          App.toast(error.message || words.failed, true);
          logStatus.className = "bullet bullet-dot bg-danger h-10px w-10px";
          logStatus.setAttribute("aria-label", vi ? "Mất kết nối" : "Disconnected");
        } finally {
          syncBusy = false;
          if (syncPending) {
            syncPending = false;
            void refreshLogs();
          }
        }
      }

      const socket = window.App?.socket;
      if (socket) {
        logSocketHandler = entry => {
          if (session !== logSession || tab !== "logs") return;
          if (appendLog(entry)) {
            logStatus.className = "bullet bullet-dot bg-success h-10px w-10px";
            logStatus.setAttribute("aria-label", vi ? "Đã kết nối" : "Connected");
          }
        };
        socket.on("system:log", logSocketHandler);
        logConnectHandler = refreshLogs;
        socket.on("connect", logConnectHandler);
      }
      await refreshLogs();
    }

    adminPresenceHandler = event => {
      if (tab !== "users") return;
      for (const presence of panel.querySelectorAll("[data-presence-user-id]")) {
        if (presence.dataset.presenceUserId !== event.userId) continue;
        const dot = presence.querySelector("[data-presence-dot]");
        const label = presence.querySelector("[data-presence-label]");
        if (dot) dot.className = "bullet bullet-dot h-8px w-8px " + (event.online ? "bg-success" : "bg-secondary");
        if (label) label.textContent = event.online ? "Online" : "Offline";
      }
      const onlineCount = panel.querySelector("[data-users-online-count]");
      if (onlineCount && Number.isFinite(Number(event.onlineCount)))
        onlineCount.textContent = String(event.onlineCount);
      const state = panel.querySelector("[data-presence-state-user-id]");
      if (state?.dataset.presenceStateUserId === event.userId) {
        state.textContent = event.online
          ? "Online"
          : "Offline" + (event.lastSeenAt ? " · " + durationText(Date.now() - new Date(event.lastSeenAt)) : "");
        const path = panel.querySelector("[data-presence-path-user-id]");
        if (path) path.textContent = event.path || path.textContent;
      }
    };
    window.App?.socket?.on("admin:user-presence", adminPresenceHandler);
    async function notifications() {
      panel.replaceChildren();
      heading(vi ? "Gửi thông báo" : "Send notification");
      const form = node("form");
      const search = input("");
      search.placeholder = vi ? "Tên, username hoặc email" : "Name, username or email";
      field(form, words.search, search);
      const recipients = node("select", "", "form-select");
      recipients.required = true;
      field(form, vi ? "Người nhận" : "Recipient", recipients);
      async function findUsers() {
        const result = await request("/api/admin/users?limit=100&q=" + encodeURIComponent(search.value.trim()));
        recipients.replaceChildren();
        const placeholder = node("option", vi ? "Chọn người nhận" : "Choose recipient");
        placeholder.value = "";
        recipients.append(placeholder);
        for (const user of result.items) {
          const option = node("option", (user.name || user.username) + " · " + user.email);
          option.value = user._id;
          recipients.append(option);
        }
      }
      form.append(
        button(words.search, () => findUsers().catch(error => note(error.message, true)), "btn btn-light-primary mb-4")
      );
      const title = input("");
      title.maxLength = 160;
      title.required = true;
      field(form, vi ? "Tiêu đề" : "Title", title);
      const messageInput = node("textarea", "", "form-control");
      messageInput.rows = 5;
      messageInput.maxLength = 2000;
      messageInput.required = true;
      field(form, vi ? "Nội dung" : "Message", messageInput);
      const url = input("/");
      url.maxLength = 500;
      url.placeholder = "/profile";
      field(form, vi ? "Đường dẫn trong website" : "Path within this website", url);
      const send = node("button", vi ? "Gửi thông báo" : "Send notification", "btn btn-primary");
      send.type = "submit";
      form.append(send);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        send.disabled = true;
        try {
          await request("/api/admin/notifications", {
            method: "POST",
            body: {
              userId: recipients.value,
              title: title.value.trim(),
              message: messageInput.value.trim(),
              url: url.value.trim() || "/"
            }
          });
          note(
            vi
              ? "Đã lưu thông báo cho người nhận. Push được gửi nếu thiết bị đủ điều kiện."
              : "Notification saved for the recipient. Push is sent to eligible devices."
          );
          title.value = "";
          messageInput.value = "";
        } catch (error) {
          note(error.message, true);
        } finally {
          send.disabled = false;
        }
      });
      panel.append(form);
      await findUsers();
    }

    const languages = () => window.renderLanguageEditor(panel, vi);

    const groups = {
      site: {
        tabs: [
          ["site", vi ? "Thiết lập website" : "Website settings"],
          ["languages", vi ? "Ngôn ngữ" : "Languages"],
          ["configs", vi ? "Cấu hình" : "Configs"],
          ["notifications", vi ? "Thông báo" : "Notifications"],
          ["layout", vi ? "Giao diện" : "Layout"]
        ]
      },
      system: {
        tabs: [
          ["defense", vi ? "Trung tâm phòng thủ" : "Security Defense Center"],
          ["tasks", vi ? "Trung tâm tác vụ" : "Task center"],
          ["updates", vi ? "Cập nhật" : "Updates"],
          ["health", vi ? "Sức khỏe hệ thống" : "System health"],
          ["operations", vi ? "Chẩn đoán / cảnh báo" : "Diagnostics / alerts"],
          ["logs", vi ? "Nhật ký hệ thống" : "System logs"],
          ["audit", vi ? "Nhật ký quản trị" : "Audit logs"],
          ["emails", vi ? "Email đã gửi" : "Sent emails"],
          ["outbox", vi ? "Hàng đợi email" : "Email outbox"],
          ["ssh", "SSH Terminal"],
          ["backups", vi ? "Sao lưu" : "Backups"],
          ["cron", "Cron"]
        ]
      }
    };
    const parentTab = value => {
      if (groups.site.tabs.some(([id]) => id === value)) return "site";
      if (groups.system.tabs.some(([id]) => id === value)) return "system";
      return value;
    };
    const resolveTab = value =>
      groups[value] && (value === "system" || !canView(value))
        ? groups[value].tabs.find(([id]) => canView(id))?.[0]
        : value;
    function decorateGroup(current) {
      const parent = parentTab(current);
      const group = groups[parent];
      subtabs.replaceChildren();
      subtabs.classList.toggle("d-none", !group);
      if (!group) return;
      const nav = node("div", "", "nav nav-pills gap-2");
      nav.dataset.adminSubtabs = parent;
      for (const [id, label] of group.tabs.filter(([id]) => canView(id))) {
        const item = node("button", label, "btn btn-sm " + (id === current ? "btn-primary" : "btn-light-primary"));
        item.type = "button";
        item.dataset.adminSubtab = id;
        item.addEventListener("click", () => show(id));
        nav.append(item);
      }
      subtabs.append(nav);
    }

    const allowedGrants = JSON.parse(root.dataset.adminGrants || "[]");
    const hasGrant = grant =>
      allowedGrants.includes("*") ||
      allowedGrants.includes(grant) ||
      (grant.endsWith(".read") && allowedGrants.includes(grant.replace(/\.read$/, ".write")));
    const viewGrant = {
      analytics: "analytics.read",
      users: "users.read",
      site: "settings.read",
      languages: "languages.read",
      configs: "settings.read",
      layout: "layout.read",
      tasks: "system.read",
      health: "system.read",
      operations: "system.read",
      logs: "system.read",
      updates: "updates.read",
      backups: "backups.read",
      cron: "cron.read",
      audit: "audit.read",
      emails: "email.read",
      outbox: "email.read",
      notifications: "notifications.write",
      addons: "addons.manage",
      defense: "security.read"
    };
    const corePlatformGrants = [
      "secrets.read",
      "modules.read",
      "cache.read",
      "repair.read",
      "storage.read",
      "retention.read",
      "database.read",
      "api.read",
      "transfer.read",
      "trash.read",
      "webhooks.read",
      "permissions.read",
      "jobs.read",
      "migrations.read",
      "features.read",
      "incidents.read"
    ];
    const canView = id =>
      id === "ssh"
        ? allowedGrants.includes("*")
        : id === "core"
          ? corePlatformGrants.some(hasGrant)
          : hasGrant(viewGrant[id] || "system.read");
    const views = {
      defense: async () => {
        window.__adminOperationsCleanup = await window.renderSecurityDefense(panel, vi);
      },
      core: async () => {
        window.__adminOperationsCleanup = await window.renderCorePlatform(panel, vi);
      },
      operations: async () => {
        window.__adminOperationsCleanup = await window.renderOperations(panel, vi);
      },
      outbox: async () => {
        window.__adminOperationsCleanup = await window.renderEmailOutbox(panel, vi);
      },
      tasks: () => {
        tasksCleanup = window.renderSystemTasks(panel, vi);
      },
      updates: () => {
        updatesCleanup = window.renderSystemUpdates(panel, vi);
      },
      health: () => {
        healthCleanup = window.renderSystemHealth(panel, vi, () => show("logs"));
      },
      ssh: () => {
        sshCleanup = window.renderSshTerminal(panel, vi);
      },
      languages,
      addons: () => window.renderAddonManager(panel, vi),
      layout: async () => window.renderLayoutEditor(panel, vi),
      notifications,
      analytics: analyticsDashboard,
      users,
      site,
      configs,
      cron,
      backups,
      audit,
      logs: systemLogs,
      emails
    };
    async function renderShow(next, generation) {
      stopSystemLogsLive();
      stopTableInfinite();
      window.__layoutEditorCleanup?.();
      auditCleanup?.();
      auditCleanup = null;
      window.__adminOperationsCleanup?.();
      window.__adminOperationsCleanup = null;
      healthCleanup?.();
      healthCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (analyticsOnlineHandler) {
        window.removeEventListener("analytics:online", analyticsOnlineHandler);
        analyticsOnlineHandler = null;
      }
      if (analyticsConnectHandler) {
        window.App?.socket?.off("connect", analyticsConnectHandler);
        analyticsConnectHandler = null;
      }
      if (analyticsDisconnectHandler) {
        window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        analyticsDisconnectHandler = null;
      }
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
        analyticsChart = null;
      }
      const viewId = resolveTab(next);
      if (!viewId || !Object.hasOwn(views, viewId) || !canView(viewId)) {
        if (generation === viewGeneration)
          note(vi ? "Bạn chưa được cấp quyền xem mục này." : "You do not have access to this section.", true);
        return;
      }
      tab = viewId;
      message.classList.add("d-none");
      panel.replaceChildren();
      const activeParent = parentTab(viewId);
      for (const button of root.querySelectorAll("[data-admin-tab]")) {
        button.classList.toggle("btn-primary", button.dataset.adminTab === activeParent);
        button.classList.toggle("btn-light", button.dataset.adminTab !== activeParent);
      }
      try {
        await views[viewId]();
        if (generation !== viewGeneration || tab !== viewId) return;
        decorateGroup(viewId);
      } catch (error) {
        if (generation === viewGeneration) note(error.message || words.failed, true);
      }
    }

    function show(next) {
      const generation = ++viewGeneration;
      return renderShow(next, generation);
    }

    for (const item of root.querySelectorAll("[data-admin-tab]")) {
      const id = item.dataset.adminTab;
      item.hidden = groups[id] ? !groups[id].tabs.some(([key]) => canView(key)) : !canView(id);
    }
    root
      .querySelectorAll("[data-admin-tab]")
      .forEach(item => item.addEventListener("click", () => show(item.dataset.adminTab)));
    root.querySelector("[data-admin-refresh]").addEventListener("click", () => {
      summary().catch(error => note(error.message, true));
      show(tab);
    });
    summary().catch(error => note(error.message, true));
    const requestedTab = new URLSearchParams(location.search).get("tab");
    const initial =
      requestedTab && (groups[requestedTab] || (Object.hasOwn(views, requestedTab) && canView(requestedTab)))
        ? requestedTab
        : canView("analytics")
          ? "analytics"
          : Object.keys(views).find(canView);
    show(initial || "layout");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
