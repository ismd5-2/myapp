"use strict";
(() => {
  window.AdminModuleRegistry.define("system", ctx => {
    const App = ctx.App;
    const vi = ctx.vi;
    const words = ctx.words;
    const root = ctx.root;
    const panel = ctx.panel;
    const node = ctx.node;
    const button = ctx.button;
    const input = ctx.input;
    const select = ctx.select;
    const cell = ctx.cell;
    const table = ctx.table;
    const field = ctx.field;
    const request = ctx.request;
    const note = ctx.note;
    const perform = ctx.perform;
    const heading = ctx.heading;
    const empty = ctx.empty;
    const formatted = ctx.formatted;
    const valueText = ctx.valueText;
    const parseValue = ctx.parseValue;
    const durationText = ctx.durationText;
    const hasGrant = ctx.hasGrant;
    const show = ctx.show;
    const loadScript = ctx.loadScript;
    const loadScripts = ctx.loadScripts;
    const TABLE_PAGE_SIZE = ctx.TABLE_PAGE_SIZE;
    let emailCursor = null;
    let emailInfinite = null;
    let logConnectHandler = null;
    let logSocketHandler = null;
    let logSession = 0;
    let auditCleanup = null;
    let healthCleanup = null;
    let capacityCleanup = null;
    let tasksCleanup = null;
    let updatesCleanup = null;
    let sshCleanup = null;
    let operationsCleanup = null;
    function stopSystemLogsLive() {
      logSession += 1;
      if (logConnectHandler) window.App?.socket?.off("connect", logConnectHandler);
      if (logSocketHandler) window.App?.socket?.off("system:log", logSocketHandler);
      logConnectHandler = null;
      logSocketHandler = null;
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
      const task = select(
        ["http", "backup", "backup_verify", "disaster_recovery_drill", "tmproxy", ...cleanupTasks],
        "http"
      );
      const retentionTaskOption = node("option");
      retentionTaskOption.value = "retention_cleanup";
      task.append(retentionTaskOption);
      for (const opt of task.options)
        opt.textContent = {
          http: label("Gọi HTTP/HTTPS", "HTTP/HTTPS request"),
          backup_verify: label("Kiểm tra phục hồi backup", "Verify backup restore"),
          disaster_recovery_drill: label("Diễn tập Disaster Recovery", "Disaster recovery drill"),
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

      try {
        const dr = await request("/api/admin/backups/disaster-recovery/status");
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
        const cardBody = node("div", "", "card-body p-5 p-lg-6");
        const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-5");
        const intro = node("div");
        intro.append(
          node("h3", vi ? "Disaster Recovery" : "Disaster Recovery", "fs-4 fw-bold mb-1"),
          node(
            "p",
            vi
              ? "Theo dõi RPO/RTO và diễn tập phục hồi đầy đủ MongoDB, source, uploads/custom và addon-data."
              : "Track RPO/RTO and drill full MongoDB, source, uploads/custom and addon-data recovery.",
            "text-muted mb-0"
          )
        );
        const runDrill = async source => {
          try {
            const result = await request("/api/admin/backups/disaster-recovery/drill", {
              method: "POST",
              body: { source }
            });
            App.toast(
              vi
                ? "DR drill thành công · " + Math.round(result.durationMs / 1000) + " giây"
                : "DR drill succeeded · " + Math.round(result.durationMs / 1000) + " seconds"
            );
            await backups();
          } catch (error) {
            App.toast(error.message, true);
          }
        };
        header.append(
          intro,
          App.actionMenu(
            [
              {
                label: vi ? "Chạy drill từ backup local" : "Run local restore drill",
                action: () => runDrill("local")
              },
              ...(dr.offsite?.configured
                ? [
                    {
                      label: vi ? "Chạy drill từ backup offsite" : "Run offsite restore drill",
                      action: () => runDrill("offsite")
                    }
                  ]
                : [])
            ],
            { label: vi ? "Diễn tập" : "Run drill" }
          )
        );
        cardBody.append(header);

        const grid = node("div", "", "row g-4");
        const metric = (label, value, ok, detail) => {
          const col = node("div", "", "col-12 col-md-6 col-xl-3");
          const box = node("div", "", "border rounded p-4 h-100");
          const top = node("div", "", "d-flex align-items-center justify-content-between gap-2 mb-2");
          top.append(
            node("span", label, "text-muted fs-7 fw-semibold"),
            node(
              "span",
              ok ? (vi ? "Đạt" : "OK") : vi ? "Cần xử lý" : "Attention",
              "badge " + (ok ? "badge-light-success" : "badge-light-warning")
            )
          );
          box.append(
            top,
            node("div", value, "fs-4 fw-bold text-gray-900"),
            node("div", detail || "", "text-muted fs-8 mt-1")
          );
          col.append(box);
          return col;
        };
        const latest = dr.local?.latest;
        const lastDrill = dr.drill?.last;
        grid.append(
          metric(
            "RPO",
            String(dr.targets?.rpoHours || 24) + "h",
            dr.local?.verifiedRpoMet === true,
            latest?.createdAt ? formatted(latest.createdAt) : vi ? "Chưa có backup DR-ready" : "No DR-ready backup"
          ),
          metric(
            vi ? "Thời gian drill" : "Drill duration",
            String(dr.targets?.rtoMinutes || 120) + "m",
            lastDrill?.evidenceVersion === 2 && lastDrill?.status === "success" && lastDrill?.rtoMet === true,
            lastDrill?.checkedAt ? formatted(lastDrill.checkedAt) : vi ? "Chưa chạy drill" : "No drill yet"
          ),
          metric(
            vi ? "Backup gần nhất" : "Latest backup",
            dr.local?.verified ? (vi ? "Đã drill" : "Drilled") : vi ? "Chưa drill" : "Not drilled",
            dr.local?.verified === true,
            latest?.application?.version ? "Core " + latest.application.version : latest?.id || "—"
          ),
          metric(
            "Offsite",
            dr.offsite?.state === "verified" ? (vi ? "Đã xác minh" : "Verified") : vi ? "Chưa xác minh" : "Unverified",
            dr.offsite?.rpoMet === true,
            dr.offsite?.lastSuccess ? formatted(dr.offsite.lastSuccess) : "—"
          )
        );
        cardBody.append(grid);
        cardBody.append(
          node(
            "p",
            vi
              ? "RTO toàn dịch vụ: chưa đo. Khóa giải mã tại VPS không chứng minh khóa đã được lưu độc lập ngoài VPS."
              : "Full service RTO: not measured. Decryptability on this VPS does not prove external key escrow.",
            "text-muted mt-4 mb-2"
          )
        );
        const blockerLabels = {
          local_recovery_point_missing_or_stale: vi ? "Backup local thiếu hoặc quá cũ" : "Local point missing or stale",
          latest_local_point_not_drilled: vi ? "Backup mới nhất chưa được drill" : "Latest local point not drilled",
          offsite_not_configured: vi ? "Chưa cấu hình backup ngoài VPS" : "Offsite not configured",
          offsite_recovery_point_not_verified_or_stale: vi
            ? "Backup ngoài VPS chưa xác minh hoặc quá cũ"
            : "Offsite point unverified or stale",
          external_key_escrow_unverified: vi ? "Chưa xác nhận lưu khóa ngoài VPS" : "External key escrow unverified",
          full_service_rto_not_measured: vi
            ? "Chưa đo thời gian phục hồi toàn dịch vụ"
            : "Full service RTO not measured"
        };
        cardBody.append(
          node(
            "div",
            (dr.operations?.blockers || []).map(code => blockerLabels[code] || code).join(" · "),
            "text-warning fw-semibold"
          )
        );
        const evidence = dr.local?.evidence;
        if (evidence?.evidenceVersion === 2 && evidence.status === "success")
          cardBody.append(
            node(
              "p",
              (vi ? "Bằng chứng: " : "Evidence: ") +
                evidence.backupId +
                " · " +
                evidence.collections +
                " collections · " +
                evidence.documents +
                " documents · " +
                evidence.credentials?.encrypted +
                (vi ? " giá trị mã hóa giải mã được" : " decrypted encrypted values"),
              "text-muted mt-3 mb-0"
            )
          );
        card.append(cardBody);
        panel.append(card);
      } catch (error) {
        note(error.message, true);
      }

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
                        files: vi ? "Dữ liệu + uploads/custom + addon-data" : "Data + uploads/custom + addon-data"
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
                      ? "Backup đã kiểm tra MongoDB, source và runtime archive trong môi trường cách ly."
                      : "MongoDB, source and runtime archives verified successfully in isolation."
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
          hasMore: () => ctx.isActive("emails") && Boolean(emailCursor),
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
      if (session !== logSession || !ctx.isActive("logs")) return;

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
        if (session !== logSession || !ctx.isActive("logs")) return;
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
          if (session !== logSession || !ctx.isActive("logs")) return;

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
          if (session !== logSession || !ctx.isActive("logs")) return;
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
          if (session !== logSession || !ctx.isActive("logs")) return;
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

    return {
      views: {
        cron,
        backups: async () => {
          await loadScript("/js/admin-operations.js");
          return backups();
        },
        audit: async () => {
          await loadScript("/js/audit-log.js");
          return audit();
        },
        emails,
        logs: systemLogs,
        tasks: async () => {
          await loadScript("/js/system-tasks.js");
          tasksCleanup = window.renderSystemTasks(panel, vi);
        },
        updates: async () => {
          await loadScript("/js/admin-updates.js");
          updatesCleanup = window.renderSystemUpdates(panel, vi);
        },
        health: async () => {
          await loadScript("/js/system-health.js");
          healthCleanup = window.renderSystemHealth(panel, vi, () => show("logs"));
        },
        capacity: async () => {
          await loadScript("/js/slo-capacity.js");
          capacityCleanup = window.renderSloCapacity(panel, vi, { canWrite: hasGrant("system.write") });
        },
        "release-smoke": async () => {
          await loadScript("/js/release-smoke.js");
          await window.renderReleaseSmoke(panel, vi, { canWrite: hasGrant("system.write") });
        },
        operations: async () => {
          await loadScript("/js/admin-operations.js");
          operationsCleanup = await window.renderOperations(panel, vi);
          window.__adminOperationsCleanup = operationsCleanup;
        },
        outbox: async () => {
          await loadScript("/js/admin-operations.js");
          operationsCleanup = await window.renderEmailOutbox(panel, vi);
          window.__adminOperationsCleanup = operationsCleanup;
        },
        ssh: async () => {
          await loadScript("/js/admin-ssh.js");
          sshCleanup = window.renderSshTerminal(panel, vi);
        }
      },
      cleanup() {
        stopSystemLogsLive();
        emailInfinite?.destroy();
        emailInfinite = null;
        auditCleanup?.();
        auditCleanup = null;
        healthCleanup?.();
        healthCleanup = null;
        capacityCleanup?.();
        capacityCleanup = null;
        tasksCleanup?.();
        tasksCleanup = null;
        updatesCleanup?.();
        updatesCleanup = null;
        sshCleanup?.();
        sshCleanup = null;
        if (typeof operationsCleanup === "function") operationsCleanup();
        if (window.__adminOperationsCleanup === operationsCleanup) window.__adminOperationsCleanup = null;
        operationsCleanup = null;
      }
    };
  });
})();
