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
    let emailInfinite = null;
    let cronInfinite = null;
    let cronGeneration = 0;
    let cronLiveCleanup = null;
    let cronPreviewController = null;
    const cronHistoryInfinite = new Map();
    let logCleanup = null;
    let logSession = 0;
    let auditCleanup = null;
    let healthCleanup = null;
    let capacityCleanup = null;
    let tasksCleanup = null;
    let retentionCleanup = null;
    let updatesCleanup = null;
    let releaseCleanup = null;
    let dockerCleanup = null;
    let sshCleanup = null;
    let operationsCleanup = null;
    let backupInfinite = null;
    let backupOffsiteCleanup = null;
    let backupController = null;
    let backupRecoveryCleanup = null;
    let backupGeneration = 0;
    function stopSystemLogsLive() {
      logSession += 1;
      logCleanup?.();
      logCleanup = null;
    }

    function watchJournal(eventName, status, refresh, active, onEvent = () => true) {
      const socket = App.socket;
      const updateConnection = () => {
        const connected = Boolean(socket?.connected);
        status.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
        const label = App.t(connected ? "activity.realtime" : "activity.offline");
        status.title = label;
        status.setAttribute("aria-label", label);
      };
      const pending = () => {
        if (active()) refresh.textContent = App.t("admin_journals.new_entries");
      };
      const connect = () => {
        updateConnection();
        pending();
      };
      const receive = entry => {
        if (active() && onEvent(entry)) pending();
      };
      const visible = () => {
        if (!document.hidden) pending();
      };
      updateConnection();
      socket?.on("connect", connect);
      socket?.on("disconnect", updateConnection);
      socket?.on(eventName, receive);
      document.addEventListener("visibilitychange", visible);
      return () => {
        socket?.off("connect", connect);
        socket?.off("disconnect", updateConnection);
        socket?.off(eventName, receive);
        document.removeEventListener("visibilitychange", visible);
      };
    }
    async function cron() {
      cronLiveCleanup?.();
      cronLiveCleanup = null;
      cronPreviewController?.abort();
      cronPreviewController = null;
      cronInfinite?.destroy();
      cronInfinite = null;
      for (const handle of cronHistoryInfinite.values()) handle.destroy();
      cronHistoryInfinite.clear();
      const generation = ++cronGeneration;
      const canWrite = hasGrant("cron.write");
      const choices = entries => {
        const item = select(
          entries.map(entry => entry[0]),
          entries[0][0]
        );
        Array.from(item.options).forEach((option, index) => {
          option.textContent = entries[index][1];
        });
        item.className = "form-select form-select-sm w-auto mw-100";
        return item;
      };
      const isCurrent = () => generation === cronGeneration && ctx.isActive("cron");
      const label = key => App.t(`cron_upgrade.${key}`);
      const zoneOf = schedule => schedule?.timezone || "UTC";
      const clocks = new Map();
      function localTime(value, schedule) {
        if (!value) return "—";
        const timeZone = zoneOf(schedule);
        if (!clocks.has(timeZone)) {
          try {
            clocks.set(
              timeZone,
              new Intl.DateTimeFormat(vi ? "vi-VN" : "en-GB", {
                timeZone,
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hourCycle: "h23"
              })
            );
          } catch {
            return new Date(value).toISOString();
          }
        }
        return clocks.get(timeZone).format(new Date(value));
      }
      const icon = (name, text) => {
        const el = node("span", "", "d-inline-flex align-items-center gap-2");
        const i = node("i", "", "ki-outline ki-" + name + " fs-4");
        el.append(i, node("span", text));
        return el;
      };
      panel.replaceChildren();
      const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
      const title = node("div");
      title.append(node("h2", label("title"), "fs-2 fw-bold mb-1"), node("p", label("subtitle"), "text-muted mb-0"));
      toolbar.append(title);
      panel.append(toolbar);
      const formCard = node("div", "", "card border border-gray-200 shadow-sm mt-4");
      const form = document.createElement("form");
      form.className = "card-body p-5 p-lg-8";
      formCard.append(form);
      formCard.id = "cron-form";
      formCard.classList.add("d-none", "mb-5");
      const openForm = button(
        App.t("frontend.system.create_job"),
        () => {
          const expand = formCard.classList.toggle("d-none") === false;
          openForm.setAttribute("aria-expanded", String(expand));
          if (expand) name.focus({ preventScroll: true });
        },
        "btn btn-sm btn-primary"
      );
      openForm.dataset.cronCreate = "1";
      openForm.setAttribute("aria-expanded", "false");
      openForm.setAttribute("aria-controls", formCard.id);
      if (canWrite) toolbar.append(openForm);
      panel.append(formCard);
      const formTitle = node("h3", App.t("frontend.system.create_job"), "fw-bold mb-6");
      formCard.dataset.cronForm = "1";

      const top = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
      top.append(formTitle);
      form.append(top);
      const grid = node("div", "", "row g-5");
      form.append(grid);
      function column(size = "col-md-6") {
        const col = node("div", "", size);
        grid.append(col);
        return col;
      }
      let controlId = 0;
      function control(parent, caption, el, hint) {
        const wrap = node("div", "", "mb-2");
        const captionNode = node("label", caption, "form-label fw-semibold fs-6");
        captionNode.htmlFor = el.id = "cron-field-" + ++controlId;
        if (el.tagName === "SELECT") el.dataset.uiSelect = el.options.length > 8 ? "search" : "";
        if (el.tagName === "TEXTAREA") el.dataset.uiAutosize = "";
        if (el.maxLength > 0) el.dataset.uiMaxlength = "";
        wrap.append(captionNode, el);
        if (hint) wrap.append(node("div", hint, "form-text"));
        parent.append(wrap);
        return el;
      }
      const name = control(column(), words.name, input(), App.t("frontend.system.a_recognizable_name"));
      name.required = true;
      name.maxLength = 120;
      name.dataset.uiMaxlength = "";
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
          http: App.t("frontend.system.http_https_request"),
          backup_verify: App.t("frontend.system.verify_backup_restore"),
          disaster_recovery_drill: App.t("frontend.system.disaster_recovery_drill"),
          backup: App.t("frontend.system.database_backup"),
          tmproxy: App.t("frontend.system.refresh_tmproxy"),
          backup_cleanup: App.t("frontend.system.delete_old_backups"),
          audit_cleanup: App.t("frontend.system.delete_old_audit_logs"),
          analytics_cleanup: App.t("frontend.system.delete_old_analytics_logs"),
          email_cleanup: App.t("frontend.system.delete_old_email_history"),
          system_log_cleanup: App.t("frontend.system.delete_old_system_logs"),
          retention_cleanup: App.t("frontend.system.core_retention_cleanup")
        }[opt.value];
      control(column(), App.t("frontend.system.job_type"), task);
      const httpSection = node("div", "", "card bg-light-primary border-0 my-7");
      const httpBody = node("div", "", "card-body p-5");
      httpSection.append(httpBody);
      form.append(httpSection);
      httpBody.append(node("h4", App.t("frontend.system.http_https_request_2"), "fw-bold mb-4"));
      const httpGrid = node("div", "", "row g-4");
      httpBody.append(httpGrid);
      const methodCol = node("div", "", "col-md-3"),
        urlCol = node("div", "", "col-md-9");
      httpGrid.append(methodCol, urlCol);
      const method = select(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], "GET");
      control(methodCol, App.t("frontend.system.method"), method);
      const url = input();
      url.type = "url";
      url.placeholder = "https://example.com/endpoint";
      url.maxLength = 2048;
      control(urlCol, "URL (HTTP/HTTPS)", url, App.t("frontend.system.supports_public_http_and_https_destinations"));
      const advanced = document.createElement("details");
      advanced.className = "mt-3";
      advanced.append(
        node("summary", App.t("frontend.system.advanced_http_options"), "fw-semibold text-primary cursor-pointer")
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
      control(timeoutCol, App.t("frontend.system.timeout_seconds"), timeout);
      const redirect = input(false, "checkbox");
      redirect.className = "form-check-input";
      const redirectWrap = node("label", "", "form-check form-switch mt-md-9");
      redirectWrap.append(redirect, node("span", App.t("frontend.system.treat_3xx_as_success"), "form-check-label"));
      redirectCol.append(redirectWrap);
      const saveResponse = input(true, "checkbox");
      saveResponse.className = "form-check-input";
      const saveResponseCol = node("div", "", "col-12");
      const saveResponseWrap = node("label", "", "form-check form-switch");
      saveResponseWrap.append(
        saveResponse,
        node(
          "span",
          App.t("frontend.system.save_response_in_history_up_to_1_mb_may_contain_sensitive_data"),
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
      control(headersCol, App.t("frontend.system.headers_one_name_value_per_line"), headers);
      const bodyInput = document.createElement("textarea");
      bodyInput.className = "form-control font-monospace";
      bodyInput.rows = 4;
      bodyInput.maxLength = 8192;
      control(bodyCol, App.t("frontend.system.request_body"), bodyInput);

      const cleanupSection = node("div", "", "card bg-light-warning border-0 my-7 d-none");
      const cleanupBody = node("div", "", "card-body p-5");
      cleanupBody.append(
        node("h4", App.t("frontend.system.retention_policy"), "fw-bold mb-4"),
        node(
          "div",
          App.t("frontend.system.only_data_older_than_this_number_of_days_will_be_deleted"),
          "text-muted fs-7 mb-4"
        )
      );
      const cleanupDays = input(30, "number");
      cleanupDays.disabled = true;
      cleanupDays.className = "form-control";
      cleanupDays.min = "1";
      cleanupDays.max = "3650";
      const cleanupDaysWrap = node("div", "", "mw-300px");
      control(cleanupDaysWrap, App.t("frontend.system.retention_days"), cleanupDays);
      cleanupDaysWrap.hidden = true;
      cleanupBody.append(node("p", App.t("cleanup_manager.policy_hint"), "text-muted fs-7"));
      if (hasGrant("retention.read")) {
        const link = node("a", App.t("cleanup_manager.title"), "btn btn-sm btn-light-primary");
        link.href = "/admin?tab=retention";
        cleanupBody.append(link);
      }
      cleanupSection.append(cleanupBody);
      form.append(cleanupSection);

      const misfire = choices([
        ["once", App.t("cron_upgrade.once")],
        ["skip", App.t("cron_upgrade.skip")]
      ]);
      control(column(), App.t("cron_upgrade.misfire"), misfire);
      form.append(node("h4", App.t("frontend.system.schedule"), "fw-bold mb-4"));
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
          interval: App.t("frontend.system.interval"),
          daily: App.t("frontend.system.daily"),
          weekly: App.t("frontend.system.weekly"),
          monthly: App.t("frontend.system.monthly")
        }[opt.value];
      control(scheduleCol("col-md-4"), App.t("frontend.system.frequency"), scheduleType);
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
      control(timezoneWrap, App.t("frontend.system.time_zone"), timezone);
      const dailyTime = input("03:00", "time");
      dailyTime.required = true;
      const timeWrap = scheduleCol("col-md-4");
      control(timeWrap, App.t("frontend.system.run_at"), dailyTime);
      const interval = input(60, "number");
      interval.min = "5";
      interval.max = "31536000";
      interval.step = "1";
      const intervalWrap = scheduleCol("col-md-4 d-none");
      control(intervalWrap, App.t("frontend.system.every_seconds"), interval);
      const weekdaysWrap = scheduleCol("col-12 d-none");
      weekdaysWrap.append(node("div", App.t("frontend.system.days_of_week"), "form-label fw-semibold"));
      const dayNames = [
        App.t("frontend.system.sun"),
        App.t("frontend.system.mon"),
        App.t("frontend.system.tue"),
        App.t("frontend.system.wed"),
        App.t("frontend.system.thu"),
        App.t("frontend.system.fri"),
        App.t("frontend.system.sat")
      ];
      const weekdays = dayNames.map((day, index) => {
        const item = node("label", "", "btn btn-sm btn-outline btn-outline-primary me-2 mb-2");
        const check = input(index === 1, "checkbox");
        check.className = "form-check-input me-2";
        item.append(check, node("span", day));
        weekdaysWrap.append(item);
        return check;
      });
      const monthWrap = scheduleCol("col-12 d-none");
      monthWrap.append(node("div", App.t("frontend.system.days_of_month"), "form-label fw-semibold"));
      const monthDays = Array.from({ length: 31 }, (_, index) => {
        const item = node("label", "", "btn btn-sm btn-outline btn-outline-primary me-2 mb-2");
        const check = input(index === 0, "checkbox");
        check.className = "form-check-input me-2";
        item.append(check, node("span", index + 1));
        monthWrap.append(item);
        return check;
      });
      const expiry = input("", "datetime-local");
      control(
        scheduleCol("col-md-6"),
        App.t("frontend.system.stop_after_optional"),
        expiry,
        label("device_time") + " · " + Intl.DateTimeFormat().resolvedOptions().timeZone
      );
      const enabled = input(true, "checkbox");
      enabled.className = "form-check-input";
      const enabledCol = scheduleCol("col-md-6 d-flex align-items-end pb-3");
      const enabledLabel = node("label", "", "form-check form-switch");
      enabledLabel.append(enabled, node("span", App.t("frontend.system.enable_job"), "form-check-label fw-semibold"));
      enabledCol.append(enabledLabel);
      const previewBox = node("div", "", "card bg-light-info border-0 mt-6");
      const previewBody = node("div", "", "card-body p-5");
      previewBox.append(previewBody);
      const previewHeading = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3");
      previewHeading.append(icon("time", App.t("frontend.system.next_5_runs")));
      const previewButton = button(
        App.t("frontend.system.preview"),
        () => refreshPreview(),
        "btn btn-sm btn-light-info"
      );
      previewHeading.append(previewButton);
      previewButton.dataset.cronPreview = "1";
      const previewItems = node("div", App.t("frontend.system.select_a_schedule_to_preview"), "text-muted small");
      previewItems.dataset.cronPreviewItems = "1";
      previewItems.setAttribute("role", "status");
      previewBody.append(previewHeading, previewItems);
      form.append(previewBox);
      const actions = node("div", "", "d-flex flex-wrap gap-3 mt-7");
      actions.dataset.cronFormActions = "1";
      const save = node("button", words.create, "btn btn-primary");
      save.type = "submit";
      const cancel = button(
        words.cancel,
        () => {
          resetForm();
        },
        "btn btn-light"
      );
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
        dailyTime.disabled = isInterval;
        interval.disabled = !isInterval;
        interval.required = isInterval;
        url.disabled = timeout.disabled = task.value !== "http";
        weekdaysWrap.classList.toggle("d-none", scheduleType.value !== "weekly");
        monthWrap.classList.toggle("d-none", scheduleType.value !== "monthly");
        bodyInput.disabled = method.value === "GET" || method.value === "HEAD";
      }
      function scheduleValue() {
        return {
          type: scheduleType.value,
          timezone: timezone.value,
          time: dailyTime.value || "03:00",
          intervalSeconds: Number(interval.value) || (scheduleType.value === "interval" ? 0 : 60),
          weekdays: weekdays.flatMap((el, i) => (el.checked ? [i] : [])),
          monthDays: monthDays.flatMap((el, i) => (el.checked ? [i + 1] : [])),
          expiresAt: expiry.value ? new Date(expiry.value).toISOString() : null
        };
      }
      async function refreshPreview() {
        if (!canWrite || !isCurrent()) return;
        cronPreviewController?.abort();
        const controller = new AbortController();
        cronPreviewController = controller;
        previewItems.textContent = label("calculating");
        try {
          const schedule = scheduleValue();
          const data = await request("/api/admin/cron/preview", {
            method: "POST",
            body: { schedule },
            signal: controller.signal
          });
          if (!isCurrent() || controller.signal.aborted) return;
          previewItems.replaceChildren();
          if (!data.times.length) previewItems.append(node("span", App.t("frontend.system.no_runs_before_expiration")));
          for (const time of data.times)
            previewItems.append(
              node(
                "span",
                localTime(time, schedule) + " · " + zoneOf(schedule),
                "badge badge-light-primary me-2 mb-2 fs-7 text-wrap text-start"
              )
            );
        } catch (error) {
          if (isCurrent() && !controller.signal.aborted) {
            previewItems.textContent = App.t("frontend.system.select_a_schedule_to_preview");
            App.toast(error.message || words.failed, true);
          }
        } finally {
          if (cronPreviewController === controller) cronPreviewController = null;
        }
      }
      function resetForm() {
        App.editors.close(formCard);
        cronPreviewController?.abort();
        cronPreviewController = null;
        editingId = null;
        formCard.classList.add("d-none");
        openForm.setAttribute("aria-expanded", "false");
        form.reset();
        method.value = "GET";
        timeout.value = "10";
        advanced.open = false;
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
        misfire.value = "once";
        weekdays.forEach((el, i) => {
          el.checked = i === 1;
        });
        monthDays.forEach((el, i) => {
          el.checked = i === 0;
        });
        formTitle.textContent = App.t("frontend.system.create_job");
        save.textContent = words.create;
        previewItems.textContent = App.t("frontend.system.select_a_schedule_to_preview");
        updateFields();
      }
      function editJob(job) {
        formCard.classList.remove("d-none");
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
        misfire.value = job.misfirePolicy || "once";
        cleanupDays.value = String(job.cleanup?.retentionDays || (job.task === "backup_cleanup" ? 30 : 90));
        formTitle.textContent = App.t("frontend.system.edit_job") + " · " + job.name;
        save.textContent = words.save;
        updateFields();
        refreshPreview();
        App.ui.unmount(formCard);
        App.editors.open(formCard, {
          record: true,
          title: App.t("admin.edit"),
          onClose: () => {
            App.ui.unmount(formCard);
            resetForm();
            App.ui.mount(formCard);
          }
        });
        App.ui.mount(formCard);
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
      App.ui.mount(formCard);
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (!canWrite || !isCurrent()) return;
        perform(
          async () => {
            const headerValues = {};
            for (const line of task.value === "http" ? headers.value.split("\n") : []) {
              if (!line.trim()) continue;
              const at = line.indexOf(":");
              if (at < 1) throw new Error(App.t("frontend.system.use_name_value_for_headers"));
              const key = line.slice(0, at).trim();
              if (Object.prototype.hasOwnProperty.call(headerValues, key))
                throw new Error(App.t("frontend.system.duplicate_header"));
              headerValues[key] = line.slice(at + 1).trim();
            }
            const payload = {
              name: name.value.trim(),
              task: task.value,
              enabled: enabled.checked,
              misfirePolicy: misfire.value,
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

            await request("/api/admin/cron" + (editingId ? "/" + encodeURIComponent(editingId) : ""), {
              method: editingId ? "PATCH" : "POST",
              body: payload
            });
            if (!isCurrent()) return;
            resetForm();

            await reload(true);
          },
          editingId ? words.saved : words.created,
          () => panel.querySelector("[data-cron-form-actions]")
        );
      });
      const listCard = node("div", "", "card border border-gray-200 shadow-sm");
      listCard.dataset.cronConsole = "1";
      const listHead = node("div", "", "p-4 p-lg-6");
      const toolbarRow = node("div", "", "d-flex flex-wrap gap-3 align-items-center justify-content-between mb-4");
      const refresh = button(
        App.t("frontend.system.cron_refresh"),
        async () => {
          if (!isCurrent() || refresh.disabled) return;
          refresh.disabled = true;
          try {
            await reload(true);
          } finally {
            refresh.disabled = false;
          }
        },
        "btn btn-sm btn-light-primary"
      );
      refresh.dataset.cronRefresh = "1";
      toolbarRow.append(node("h3", App.t("frontend.system.scheduled_jobs"), "fs-4 fw-bold mb-0"), refresh);
      listHead.append(toolbarRow);
      const overview = node("div", "", "cron-overview mb-5");
      listHead.append(overview);
      const metrics = new Map();
      for (const [key, color, symbol] of [
        ["total", "primary", "calendar-8"],
        ["enabled", "success", "check-circle"],
        ["running", "info", "timer"],
        ["failed", "danger", "information-2"]
      ]) {
        const tile = button("", () => applyMetric(key), "btn text-start border border-gray-200 p-3 p-md-4");
        tile.dataset.cronMetric = key;
        const caption = icon(symbol, label("metric_" + key));
        caption.classList.add("fs-7", "fw-semibold", "text-gray-700");
        caption.firstChild.classList.add("text-" + color);
        const count = node("strong", "—", "d-block fs-2x text-gray-900");
        tile.append(caption, count);
        overview.append(tile);
        metrics.set(key, { tile, count, color });
      }
      const search = input();
      search.placeholder = App.t("cron_upgrade.search");
      search.setAttribute("aria-label", search.placeholder);
      search.className = "form-control form-control-sm";
      search.type = "search";
      search.maxLength = 100;
      search.dataset.cronSearch = "1";
      const kindFilter = choices([
        ["", App.t("cron_upgrade.all_types")],
        ...Array.from(task.options).map(opt => [opt.value, opt.textContent])
      ]);
      kindFilter.value = new URLSearchParams(location.search).get("task") || "";
      const stateFilter = choices([
        ["", App.t("cron_upgrade.all_states")],
        ["success", App.t("frontend.admin_updates.success")],
        ["failed", App.t("frontend.admin_updates.failed")],
        ["running", App.t("frontend.admin_updates.running")],
        ["idle", App.t("frontend.system.idle")]
      ]);
      const enabledFilter = choices([
        ["", App.t("cron_upgrade.all_enabled")],
        ["true", App.t("activity.enabled")],
        ["false", App.t("activity.disabled")]
      ]);
      const archived = choices([
        ["0", App.t("cron_upgrade.active")],
        ["1", App.t("cron_upgrade.archived")]
      ]);
      function filterControl(el, key, title) {
        const wrap = node("div", "", "min-w-0");
        const heading = node("label", title, "fw-semibold fs-7 mb-1 text-gray-700");
        el.dataset.cronFilter = key;
        heading.htmlFor = el.id = "cron-filter-" + key;
        el.classList.remove("w-auto");
        if (el.tagName === "SELECT") el.dataset.uiSelect = el.options.length > 8 ? "search" : "";
        wrap.append(heading, el);
        return wrap;
      }
      const reset = button(label("reset"), () => applyMetric("total"), "btn btn-sm btn-light");
      reset.dataset.cronReset = "1";
      const filters = node("div", "", "cron-filters");
      filters.append(
        filterControl(search, "name", words.name),
        filterControl(kindFilter, "task", App.t("frontend.system.job_type")),
        filterControl(stateFilter, "status", label("result")),
        filterControl(enabledFilter, "enabled", label("activation")),
        filterControl(archived, "scope", label("scope")),
        reset
      );
      const toggleFilters = button(
        label("filters"),
        () => {
          const expanded = filters.classList.toggle("cron-filters-expanded");
          toggleFilters.setAttribute("aria-expanded", String(expanded));
        },
        "btn btn-sm btn-light-primary cron-filter-toggle"
      );
      toggleFilters.setAttribute("aria-expanded", "false");
      toggleFilters.setAttribute("aria-controls", "cron-filters");
      filters.id = "cron-filters";
      filters.firstElementChild.after(toggleFilters);
      listHead.append(filters);
      function updateMetrics(summary) {
        overview.hidden = archived.value === "1";
        const activeFilters = [kindFilter.value, stateFilter.value, enabledFilter.value, archived.value === "1"].filter(
          Boolean
        ).length;
        toggleFilters.textContent = label("filters") + (activeFilters ? " (" + activeFilters + ")" : "");
        const selected =
          search.value.trim() || kindFilter.value || (stateFilter.value && enabledFilter.value)
            ? ""
            : enabledFilter.value === "true"
              ? "enabled"
              : enabledFilter.value
                ? ""
                : stateFilter.value || "total";
        for (const [key, { tile, count, color }] of metrics) {
          if (summary) count.textContent = summary[key] ?? "—";
          tile.setAttribute("aria-pressed", String(selected === key));
          tile.classList.toggle("bg-light-" + color, selected === key);
          tile.classList.toggle("border-" + color, selected === key);
        }
      }
      function applyMetric(key) {
        search.value = kindFilter.value = "";
        archived.value = "0";
        stateFilter.value = ["running", "failed"].includes(key) ? key : "";
        enabledFilter.value = key === "enabled" ? "true" : "";
        return reload();
      }
      let searchTimer, pending;
      async function reload(keepPage = false) {
        if (!isCurrent()) return;
        clearTimeout(searchTimer);
        clearTimeout(pending);
        updateMetrics();
        if (keepPage) await cronInfinite?.refresh();
        else await cronInfinite?.reload();
      }
      for (const el of [kindFilter, stateFilter, enabledFilter, archived])
        el.addEventListener("change", () => reload());
      search.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(reload, 300);
      });
      updateMetrics();
      listCard.append(listHead);
      const listBody = node("div", "", "card-body px-4 px-lg-6 pt-0");
      listCard.append(listBody);
      panel.append(listCard);
      App.ui.mount(listHead);
      const wrap = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-dashed align-middle gy-5");
      t.classList.add("cron-jobs-table");
      const thead = node("thead");
      const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
      const jobColumns = [
        words.name,
        App.t("frontend.system.schedule_2"),
        label("next"),
        label("result"),
        words.actions
      ];
      jobColumns.forEach(text => tr.append(node("th", text)));
      thead.append(tr);
      t.append(thead);
      const body = node("tbody");
      body.dataset.cronJobs = "1";
      t.append(body);
      wrap.append(t);
      listBody.append(wrap);
      const mobileLabels = (row, labels) =>
        Array.from(row.cells).forEach((td, i) => {
          td.dataset.cronLabel = labels[i];
        });
      const rowFor = job => body.querySelector('[data-cron-job="' + CSS.escape(String(job._id)) + '"]');
      async function showHistory(job) {
        const row = rowFor(job);
        if (!row) return;
        const expand = row.querySelector("[data-cron-expand]");
        const existing =
          row.nextElementSibling?.dataset?.cronHistory === String(job._id) ? row.nextElementSibling : null;
        if (existing) {
          cronHistoryInfinite.get(String(job._id))?.destroy();
          cronHistoryInfinite.delete(String(job._id));
          existing.remove();
          expand?.setAttribute("aria-expanded", "false");
          return;
        }
        expand?.setAttribute("aria-expanded", "true");
        const historyRow = document.createElement("tr");
        historyRow.dataset.cronHistory = String(job._id);
        const historyCell = document.createElement("td");
        historyCell.colSpan = 5;
        historyRow.append(historyCell);
        const card = node("div", "", "card bg-light border-0 my-2");
        const cardBody = node("div", "", "card-body p-4");
        cardBody.append(node("h4", words.history + " · " + job.name, "fw-bold mb-3 text-break"));
        card.append(cardBody);
        historyCell.append(card);
        row.after(historyRow);
        const runFilters = node("div", "", "cron-run-filters mb-3");
        const resultFilter = choices([
          ["", label("all_states")],
          ...["running", "success", "failed", "interrupted"].map(state => [state, label("statuses." + state)])
        ]);
        const sourceFilter = choices([
          ["", label("all_triggers")],
          ["manual", label("manual")],
          ["scheduled", label("scheduled")]
        ]);
        runFilters.append(
          filterControl(resultFilter, "result-" + job._id, words.status),
          filterControl(sourceFilter, "trigger-" + job._id, label("trigger"))
        );
        cardBody.append(runFilters);
        App.ui.mount(runFilters);
        const wrap = node("div", "", "table-responsive");
        const historyTable = node("table", "", "table table-sm table-row-dashed align-middle mb-0");
        historyTable.classList.add("cron-runs-table");
        const head = node("thead");
        const headerRow = node("tr", "", "text-muted fs-7 text-uppercase");
        const runColumns = [words.time, words.status, "HTTP", App.t("frontend.system.duration"), words.response];
        runColumns.forEach(value => headerRow.append(node("th", value)));
        head.append(headerRow);
        historyTable.append(head);
        const historyBody = node("tbody");
        historyBody.dataset.cronRuns = String(job._id);
        historyTable.append(historyBody);
        wrap.append(historyTable);
        cardBody.append(wrap);
        const appendRuns = (runs, { target }) => {
          for (const run of runs) {
            const item = node("tr");
            item.dataset.cronRun = String(run._id);
            const stamp = node("div", formatted(run.startedAt || run.createdAt));
            if (run.trigger) stamp.append(node("small", label(run.trigger), "d-block text-muted"));
            cell(item, stamp);
            const state = node(
              "span",
              run.status === "success"
                ? App.t("frontend.admin_updates.success")
                : run.status === "running"
                  ? App.t("frontend.admin_updates.running")
                  : run.status === "interrupted"
                    ? App.t("cron_upgrade.interrupted")
                    : App.t("frontend.admin_updates.failed"),
              "badge text-wrap badge-light-" +
                ({ success: "success", running: "info", interrupted: "warning" }[run.status] || "danger")
            );
            const stateBox = node("div");
            stateBox.append(state);
            if (run.systemTaskId && hasGrant("system.read")) {
              const link = node("a", App.t("cron_upgrade.task"), "d-block mt-2 fs-8");
              link.href = "/admin?tab=tasks";
              link.title = run.systemTaskId;
              stateBox.append(link);
            }
            cell(item, stateBox);
            cell(item, run.httpStatus || "—");
            cell(item, run.durationMs == null ? "—" : run.durationMs + " ms");
            const details = node("div", "", "mw-400px text-break");
            if (run.message)
              details.append(node("div", run.message, run.status === "failed" ? "text-danger" : "text-muted"));
            if (run.response) {
              const pre = node("pre", run.response, "bg-light-primary p-3 rounded mt-2 mb-0 text-wrap");
              pre.style.maxHeight = "180px";
              pre.style.overflow = "auto";
              const disclosure = node("details");
              disclosure.append(node("summary", label("response"), "text-primary cursor-pointer fw-semibold"), pre);
              details.append(disclosure);
            }
            cell(item, details);
            mobileLabels(item, runColumns);
            target.append(item);
          }
        };
        const handle = App.ui.dataTable({
          tableId: "admin.cron-runs",
          search: true,
          target: historyBody,
          mode: "cursor",
          isActive: () => ctx.isActive("cron") && generation === cronGeneration && historyRow.isConnected,
          fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
            const query = new URLSearchParams({ limit, paged: "1", q: filters.q || "" });
            if (resultFilter.value) query.set("status", resultFilter.value);
            if (sourceFilter.value) query.set("trigger", sourceFilter.value);
            if (numbered) query.set("page", page);
            else if (cursor) query.set("cursor", cursor);
            return request("/api/admin/cron/" + encodeURIComponent(job._id) + "/runs?" + query, { signal });
          },
          append: appendRuns
        });
        for (const el of [resultFilter, sourceFilter]) el.addEventListener("change", () => handle.reload());
        cronHistoryInfinite.set(String(job._id), {
          row: historyRow,
          destroy() {
            App.ui.unmount(runFilters);
            handle.destroy();
          }
        });
        await handle.ready;
      }
      const appendJobs = (items, { target, preset }) => {
        for (const job of items) {
          const row = node("tr");
          row.dataset.cronJob = String(job._id);
          const info = node("div");
          const taskLabel =
            job.task === "http"
              ? "HTTP(S) · " + (job.request?.method || "GET")
              : job.task === "tmproxy"
                ? App.t("frontend.system.tmproxy_refresh")
                : Array.from(task.options).find(opt => opt.value === job.task)?.textContent || job.task;
          const retention =
            cleanupTasks.includes(job.task) && job.cleanup?.retentionDays
              ? " · " + App.t("frontend.system.retention_days") + " " + job.cleanup.retentionDays
              : "";
          info.append(
            node("div", job.name, "fw-bold text-gray-900 text-break"),
            node("span", taskLabel + retention, "text-muted d-block fs-7 mt-1 text-break"),
            node(
              "span",
              job.archivedAt ? label("archived") : App.t(job.enabled ? "activity.enabled" : "activity.disabled"),
              "badge mt-2 " + (job.enabled && !job.archivedAt ? "badge-light-success" : "badge-light-secondary")
            )
          );
          if (preset === "subtable") {
            const expand = button(words.history, () => showHistory(job), "btn btn-sm btn-light-primary mt-2");
            expand.dataset.cronExpand = String(job._id);
            expand.setAttribute("aria-expanded", "false");
            info.append(expand);
          }
          cell(row, info);
          const scheduleName =
            {
              interval:
                App.t("frontend.system.every") +
                " " +
                (job.schedule?.intervalSeconds ??
                  Math.max(5, Math.round(Number(job.schedule?.intervalMinutes || 1) * 60))) +
                " " +
                App.t("frontend.system.sec"),
              daily: App.t("frontend.system.daily"),
              weekly: App.t("frontend.system.weekly"),
              monthly: App.t("frontend.system.monthly")
            }[job.schedule?.type] || "";
          const scheduleInfo = node("div", "", "text-break");
          const schedule = job.schedule;
          const days =
            schedule?.type === "weekly"
              ? schedule.weekdays?.map(day => dayNames[day])
              : schedule?.type === "monthly"
                ? schedule.monthDays
                : [];
          scheduleInfo.append(node("div", scheduleName, "fw-semibold"));
          if (days?.length) scheduleInfo.append(node("div", days.join(", "), "fs-7"));
          if (schedule?.type !== "interval") scheduleInfo.append(node("small", schedule?.time, "text-muted"));
          cell(row, scheduleInfo);
          const next = node("div", job.enabled ? localTime(job.nextRunAt, schedule) : "—", "fw-semibold");
          next.append(node("small", zoneOf(schedule), "text-muted d-block text-break"));
          cell(row, next);
          const status = node(
            "span",
            {
              idle: App.t("frontend.system.idle"),
              running: App.t("frontend.admin_updates.running"),
              success: App.t("frontend.admin_updates.success"),
              failed: App.t("frontend.admin_updates.failed")
            }[job.lastStatus] || job.lastStatus,
            "badge badge-light-" +
              { success: "success", failed: "danger", running: "warning", idle: "secondary" }[job.lastStatus]
          );
          const statusBox = node("div");
          statusBox.append(status);
          if (job.lastStatus === "running" && job.runStartedAt)
            statusBox.append(node("small", formatted(job.runStartedAt), "text-muted d-block mt-1"));
          else if (job.lastRunAt)
            statusBox.append(
              node(
                "div",
                formatted(job.lastRunAt) +
                  (job.lastHttpStatus ? " · HTTP " + job.lastHttpStatus : "") +
                  (job.lastDurationMs == null ? "" : " · " + job.lastDurationMs + " ms"),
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
                      await reload(true);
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
                      const result = await request("/api/admin/cron/" + job._id + "/run", {
                        method: "POST",
                        body: { background: true }
                      });
                      if (result.lastStatus === "failed") throw new Error(result.lastMessage || words.failed);
                      await reload(true);
                    },
                    label("accepted"),
                    () => panel.querySelector("[data-cron-form-actions]")
                  )
              },
              {
                label: App.t("cron_upgrade.preview"),
                readOnly: true,
                action: async () => {
                  const result = await request("/api/admin/cron/preview", {
                    method: "POST",
                    body: { schedule: job.schedule }
                  });
                  if (isCurrent())
                    await App.alert(
                      result.times.length
                        ? [zoneOf(job.schedule), ...result.times.map(time => localTime(time, job.schedule))].join("\n")
                        : App.t("frontend.system.no_runs_before_expiration")
                    );
                }
              },
              ...(job.archivedAt
                ? [
                    {
                      label: App.t("cron_upgrade.restore"),
                      action: async () => {
                        await request("/api/admin/cron/" + job._id, {
                          method: "PATCH",
                          body: { archived: false, enabled: false }
                        });
                        await reload();
                      }
                    }
                  ]
                : []),
              { label: words.history, action: () => showHistory(job) },
              { divider: true },
              {
                label: App.t("cron_upgrade.archive"),
                danger: true,
                action: async () => {
                  const trash = job.task === "http" && hasGrant("trash.write");
                  if (
                    !(await App.confirm(label(trash ? "confirm_trash" : "confirm_archive") + " · " + job.name)) ||
                    !isCurrent()
                  )
                    return;
                  perform(
                    async () => {
                      await request("/api/admin/cron/" + job._id, { method: "DELETE" });
                      if (!isCurrent()) return;
                      await reload(true);
                    },
                    trash ? App.t("frontend.trash.moved_to_trash") : label("archived"),
                    actions
                  );
                }
              }
            ].filter(
              item =>
                ((canWrite && job.lastStatus !== "running") || item.readOnly || item.label === words.history) &&
                (!job.archivedAt ||
                  item.readOnly ||
                  item.label === words.history ||
                  item.label === App.t("cron_upgrade.restore"))
            ),
            { label: words.actions }
          );
          cell(row, actions);
          mobileLabels(row, jobColumns);
          target.append(row);
        }
      };
      cronInfinite = App.ui.dataTable({
        tableId: "admin.cron",
        target: body,
        mode: "cursor",
        isActive: () => ctx.isActive("cron") && generation === cronGeneration && listCard.isConnected,
        fetchPage: ({ page, cursor, limit, signal, numbered }) => {
          const query = new URLSearchParams({
            limit: String(limit),
            q: search.value.trim(),
            task: kindFilter.value,
            status: stateFilter.value,
            enabled: enabledFilter.value,
            archived: archived.value
          });
          if (numbered) query.set("page", page);
          else if (cursor) query.set("cursor", cursor);
          if (!cursor && archived.value === "0") query.set("overview", "1");
          return request("/api/admin/cron?" + query, { signal }).then(result => {
            if (isCurrent() && !signal.aborted && result.summary) updateMetrics(result.summary);
            return result;
          });
        },
        beforeRender() {
          for (const handle of cronHistoryInfinite.values()) handle.destroy();
          cronHistoryInfinite.clear();
          body.querySelectorAll("[data-cron-history]").forEach(row => row.remove());
          body.querySelectorAll("[data-cron-expand]").forEach(button => button.setAttribute("aria-expanded", "false"));
        },
        afterRender() {
          for (const [id, handle] of cronHistoryInfinite) {
            // DataTables detaches extra detail rows when appending a cursor batch.
            const owner = rowFor({ _id: id });
            if (owner) {
              if (owner.nextElementSibling !== handle.row) owner.after(handle.row);
              continue;
            }
            handle.destroy();
            cronHistoryInfinite.delete(id);
          }
        },
        append: appendJobs
      });

      const update = () => {
        clearTimeout(pending);
        pending = setTimeout(() => {
          if (isCurrent()) reload(true).catch(error => App.toast(error.message, true));
        }, 150);
      };
      App.socket?.on("cron:changed", update);
      App.socket?.on("connect", update);
      cronLiveCleanup = () => {
        clearTimeout(searchTimer);
        clearTimeout(pending);
        App.socket?.off("cron:changed", update);
        App.socket?.off("connect", update);
        App.editors.close(formCard);
        App.ui.unmount(formCard);
        App.ui.unmount(listHead);
      };
      await cronInfinite.ready;
    }
    async function backups() {
      backupController?.abort();
      backupRecoveryCleanup?.();
      backupRecoveryCleanup = null;
      backupOffsiteCleanup?.();
      backupOffsiteCleanup = null;
      backupInfinite?.destroy();
      backupInfinite = null;
      const controller = new AbortController();
      backupController = controller;
      const generation = ++backupGeneration;
      const active = () => ctx.isActive("backups") && generation === backupGeneration && !controller.signal.aborted;
      const canWrite = hasGrant("backups.write");
      const read = async (url, options = {}) => {
        const result = await request(url, { ...options, signal: options.signal || controller.signal });
        if (!active()) throw new DOMException("View disposed", "AbortError");
        return result;
      };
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
                if (active()) await backups();
              },
              words.created,
              () => panel.querySelector("[data-backup-toolbar]")
            ),
          "btn btn-primary"
        )
      );
      if (!canWrite && !hasGrant("backups.create")) toolbar.querySelector("button")?.remove();
      panel.append(toolbar);
      const centerLabel = (key, vars) => App.t(["recovery_center", key].join("."), vars);
      const overview = window.AdminReleaseProgress?.recoveryOverview?.({
        tab: "backups",
        vi,
        canReadUpdates: hasGrant("updates.read"),
        canReadBackups: true,
        canReadTasks: hasGrant("tasks.read") || hasGrant("system.read"),
        active,
        signal: controller.signal
      });
      if (overview) panel.append(overview.element);
      const recoveryHost = node("div");
      panel.append(recoveryHost);
      backupRecoveryCleanup = await window.renderBackupRecovery(recoveryHost, {
        request,
        active,
        canUpload: canWrite || hasGrant("backups.upload"),
        reload: backups
      });
      if (!active()) {
        backupRecoveryCleanup?.();
        return;
      }

      try {
        const dr = await read("/api/admin/backups/disaster-recovery/status");
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
        const cardBody = node("div", "", "card-body p-5 p-lg-6");
        const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-5");
        const intro = node("div");
        intro.append(
          node("h3", App.t("frontend.system.disaster_recovery"), "fs-4 fw-bold mb-1"),
          node(
            "p",
            App.t("frontend.system.track_rpo_rto_and_drill_full_mongodb_source_uploads_custom_and_ad"),
            "text-muted mb-0"
          )
        );
        const runDrill = async source => {
          try {
            const result = await request("/api/admin/backups/disaster-recovery/drill", {
              method: "POST",
              body: { source }
            });
            if (active())
              App.toast(
                App.t("frontend.system.dr_drill_succeeded_seconds", { value: Math.round(result.durationMs / 1000) })
              );
            if (active()) await backups();
          } catch (error) {
            if (active()) App.toast(error.message, true);
          }
        };
        header.append(
          intro,
          App.actionMenu(
            [
              {
                label: App.t("frontend.system.run_local_restore_drill"),
                action: () => runDrill("local")
              },
              ...(dr.offsite?.configured
                ? [
                    {
                      label: App.t("frontend.system.run_offsite_restore_drill"),
                      action: () => runDrill("offsite")
                    }
                  ]
                : [])
            ],
            { label: App.t("frontend.system.run_drill") }
          )
        );
        cardBody.append(header);

        const grid = node("div", "", "row g-4");
        const metric = (label, value, ok, detail) => {
          const col = node("div", "", "col-12 col-md-6 col-xl-4");
          const box = node("div", "", "border rounded p-4 h-100");
          const top = node("div", "", "d-flex align-items-center justify-content-between gap-2 mb-2");
          top.append(
            node("span", label, "text-muted fs-7 fw-semibold"),
            node(
              "span",
              ok ? App.t("frontend.system.ok") : App.t("frontend.system.attention"),
              "badge " + (ok ? "badge-light-success" : "badge-light-warning")
            )
          );
          box.append(
            top,
            node("div", value, "fs-4 fw-bold text-gray-900"),
            node("div", detail || "", "text-muted fs-8 mt-1 text-break")
          );
          col.append(box);
          return col;
        };
        const latest = dr.local?.latest;
        const lastDrill = dr.drill?.last;
        const acceptance = dr.operations?.acceptance;
        const real = acceptance?.environment === "production";
        const timeMs = value =>
          Number.isFinite(value)
            ? centerLabel("seconds", { seconds: (value / 1000).toFixed(1) })
            : centerLabel("unknown");
        const ageHours = value =>
          Number.isFinite(value)
            ? centerLabel("age", { hours: Math.max(0, value).toFixed(1) })
            : centerLabel("unknown");
        grid.append(
          metric(
            "RPO",
            ageHours(latest?.ageHours) + " / " + (dr.targets?.rpoHours || 24) + " h",
            dr.local?.verifiedRpoMet === true,
            latest?.createdAt ? formatted(latest.createdAt) : App.t("frontend.system.no_dr_ready_backup")
          ),
          metric(
            App.t("frontend.system.drill_duration"),
            timeMs(lastDrill?.durationMs),
            lastDrill?.evidenceVersion === 2 && lastDrill?.status === "success" && lastDrill?.rtoMet === true,
            lastDrill?.checkedAt ? formatted(lastDrill.checkedAt) : App.t("frontend.system.no_drill_yet")
          ),
          metric(
            App.t("frontend.system.latest_backup"),
            dr.local?.verified ? App.t("frontend.system.drilled") : App.t("frontend.system.not_drilled"),
            dr.local?.verified === true,
            latest?.application?.version ? "Core " + latest.application.version : latest?.id || "—"
          ),
          metric(
            "Offsite",
            dr.offsite?.state === "verified" ? App.t("frontend.system.verified") : App.t("frontend.system.unverified"),
            dr.offsite?.rpoMet === true,
            ageHours(dr.offsite?.ageHours) + " · " + (dr.offsite?.latest?.id || "—")
          ),
          metric(
            centerLabel("service_rto"),
            timeMs(acceptance?.fullServiceRtoMs),
            real && acceptance.rtoMet,
            centerLabel("target_minutes", { minutes: dr.targets?.rtoMinutes || 120 })
          ),
          metric(
            centerLabel("escrow"),
            real ? App.t("frontend.system.verified") : centerLabel(acceptance ? "lab" : "unknown"),
            real,
            acceptance ? formatted(acceptance.openedAt) : centerLabel("escrow_needed")
          )
        );
        cardBody.append(grid);
        cardBody.append(
          node(
            "p",
            acceptance
              ? centerLabel("dr_details", {
                  at: formatted(acceptance.acceptedAt),
                  name: acceptance.approver,
                  id: acceptance.backupId,
                  sha: acceptance.releaseSha.slice(0, 12),
                  version: acceptance.keyVersion,
                  loss: timeMs(acceptance.rpoMs),
                  files: timeMs(acceptance.dataFilesRtoMs)
                })
              : App.t("frontend.system.full_service_rto_not_measured_decryptability_on_this_vps_does_not"),
            "text-muted mt-4 mb-2 text-break"
          )
        );
        const blockerLabels = {
          local_recovery_point_missing_or_stale: App.t("frontend.system.local_point_missing_or_stale"),
          latest_local_point_not_drilled: App.t("frontend.system.latest_local_point_not_drilled"),
          offsite_not_configured: App.t("frontend.system.offsite_not_configured"),
          offsite_recovery_point_not_verified_or_stale: App.t("frontend.system.offsite_point_unverified_or_stale"),
          external_key_escrow_unverified: App.t("frontend.system.external_key_escrow_unverified"),
          full_service_rto_not_measured: App.t("frontend.system.full_service_rto_not_measured"),
          insufficient_capacity: App.t("backup_recovery.insufficient_capacity"),
          full_service_rto_exceeded: centerLabel("rto_exceeded"),
          incident_rpo_exceeded: centerLabel("rpo_exceeded"),
          lab_evidence_only: centerLabel("lab_only")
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
              App.t("frontend.system.evidence") +
                evidence.backupId +
                " · " +
                evidence.collections +
                " collections · " +
                evidence.documents +
                " documents · " +
                evidence.credentials?.encrypted +
                App.t("frontend.system.decrypted_encrypted_values"),
              "text-muted mt-3 mb-0"
            )
          );
        if (!canWrite) header.querySelector(".dropdown")?.remove();
        if (canWrite || hasGrant("backups.verify")) {
          const upload = button(
            centerLabel("accept_receipt"),
            async () => {
              const choice = await window.Swal.fire({
                title: centerLabel("accept_receipt"),
                text: centerLabel("receipt_help"),
                input: "file",
                inputAttributes: { accept: ".json,application/json" },
                showCancelButton: true,
                inputValidator: file => (file?.size && file.size <= 16384 ? undefined : centerLabel("receipt_invalid"))
              });
              if (!choice.isConfirmed || !active()) return;
              let body;
              try {
                body = JSON.parse(await choice.value.text());
                if (!body?.proof || typeof body.signature !== "string" || Object.keys(body).length !== 2) throw Error();
              } catch {
                App.toast(centerLabel("receipt_invalid"), true);
                return;
              }
              if (!active() || !(await App.ensureRecentAuth()) || !active()) return;
              try {
                await request("/api/admin/backups/disaster-recovery/acceptance", { method: "POST", body });
                if (active()) await backups();
              } catch (error) {
                if (active()) App.toast(error.message, true);
              }
            },
            "btn btn-sm btn-light-primary mt-3"
          );
          cardBody.append(upload);
        }
        card.dataset.backupDr = "1";
        card.append(cardBody);
        panel.append(card);
      } catch (error) {
        if (active()) note(error.message, true);
        if (!active()) return;
      }

      if (!active()) return;

      const searchForm = node("form", "", "row g-3 mb-4 align-items-end");
      searchForm.dataset.backupFilters = "";
      const controls = {};
      function field(key, type) {
        const group = node("div", "", "col-12 col-sm-6 col-xl");
        const label = node("label", centerLabel(key), "form-label fw-semibold");
        const input = node(
          type === "select" ? "select" : "input",
          "",
          type === "select" ? "form-select form-select-sm" : "form-control form-control-sm"
        );
        if (type !== "select") input.type = type;
        input.id = "backup-filter-" + key;
        label.htmlFor = input.id;
        controls[key] = input;
        group.append(label, input);
        searchForm.append(group);
        return input;
      }
      const origin = field("origin", "select");
      for (const key of ["", "manual", "scheduled", "release", "recovery", "import", "other"]) {
        const option = node("option", centerLabel("origin_" + (key || "all")));
        option.value = key;
        origin.append(option);
      }
      const shaFilter = field("sha", "text");
      shaFilter.pattern = "[0-9a-fA-F]{4,40}";
      shaFilter.maxLength = 40;
      field("since", "date");
      field("until", "date");
      const filterActions = node("div", "", "col-auto d-flex gap-2");
      const apply = node("button", centerLabel("filter"), "btn btn-sm btn-light-primary");
      apply.type = "submit";
      const reset = node("button", centerLabel("reset"), "btn btn-sm btn-light");
      reset.type = "reset";
      filterActions.append(apply, reset);
      searchForm.append(filterActions);
      searchForm.onsubmit = event => {
        event.preventDefault();
        const query = Object.fromEntries(
          Object.entries(controls)
            .filter(([, input]) => input.value)
            .map(([k, input]) => [k, input.value])
        );
        void backupInfinite?.reload(query);
      };
      searchForm.onreset = () => void backupInfinite?.reload({ q: "" });
      panel.append(searchForm);
      const body = table([
        App.t("frontend.system.backup_2"),
        words.time,
        App.t("frontend.core_platform.size"),
        words.actions
      ]);
      body.dataset.backupItems = "1";
      body.closest("table").style.minWidth = "640px";
      const refresh = button(
        App.t("frontend.system.backup_refresh"),
        () => {
          if (active()) void backups();
        },
        "btn btn-sm btn-light-primary"
      );
      refresh.dataset.backupRefresh = "1";
      toolbar.append(refresh);
      if (hasGrant("backups.delete")) {
        const prune = button(
          centerLabel("prune_local"),
          async () => {
            if (prune.disabled || !active()) return;
            prune.disabled = true;
            try {
              const text = await App.prompt(centerLabel("prune_keep"), "14");
              if (text === null || !active()) return;
              const result = await window.AdminReleaseProgress.reviewPrune({ keep: Number(text), request, active });
              if (!result || !active()) return;
              App.toast(centerLabel("pruned", { count: result.removed.length }));
              await backups();
            } catch (error) {
              if (active()) App.toast(error.message, true);
            } finally {
              prune.disabled = false;
            }
          },
          "btn btn-sm btn-light-warning"
        );
        prune.dataset.backupPrune = "";
        toolbar.append(prune);
      }
      const trashNotice = node("div", "", "d-flex flex-wrap align-items-center gap-2");
      panel.append(trashNotice);
      const canRestoreTrash = hasGrant("backups.restore") && hasGrant("trash.write");
      let refreshLocalTrash = () => {};
      async function restoreLocalBackup(handle, control) {
        control.disabled = true;
        try {
          if (
            !(await App.confirm(App.t("frontend.trash.local_backup_restore_confirm"))) ||
            !(await App.ensureRecentAuth()) ||
            !active()
          )
            return;
          await request("/api/admin/backups/trash/" + encodeURIComponent(handle) + "/restore", {
            method: "POST",
            body: {}
          });
          if (!active()) return;
          trashNotice.replaceChildren();
          note(App.t("frontend.trash.local_backup_returned"));
          refreshLocalTrash();
          await backupInfinite.refresh();
        } catch (error) {
          if (active()) note(error.message, true);
        } finally {
          control.disabled = false;
        }
      }
      async function verifyLocalBackup(id, control) {
        control.disabled = true;
        try {
          await request("/api/admin/backups/" + encodeURIComponent(id) + "/verify", { method: "POST", body: {} });
          if (!active()) return;
          App.toast(App.t("frontend.system.mongodb_source_and_runtime_archives_verified_successfully_in_isol"));
          await backupInfinite.refresh();
        } catch (error) {
          if (active()) App.toast(error.message, true);
        } finally {
          control.disabled = false;
        }
      }
      if (hasGrant("trash.read")) {
        const trashSection = node("details", "", "card border p-4 mb-4");
        trashSection.dataset.localBackupTrash = "";
        trashSection.append(node("summary", App.t("frontend.trash.local_backup_trash"), "fw-semibold cursor-pointer"));
        const trashList = node("div", "", "mt-3");
        const trashMore = button(
          App.t("login_security.refresh"),
          () => loadTrash(true),
          "btn btn-sm btn-light-primary mt-2"
        );
        let trashCursor = null,
          trashRequest = null,
          trashLoaded = false;
        async function loadTrash(reset) {
          if (!active() || (trashRequest && !reset)) return;
          trashRequest?.abort();
          const loading = new AbortController();
          trashRequest = loading;
          trashMore.disabled = true;
          try {
            const data = await read(
              "/api/admin/backups/trash?" +
                new URLSearchParams({ limit: "10", ...(!reset && trashCursor ? { cursor: trashCursor } : {}) }),
              { signal: AbortSignal.any([controller.signal, loading.signal]) }
            );
            if (loading.signal.aborted) return;
            if (reset) trashList.replaceChildren();
            trashLoaded = true;
            trashCursor = data.nextCursor;
            for (const item of data.items) {
              const row = node(
                "div",
                "",
                "d-flex flex-wrap align-items-center justify-content-between gap-2 border-bottom py-2"
              );
              row.append(node("span", item.id + " · " + formatted(item.deletedAt), "text-break"));
              if (!item.purgePending && canRestoreTrash) {
                const restoreButton = button(
                  App.t("admin.restore"),
                  () => restoreLocalBackup(item.handle, restoreButton),
                  "btn btn-sm btn-light-primary"
                );
                restoreButton.dataset.localBackupRestore = "";
                row.append(restoreButton);
              }
              if (item.purgePending)
                row.append(node("span", App.t("frontend.trash.backup_purge_pending"), "text-warning"));
              if (item.purgeAllowed && hasGrant("backups.delete") && hasGrant("trash.write")) {
                const purgeButton = button(
                  App.t("frontend.trash.delete_forever"),
                  async () => {
                    if (
                      !(await App.confirm(
                        App.t("frontend.trash.delete_forever_this_cannot_be_undone") + "\n" + item.id
                      )) ||
                      !(await App.ensureRecentAuth()) ||
                      !active()
                    )
                      return;
                    purgeButton.disabled = true;
                    try {
                      await request("/api/admin/backups/trash/" + encodeURIComponent(item.handle) + "/purge", {
                        method: "POST",
                        body: { confirm: "PURGE " + item.handle }
                      });
                      if (active()) await backups();
                    } catch (error) {
                      if (active()) {
                        note(error.message, true);
                        await loadTrash(true);
                      }
                    } finally {
                      purgeButton.disabled = false;
                    }
                  },
                  "btn btn-sm btn-light-danger"
                );
                purgeButton.dataset.localBackupPurge = "";
                row.append(purgeButton);
              } else if (hasGrant("backups.delete") && hasGrant("trash.write")) {
                const earlyButton = button(
                  App.t("frontend.trash.local_backup_purge_early"),
                  async () => {
                    const url = "/api/admin/backups/trash/" + encodeURIComponent(item.handle) + "/early-purge";
                    earlyButton.disabled = true;
                    try {
                      const preview = await read(url + "-preview");
                      const warning = App.t("frontend.trash.local_backup_purge_early_confirm", {
                        backup: preview.id,
                        replacement: preview.replacement,
                        size:
                          preview.estimatedBytes === null
                            ? App.t("frontend.trash.local_backup_size_unknown")
                            : formatBytes(preview.estimatedBytes)
                      });
                      if (!(await App.confirm(warning)) || !active()) return;
                      if (
                        !(await App.ensureRecentAuth({
                          sensitive: true,
                          strict: true,
                          force: true,
                          signal: controller.signal
                        })) ||
                        !active()
                      )
                        return;
                      await request(url, {
                        method: "POST",
                        body: { confirm: "PURGE EARLY " + item.handle, replacement: preview.replacement }
                      });
                      if (active()) {
                        App.toast(App.t("frontend.trash.local_backup_purge_early_done"));
                        await loadTrash(true);
                      }
                    } catch (error) {
                      if (active()) App.toast(error.message, true);
                    } finally {
                      earlyButton.disabled = false;
                    }
                  },
                  "btn btn-sm btn-light-danger"
                );
                earlyButton.dataset.localBackupEarlyPurge = "";
                row.append(earlyButton);
              }
              trashList.append(row);
            }
            if (!trashList.childElementCount)
              trashList.append(
                node("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted")
              );
            trashMore.textContent = App.t(trashCursor ? "frontend.trash.local_backup_more" : "login_security.refresh");
          } catch (error) {
            if (active() && !loading.signal.aborted) note(error.message, true);
          } finally {
            if (trashRequest === loading) {
              trashRequest = null;
              trashMore.disabled = false;
            }
          }
        }
        refreshLocalTrash = () => {
          trashLoaded = false;
          if (trashSection.open) void loadTrash(true);
          else trashRequest?.abort();
        };
        trashMore.onclick = () => void loadTrash(!trashCursor);
        trashSection.addEventListener("toggle", () => {
          if (trashSection.open && !trashLoaded) void loadTrash(true);
        });
        const previewStatus = node("p", "", "text-muted small text-break");
        const previewButton = button(
          App.t("frontend.trash.retention_preview"),
          async () => {
            previewButton.disabled = true;
            try {
              const data = await read("/api/admin/backups/trash-retention?kind=local");
              if (!active()) return;
              previewStatus.textContent =
                App.t("frontend.trash.retention_preview_result", {
                  mode: data.mode,
                  days: data.days,
                  scanned: data.scanned,
                  eligible: data.ageEligible,
                  pending: data.pendingManual
                }) +
                (!data.valid || !data.supported || data.truncated
                  ? " · " + App.t("frontend.trash.retention_preview_blocked")
                  : "");
            } catch (error) {
              if (active()) note(error.message, true);
            } finally {
              previewButton.disabled = false;
            }
          },
          "btn btn-sm btn-light-primary mb-2"
        );
        previewButton.dataset.localBackupRetentionPreview = "";
        previewStatus.dataset.localBackupRetentionResult = "";
        trashSection.append(
          node("p", App.t("frontend.trash.local_backup_note"), "text-muted mt-3"),
          previewButton,
          previewStatus,
          trashList,
          trashMore
        );
        panel.append(trashSection);
      }
      const offsiteHost = node("div");
      panel.append(offsiteHost);
      void window
        .renderOffsiteSettings(offsiteHost, vi, {
          canWrite,
          hasGrant,
          isActive: active,
          onCleanup: cleanup => {
            backupOffsiteCleanup = cleanup;
          },
          request: async (url, options = {}) => ({
            data: await (["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase())
              ? read(url, options)
              : request(url, options))
          })
        })
        .catch(error => {
          if (active()) note(error.message, true);
        });
      const archiveLabels = {
        newest: App.t("frontend.trash.local_backup_protected_newest"),
        verified: App.t("frontend.trash.local_backup_protected_verified"),
        recoveryJob: App.t("frontend.trash.local_backup_protected_recovery"),
        verification: App.t("frontend.trash.local_backup_replacement_unverified"),
        cluster: App.t("admin.backup_single_node_required")
      };
      const appendItems = (items, { target }) => {
        for (const item of items) {
          const row = document.createElement("tr");
          row.dataset.backupItem = item.id;
          const identity = node("div");
          identity.append(
            node(
              "div",
              App.t("frontend.system.backup_3") + (item.createdAt ? formatted(item.createdAt) : item.id),
              "fw-semibold text-gray-900"
            ),
            node("div", item.reason || item.id, "text-muted fs-8 text-break")
          );
          if (item.origin) {
            const detail = node("div", "", "d-flex flex-wrap gap-2 align-items-center mt-2");
            detail.append(node("span", centerLabel("origin_" + item.origin), "badge badge-light-primary"));
            if (item.releaseSha) {
              const sha = node("span", item.releaseSha.slice(0, 12), "font-monospace text-muted fs-8");
              sha.title = item.releaseSha;
              detail.append(sha);
            }
            const proof = item.evidence;
            const checked = proof?.recoveryReady && proof.isolated;
            const status = node(
              "span",
              centerLabel(checked ? "checked" : proof ? "changed" : "unknown"),
              "badge " + (checked ? "badge-light-success" : "badge-light-warning")
            );
            detail.append(status);
            identity.append(detail);
            if (proof?.checkedAt)
              identity.append(
                node(
                  "div",
                  formatted(proof.checkedAt) + (proof.credentials && checked ? " · " + centerLabel("decrypt_ok") : ""),
                  "text-muted fs-8 mt-1 text-break"
                )
              );
          }
          const archiveBlock = item.archiveBlock;
          if (archiveBlock) {
            const protection = node("div", archiveLabels[archiveBlock.reason], "text-muted fs-8");
            protection.dataset.localBackupProtection = "";
            identity.append(protection);
          }
          cell(row, identity).dataset.tableExport = item.id;
          cell(row, formatted(item.createdAt)).dataset.tableExport = item.createdAt || "";
          cell(row, formatBytes(item.sizeBytes)).dataset.tableExport = String(item.sizeBytes ?? "");
          const downloadArchive = async () => {
            try {
              if (!(await App.ensureRecentAuth()) || !active() || !row.isConnected) return;
              const link = document.createElement("a");
              link.href = "/api/admin/backups/" + encodeURIComponent(item.id) + "/download";
              link.download = "";
              link.click();
            } catch (error) {
              if (active()) note(error.message, true);
            }
          };
          let actions;
          actions = App.actionMenu(
            [
              {
                label: words.inspect,
                readOnly: true,
                action: async () => {
                  try {
                    const info = await read("/api/admin/backups/" + encodeURIComponent(item.id) + "/inspect");
                    if (!active()) return;
                    const record = node("section");
                    const grid = node("dl", "", "row g-3");
                    const cells = [
                      [App.t("backup_recovery.backup"), info.id || item.id],
                      [words.time, formatted(item.createdAt)],
                      [App.t("frontend.core_platform.size"), formatBytes(item.sizeBytes)],
                      [App.t("backup_recovery.target"), info.recovery?.application?.release?.releaseSha || "—"],
                      [
                        App.t("backup_recovery.status"),
                        App.t(info.verification ? "backup_recovery.verified" : "backup_recovery.unverified")
                      ],
                      [
                        App.t("backup_recovery.provenance"),
                        App.t(info.provenance?.trusted ? "backup_recovery.trusted" : "backup_recovery.untrusted")
                      ]
                    ];
                    for (const [label, value] of cells) {
                      const col = node("div", "", "col-12 col-md-6");
                      col.append(node("dt", label, "text-muted fs-7"), node("dd", value, "fw-semibold text-break"));
                      grid.append(col);
                    }
                    record.append(grid);
                    if (info.collections?.length) {
                      const entries = node("ul", "", "list-group");
                      for (const collection of info.collections) {
                        const entry = node("li", "", "list-group-item d-flex flex-wrap justify-content-between gap-2");
                        entry.append(
                          node("span", collection.name, "text-break"),
                          node("span", String(collection.documents))
                        );
                        entries.append(entry);
                      }
                      record.append(node("h3", App.t("admin_p0.backup_collections"), "fs-5"), entries);
                    }
                    panel.append(record);
                    App.editors.open(record, {
                      record: true,
                      title: words.inspect,
                      trigger: actions.querySelector("button"),
                      onClose: () => record.remove()
                    });
                  } catch (error) {
                    if (active() && error.name !== "AbortError") note(error.message, true);
                  }
                }
              },
              {
                label: App.t("backup_recovery.restore"),
                grant: "backups.restore",
                action: async () => {
                  try {
                    await window.openBackupRestore(item.id, { request, active });
                  } catch (error) {
                    if (active()) App.toast(error.message, true);
                  }
                }
              },
              {
                grant: "backups.verify",
                label: App.t("frontend.system.verify_isolated_restore"),
                action: (_event, control) => verifyLocalBackup(item.id, control)
              },
              {
                label: App.t("frontend.system.upload_offsite"),
                action: async () => {
                  try {
                    await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/offsite", {
                      method: "POST",
                      body: {}
                    });
                    if (active()) App.toast(App.t("frontend.system.encrypted_snapshot_uploaded"));
                  } catch (error) {
                    if (active()) App.toast(error.message, true);
                  }
                }
              },
              hasGrant("backups.download") && {
                grant: "backups.download",
                label: App.t("addons.public_note_download"),
                action: downloadArchive
              },
              { divider: true },
              archiveBlock?.verifyId && {
                label: App.t("frontend.trash.local_backup_verify_replacement"),
                grant: "backups.verify",
                trashRequired: true,
                action: (_event, control) => verifyLocalBackup(archiveBlock.verifyId, control)
              },
              !archiveBlock && {
                label: App.t("frontend.trash.local_backup_move"),
                grant: "backups.delete",
                trashRequired: true,
                danger: true,
                action: async (_event, control) => {
                  control.disabled = true;
                  try {
                    if (
                      !hasGrant("trash.write") ||
                      !(await App.confirm(App.t("frontend.trash.local_backup_confirm") + "\n" + item.id)) ||
                      !(await App.ensureRecentAuth()) ||
                      !active()
                    )
                      return;
                    const result = await request("/api/admin/backups/" + encodeURIComponent(item.id), {
                      method: "DELETE"
                    });
                    if (!active()) return;
                    const message = node("span", App.t("frontend.trash.moved_to_trash") + " · " + item.id);
                    message.setAttribute("role", "status");
                    trashNotice.replaceChildren(message);
                    if (canRestoreTrash) {
                      const undo = button(
                        App.t("frontend.trash.local_backup_undo"),
                        () => restoreLocalBackup(result.handle, undo),
                        "btn btn-sm btn-light-primary"
                      );
                      undo.dataset.localBackupUndo = "";
                      trashNotice.append(undo);
                    }
                    refreshLocalTrash();
                    await backupInfinite.refresh();
                  } catch (error) {
                    if (active()) {
                      note(error.message, true);
                      await backupInfinite.refresh();
                    }
                  } finally {
                    control.disabled = false;
                  }
                }
              }
            ].filter(
              item =>
                item &&
                (!item.trashRequired || hasGrant("trash.write")) &&
                (canWrite || item.readOnly || (item.grant && hasGrant(item.grant)))
            ),
            { label: words.actions }
          );

          const actionCell = node("div", "", "d-flex flex-wrap align-items-center gap-2");
          if (hasGrant("backups.download"))
            actionCell.append(
              button(App.t("addons.public_note_download"), downloadArchive, "btn btn-sm btn-light-primary")
            );
          actionCell.append(actions);
          cell(row, actionCell);
          target.append(row);
        }
      };
      const selectedBackup = new URLSearchParams(location.search).get("backupId") || "";
      backupInfinite = App.ui.dataTable({
        tableId: "admin.local-backups",
        exportColumns: [0, 1, 2],
        search: true,
        query: { q: /^[0-9T.Z-]{10,64}$/.test(selectedBackup) ? selectedBackup : "" },
        target: body,
        mode: "cursor",
        isActive: active,
        fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
          const query = new URLSearchParams({ limit, q: filters.q || "", trashAvailability: "1" });
          for (const key of Object.keys(controls)) if (filters[key]) query.set(key, filters[key]);
          if (numbered) query.set("page", page);
          else if (cursor) query.set("cursor", cursor);
          return read("/api/admin/backups?" + query, { signal });
        },
        append: appendItems
      });
      panel.append(node("p", App.t("backup_recovery.maintenance_help"), "text-muted mt-3"));
      await backupInfinite.ready;
    }
    function audit() {
      auditCleanup = window.renderAuditLog(panel, vi, watchJournal, hasGrant("system.read"), hasGrant("system.write"));
    }

    async function emails() {
      await loadScript("/api/admin/assets/js/admin-email.js");
      if (!ctx.isActive("emails")) return;
      emailInfinite?.destroy();
      emailInfinite = null;
      panel.replaceChildren();
      panel.append(
        node("h2", words.emails, "fs-2 fw-bold mb-2"),
        node(
          "p",
          App.t("frontend.system.sent_and_failed_messages_new_messages_retain_full_text_html_conte"),
          "text-muted mb-6"
        )
      );
      if (hasGrant("email.write") && hasGrant("users.read"))
        panel.append(button(App.t("email_batches.compose"), () => window.AdminEmail.compose(), "btn btn-primary mb-5"));
      const wrap = node("div", "", "card border border-gray-200 shadow-sm");
      const responsive = node("div", "", "table-responsive");
      const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const head = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
      [
        words.time,
        words.status,
        App.t("frontend.core_platform.to"),
        App.t("frontend.system.subject"),
        words.actions
      ].forEach(label => {
        const column = node("th", label);
        column.scope = "col";
        head.append(column);
      });
      head.lastElementChild.classList.add("text-end");
      const thead = node("thead");
      thead.append(head);
      table.append(thead);
      const body = node("tbody");
      body.dataset.emailRows = "1";
      table.append(body);
      responsive.append(table);
      wrap.append(responsive);
      panel.append(wrap);
      const appendEmails = (items, { target }) => {
        for (const item of items) {
          const row = node("tr");
          row.dataset.emailId = String(item._id);
          const outcome = window.AdminEmail.transportOutcome(item);
          cell(row, formatted(item.createdAt));
          cell(
            row,
            node(
              "span",
              window.AdminEmail.transportLabel(outcome),
              "badge badge-light-" + ({ accepted: "success", rejected: "danger" }[outcome] || "warning")
            )
          );
          cell(row, node("div", (item.to || []).join(", "), "text-break"));
          cell(row, node("div", item.subject || "—", "fw-semibold text-break"));
          const action = button(
            App.t("email_batches.details"),
            () => window.AdminEmail.inspectSent(item, action),
            "btn btn-sm btn-light-primary"
          );
          cell(row, action);
          row.lastElementChild.classList.add("text-end");
          target.append(row);
        }
      };
      emailInfinite = App.ui.dataTable({
        tableId: "admin.email-logs",
        search: true,
        target: body,
        mode: "cursor",
        isActive: () => ctx.isActive("emails") && body.isConnected,
        fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
          const query = new URLSearchParams({ limit, q: filters.q || "" });
          if (numbered) query.set("page", page);
          else if (cursor) query.set("before", cursor);
          return request("/api/admin/emails?" + query, { signal });
        },
        append: appendEmails
      });
      await emailInfinite.ready;
    }
    async function systemLogs() {
      const session = ++logSession;
      await loadScript("/api/admin/assets/js/log-formatter.js");
      if (session !== logSession || !ctx.isActive("logs")) return;
      panel.replaceChildren();

      const title = node("div", "", "mb-6");
      title.append(
        node("h2", App.t("admin.logs"), "fs-2 fw-bold mb-1"),
        node("p", App.t("admin_journals.system_intro"), "text-muted mb-0")
      );
      panel.append(title);

      let settings;
      try {
        settings = await request("/api/admin/system/alerts");
      } catch (error) {
        if (!App.ui.isAbort(error)) App.toast(error.message || words.failed, true);
      }
      if (session !== logSession || !ctx.isActive("logs")) return;
      if (settings) renderAlertSettings(settings);

      function renderAlertSettings(settings) {
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
        const head = node("div", "", "card-header border-0 pt-5");
        card.id = "system-alert-email";
        head.append(node("h3", App.t("frontend.system.system_alert_email"), "card-title fw-bold"));
        const body = node("div", "", "card-body pt-2 p-5");
        const form = document.createElement("form");
        const row = node("div", "", "row g-4 align-items-end");
        const recipientCol = node("div", "", "col-md-8");
        const recipient = input(settings.recipient || "", "email");
        recipient.className = "form-control";
        recipient.placeholder = "admin@example.com";
        recipientCol.append(
          node("label", App.t("frontend.system.alert_recipient"), "form-label fw-semibold"),
          recipient
        );
        const enabledCol = node("div", "", "col-md-4 pb-3");
        const toggle = node("label", "", "form-check form-switch");
        const enabled = input(settings.enabled, "checkbox");
        enabled.className = "form-check-input";
        toggle.append(enabled, node("span", App.t("frontend.system.enable_alerts"), "form-check-label"));
        enabledCol.append(toggle);
        row.append(recipientCol, enabledCol);
        const hint = node("p", App.t("frontend.system.system_alert_email_help"), "text-muted fs-7 mt-3");
        const save = node("button", words.save, "btn btn-primary mt-4");
        save.type = "submit";
        form.append(row, hint);
        if (hasGrant("system.write")) {
          form.append(save);
          form.dataset.editModal = "admin.edit";
        } else {
          recipient.readOnly = true;
          enabled.disabled = true;
        }
        body.append(form);
        card.append(head, body);
        panel.append(card);

        form.addEventListener("submit", async event => {
          event.preventDefault();
          if (!hasGrant("system.write")) return;
          save.disabled = true;
          try {
            await request("/api/admin/system/alerts", {
              method: "PUT",
              body: { recipient: recipient.value.trim(), enabled: enabled.checked }
            });
            App.toast(App.t("frontend.system.alert_settings_saved"));
          } catch (error) {
            App.toast(error.message || words.failed, true);
          } finally {
            save.disabled = false;
          }
        });
      }

      const active = () => session === logSession && ctx.isActive("logs") && panel.isConnected;
      const logsCard = node("div", "", "card border border-gray-200 shadow-sm");
      const logsHead = node("div", "", "card-header border-0 pt-5");
      const logsTitle = node("div", "", "card-title flex-column align-items-start");
      logsTitle.append(node("h3", App.t("frontend.system.stored_errors_and_warnings"), "fw-bold mb-1"));
      const logStatus = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
      logsTitle.append(logStatus);
      logsHead.append(logsTitle);

      const logsBody = node("div", "", "card-body p-5");
      const logToolbar = node("form", "", "admin-operation-toolbar d-flex flex-wrap gap-3 align-items-end mb-4");
      const logFilters = { ...history.state?.adminLogFilters };
      const deepLink = new URLSearchParams(location.search);
      const deepFilters = {};
      for (const [key, pattern] of [
        ["requestId", /^[A-Za-z0-9._:-]{1,160}$/],
        ["traceId", /^(?!0{32}$)[a-f0-9]{32}$/i],
        ["recordId", /^[a-f0-9]{24}$/],
        ["releaseSha", /^[a-f0-9]{40}$/],
        ["causeKey", /^[a-f0-9]{64}$/]
      ]) {
        const value = deepLink.get(key);
        if (pattern.test(value || "")) deepFilters[key] = key === "traceId" ? value.toLowerCase() : value;
      }
      for (const key of ["from", "to"]) {
        const value = deepLink.get(key);
        if (value && Number.isFinite(Date.parse(value))) {
          const date = new Date(value);
          deepFilters[key] = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        }
      }
      for (const key of ["nodeId", "serviceRole", "level", "status"])
        if (deepLink.has(key)) deepFilters[key] = deepLink.get(key).slice(0, 160);
      if (Object.keys(deepFilters).length) {
        for (const key of Object.keys(logFilters)) delete logFilters[key];
        Object.assign(logFilters, deepFilters);
      } else {
        delete logFilters.recordId;
        delete logFilters.causeKey;
      }
      const makeFilter = (key, label, type, choices) => {
        const wrapper = node("label", "", "d-block mw-100");
        const control = choices ? node("select", "", "form-select form-select-sm") : input("", type);
        control.classList.add("form-control-sm");
        control.name = key;
        if (type === "search") control.maxLength = 100;
        if (key === "requestId") {
          control.maxLength = 160;
          control.pattern = "[A-Za-z0-9._:\\-]{1,160}";
        }
        if (key === "traceId") {
          control.maxLength = 32;
          control.pattern = "[a-fA-F0-9]{32}";
        }
        if (choices)
          for (const [value, text] of [["", App.t("admin_p0.all_filter", { filter: label })], ...choices]) {
            const option = node("option", text);
            option.value = value;
            control.append(option);
          }
        control.value = logFilters[key] || "";
        wrapper.append(node("span", label, "form-label d-block fs-7"), control);
        logToolbar.append(wrapper);
      };
      makeFilter("q", App.t("admin_journals.search_system"), "search");
      makeFilter("requestId", App.t("frontend.audit_log.request_id"), "text");
      makeFilter("traceId", App.t("admin_journals.trace_id"), "text");
      makeFilter("level", App.t("admin_p0.log_level"), null, [
        ["warn", App.t("admin_p0.log_warning")],
        ["error", App.t("admin_p0.log_error")]
      ]);
      makeFilter("status", App.t("admin_p0.log_http_status"), null, [
        ...["2xx", "3xx", "4xx", "5xx"].map(code => [code, code]),
        ["none", App.t("admin_p0.log_no_http_status")]
      ]);
      makeFilter("nodeId", App.t("admin_journal_v2.node"), "text");
      makeFilter(
        "serviceRole",
        App.t("admin_journal_v2.service"),
        null,
        ["web", "worker", "combined", "unknown"].map(role => [role, App.t(`admin_journal_v2.role_${role}`)])
      );
      makeFilter("releaseSha", App.t("admin_journal_v2.release"), "text");
      makeFilter("view", App.t("admin_journal_v2.view"), null, [
        ["rows", App.t("admin_journal_v2.rows")],
        ["groups", App.t("admin_journal_v2.groups")]
      ]);
      makeFilter("from", App.t("admin_p0.log_from"), "datetime-local");
      makeFilter("to", App.t("admin_p0.log_to"), "datetime-local");
      const apply = node("button", App.t("admin_p0.apply_filters"), "btn btn-sm btn-light-primary");
      apply.type = "submit";
      const reset = button(
        App.t("frontend.audit_log.clear_filters"),
        () => {
          for (const control of logToolbar.elements) if (control.name) control.value = "";
          applyFilters(false);
        },
        "btn btn-sm btn-light"
      );
      const refresh = button(
        App.t("login_security.refresh"),
        () => {
          refresh.textContent = App.t("login_security.refresh");
          void pager.reload(filterQuery());
        },
        "btn btn-sm btn-light"
      );
      refresh.setAttribute("aria-live", "polite");
      const comparison = button(App.t("admin_journal_v2.compare"), openComparison, "btn btn-sm btn-light-primary");
      const health = button(App.t("admin_journal_v2.write_health"), openHealth, "btn btn-sm btn-light");
      logToolbar.append(apply, reset, refresh, comparison, health);
      const groupStatus = node("p", "", "text-muted fs-7");
      groupStatus.setAttribute("role", "status");

      const recent = node("details", "", "rounded border border-warning p-3 mb-4");
      recent.hidden = true;
      recent.append(node("summary", App.t("admin_journals.live_unsaved"), "fw-semibold"));
      const liveItems = node("div");
      recent.append(liveItems);
      const wrap = node("div", "", "table-responsive");
      const grid = node("table", "", "table table-row-dashed align-middle w-100");
      const head = grid.createTHead().insertRow();
      const header = node("th", App.t("frontend.system.stored_errors_and_warnings"));
      header.scope = "col";
      head.append(header);
      const rows = grid.createTBody();
      rows.dataset.adminSystemLogs = "";
      wrap.append(grid);
      logsBody.append(logToolbar, groupStatus, recent, wrap);
      logsCard.append(logsHead, logsBody);
      panel.append(logsCard);

      const filterQuery = () => {
        const query = {};
        for (const key of [
          "q",
          "level",
          "status",
          "requestId",
          "traceId",
          "nodeId",
          "serviceRole",
          "releaseSha",
          "causeKey",
          "recordId",
          "view"
        ])
          if (logFilters[key]) query[key] = logFilters[key];
        for (const key of ["from", "to"]) if (logFilters[key]) query[key] = new Date(logFilters[key]).toISOString();
        return query;
      };
      const format = entry =>
        window.QuangLogFormatter.row(entry, key => App.t(`log_format.${key}`), {
          formatTime: timestamp => App.formatDateTime(timestamp, vi ? "vi-VN" : "en-US")
        });
      let closeDetails;
      const v2 = (key, vars) => App.t(`admin_journal_v2.${key}`, vars);
      const timeText = timestamp => (timestamp ? App.formatDateTime(timestamp, vi ? "vi-VN" : "en-US") : "—");
      const originLine = entry =>
        v2("origin", {
          node: entry.nodeLabel || entry.nodeId || v2("role_unknown"),
          service: v2("role_" + (entry.serviceRole || "unknown")),
          sha: entry.releaseSha || v2("role_unknown")
        });

      function launch(title, trigger, initialize) {
        closeDetails?.();
        const controller = new AbortController();
        const record = node("section");
        logsBody.append(record);
        const modal = App.editors.open(record, {
          record: true,
          title,
          trigger,
          onClose: () => {
            controller.abort();
            record.remove();
          }
        });
        closeDetails = () => {
          controller.abort();
          modal?.dispose();
        };
        initialize(record, controller.signal);
      }

      function openHealth() {
        launch(v2("write_health"), health, async (record, signal) => {
          record.textContent = App.t("admin_journals.loading_details");
          try {
            const state = await request("/api/admin/system/logs/health", { signal });
            if (signal.aborted || !active()) return;
            record.replaceChildren(node("p", originLine(state), "text-break text-muted"));
            for (const [label, item] of [
              [App.t("admin.logs"), state.system],
              [App.t("frontend.audit_log.admin_change_history"), state.audit]
            ]) {
              record.append(
                node("h3", label, "fs-6"),
                node(
                  "p",
                  v2("write_health_summary", {
                    failures: item.failures,
                    last: timeText(item.lastSuccessAt),
                    recovered: timeText(item.recoveredAt)
                  })
                )
              );
              if (item.degraded || !state.connected) record.append(node("p", v2("write_degraded"), "text-danger"));
            }
          } catch (error) {
            if (!signal.aborted && active()) record.textContent = error.message;
          }
        });
      }

      function openComparison() {
        launch(v2("compare"), comparison, (record, signal) => {
          const form = node("form", "", "row g-3");
          const output = node("div", "", "mt-4");
          const local = stamp => {
            const date = new Date(stamp);
            return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
          };
          const center = Date.parse(deepLink.get("deployedAt")) || Date.now() - 3600000;
          const windows = {};
          for (const [key, start, end] of [
            ["before", center - 3600000, center - 60000],
            ["after", center, center + 3600000]
          ]) {
            const column = node("fieldset", "", "col-md-6");
            column.append(node("legend", v2("compare_" + key), "fs-6"));
            const fields = (windows[key] = {});
            for (const [field, label, type, initial] of [
              ["from", App.t("admin_p0.log_from"), "datetime-local", local(start)],
              ["to", App.t("admin_p0.log_to"), "datetime-local", local(end)],
              ["releaseSha", v2("release"), "text", deepLink.get(key + "Sha") || ""]
            ]) {
              const fieldLabel = node("label", label, "form-label d-block");
              const el = input(initial, type);
              el.required = field !== "releaseSha";
              if (field === "releaseSha") el.pattern = "[a-f0-9]{40}";
              fields[field] = el;
              fieldLabel.append(el);
              column.append(fieldLabel);
            }
            form.append(column);
          }
          const submit = node("button", v2("compare"), "btn btn-primary btn-sm");
          submit.type = "submit";
          form.append(submit);
          record.append(form, output);
          let resultPager;
          signal.addEventListener("abort", () => resultPager?.destroy(), { once: true });
          form.onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled) return;
            const parts = Object.fromEntries(
              Object.entries(windows).map(([key, fields]) => [
                key,
                {
                  from: new Date(fields.from.value).toISOString(),
                  to: new Date(fields.to.value).toISOString(),
                  ...(fields.releaseSha.value ? { releaseSha: fields.releaseSha.value } : {}),
                  ...Object.fromEntries(
                    Object.entries(filterQuery()).filter(([field]) =>
                      ["nodeId", "serviceRole", "level", "status"].includes(field)
                    )
                  )
                }
              ])
            );
            submit.disabled = true;
            resultPager?.destroy();
            output.textContent = App.t("admin_journals.loading_details");
            try {
              const result = await request("/api/admin/system/logs/compare", { method: "POST", body: parts, signal });
              if (signal.aborted || !active()) return;
              output.replaceChildren(
                node(
                  "p",
                  v2("compare_counts", {
                    before: result.before.count,
                    after: result.after.count,
                    unknown: result.before.unversioned + result.after.unversioned,
                    ungrouped: result.before.ungrouped + result.after.ungrouped
                  })
                )
              );
              output.append(
                node(
                  "p",
                  v2("compare_timezone", { zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
                  "text-muted"
                )
              );
              if (
                result.truncated ||
                result.before.pastRetention ||
                result.after.pastRetention ||
                result.before.releaseCount > 1 ||
                result.after.releaseCount > 1
              )
                output.append(node("p", v2("compare_incomplete"), "text-warning"));
              const viewport = node("div", "", "table-responsive");
              const table = node("table", "", "table table-sm align-middle w-100");
              const head = table.createTHead().insertRow();
              head.append(...["groups", "compare_before", "compare_after", "delta"].map(key => node("th", v2(key))));
              const target = table.createTBody();
              viewport.append(table);
              output.append(viewport);
              resultPager = App.ui.snapshotTable({
                tableId: "admin.system-log-comparison",
                target,
                items: result.items,
                isActive: () => active() && !signal.aborted,
                searchText: item => item.message,
                append: (entries, { target }) => {
                  for (const item of entries) {
                    const row = target.insertRow();
                    row.insertCell().textContent = item.message;
                    for (const [key, count, itemWindow] of [
                      ["before", item.beforeCount, item.before],
                      ["after", item.afterCount, item.after]
                    ]) {
                      const cell = row.insertCell();
                      if (count > 0) {
                        const link = node("a", String(count), "text-primary");
                        link.href =
                          "/admin?" + new URLSearchParams({ tab: "logs", causeKey: item.group, ...parts[key] });
                        link.title = v2("compare_group_location", {
                          nodes: itemWindow.nodeCount,
                          first: timeText(itemWindow.first),
                          last: timeText(itemWindow.last)
                        });
                        cell.append(link);
                      } else cell.textContent = count ?? "—";
                    }
                    row.insertCell().textContent = item.delta ?? "—";
                  }
                }
              });
            } catch (error) {
              if (!signal.aborted && active()) output.textContent = error.message;
            } finally {
              submit.disabled = false;
            }
          };
        });
      }

      function renderGroup(entry) {
        const item = node("div", "", "py-2 text-break");
        item.append(node("div", entry.message, "fw-bold"));
        item.append(
          node(
            "p",
            v2("group_summary", {
              count: entry.count,
              errors: entry.errors,
              nodes: entry.nodeCount,
              first: timeText(entry.first),
              last: timeText(entry.last)
            }),
            "text-muted fs-7"
          )
        );
        if (entry.nodes?.length) item.append(node("p", entry.nodes.join(", "), "text-muted fs-8"));
        if (entry.incidentGroupKey && hasGrant("incidents.read")) {
          const link = node("a", v2("open_incident_group"), "btn btn-sm btn-light me-2");
          link.href = "/admin?tab=core&coreTab=incidents&group=" + encodeURIComponent(entry.incidentGroupKey);
          item.append(link);
        }
        item.append(
          button(
            v2("open_group_records"),
            () => {
              logFilters.causeKey = entry.group;
              logToolbar.elements.view.value = "rows";
              applyFilters(true);
            },
            "btn btn-sm btn-light-primary"
          )
        );
        return item;
      }
      function renderLog(entry) {
        const item = node("div", "", "py-2");
        item.append(format(entry), node("small", originLine(entry), "d-block text-muted fs-8 text-break"));
        if (entry.requestId)
          item.append(
            node("div", App.t("frontend.audit_log.request_id") + " " + entry.requestId, "text-muted fs-8 text-break")
          );
        if (/^(?!0{32}$)[a-f0-9]{32}$/.test(entry.traceId || "")) {
          const link = node("a", App.t("trace_monitor.open_trace"), "btn btn-sm btn-light-primary mt-2 me-2");
          link.href = "/admin?tab=core&coreTab=tracing&traceId=" + entry.traceId;
          link.title = entry.traceId;
          item.append(link);
        }
        const details = button(
          App.t("frontend.system.show_error_stack_and_request_context"),
          () => {
            closeDetails?.();
            const controller = new AbortController();
            const record = node("section");
            const output = node("div");
            const load = async () => {
              output.replaceChildren(node("p", App.t("admin_journals.loading_details"), "text-muted"));
              try {
                const data = entry._id
                  ? await request("/api/admin/system/logs/" + encodeURIComponent(entry._id), {
                      signal: controller.signal
                    })
                  : entry;
                if (!active() || controller.signal.aborted) return;
                const { _id, __v, ...raw } = data;
                output.replaceChildren(
                  format(data),
                  ...(data._id ? [node("p", v2("record_id") + " " + data._id, "text-muted fs-7 text-break")] : []),
                  node("pre", JSON.stringify(raw, null, 2), "bg-light rounded p-4 mt-3 text-break overflow-auto fs-8")
                );
                if (data.requestId && hasGrant("audit.read")) {
                  const link = node("a", App.t("admin_journals.related_audit"), "btn btn-sm btn-light-primary");
                  link.href = "/admin?tab=audit&requestId=" + encodeURIComponent(data.requestId);
                  output.append(link);
                }
              } catch (error) {
                if (!active() || controller.signal.aborted) return;
                output.replaceChildren(
                  node("p", error.message || words.failed, "text-danger"),
                  button(App.t("login_security.refresh"), load, "btn btn-sm btn-light")
                );
              }
            };
            record.append(output);
            logsBody.append(record);
            const modal = App.editors.open(record, {
              record: true,
              title: App.t("admin.logs"),
              trigger: details,
              onClose: () => {
                controller.abort();
                record.remove();
              }
            });
            closeDetails = () => {
              controller.abort();
              modal?.dispose();
            };
            void load();
          },
          "btn btn-sm btn-light-primary mt-2"
        );
        item.append(details);
        return item;
      }
      function applyFilters(keepGroup = false) {
        const next = Object.fromEntries(new FormData(logToolbar));
        if (next.from && next.to && Date.parse(next.from) > Date.parse(next.to)) {
          App.toast(App.t("admin_p0.log_invalid_range"), true);
          return;
        }
        for (const key of ["q", "traceId", "requestId", "nodeId", "releaseSha"]) next[key] = next[key].trim();
        if (next.traceId && !/^(?!0{32}$)[a-f0-9]{32}$/i.test(next.traceId)) {
          App.toast(App.t("trace_monitor.exact_id_required"), true);
          return;
        }
        if (!keepGroup) delete logFilters.causeKey;
        delete logFilters.recordId;
        Object.assign(logFilters, next);
        const url = new URL(location.href);
        for (const key of Object.keys(deepFilters)) url.searchParams.delete(key);
        if (next.traceId) url.searchParams.set("traceId", next.traceId.toLowerCase());
        else url.searchParams.delete("traceId");
        history.replaceState({ ...history.state, adminLogFilters: { ...logFilters } }, "", url);
        refresh.textContent = App.t("login_security.refresh");
        liveItems.replaceChildren();
        recent.hidden = true;
        void pager.reload(filterQuery());
      }
      logToolbar.addEventListener("submit", event => {
        event.preventDefault();
        applyFilters();
      });

      const pager = App.ui.dataTable({
        tableId: "admin.system-logs",
        target: rows,
        mode: "cursor",
        query: filterQuery(),
        isActive: active,
        fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
          const params = new URLSearchParams({ ...query, limit });
          if (query.view === "groups") {
            const requested = numbered ? page : Number(cursor || 1);
            params.set("page", requested);
            return request("/api/admin/system/logs/groups?" + params, { signal }).then(result => {
              if (!signal.aborted) groupStatus.textContent = v2("ungrouped", { count: result.ungrouped });
              return { ...result, nextCursor: requested * limit < result.total ? String(requested + 1) : null };
            });
          }
          groupStatus.textContent = query.causeKey ? v2("view_group_records") : "";
          if (numbered) params.set("page", page);
          else params.set("cursor", cursor || "");
          return request("/api/admin/system/logs?" + params, { signal });
        },
        append: (entries, { target }) => {
          for (const entry of entries) {
            const row = target.insertRow();
            if (entry.group) row.insertCell().append(renderGroup(entry));
            else {
              row.dataset.logKey = entry._id;
              row.insertCell().append(renderLog(entry));
            }
          }
        }
      });
      const stopWatch = watchJournal("system:log", logStatus, refresh, active, entry => {
        const { level, status, from, to, q, requestId, traceId, nodeId, serviceRole, releaseSha, causeKey } =
          filterQuery();
        const band = entry.statusCode == null ? "none" : Math.floor(entry.statusCode / 100) + "xx";
        const time = Date.parse(entry.time);
        if (
          (level && level !== entry.level) ||
          (status && status !== band) ||
          (from && time < Date.parse(from)) ||
          (to && time > Date.parse(to)) ||
          (requestId && requestId !== entry.requestId) ||
          (traceId && traceId.toLowerCase() !== entry.traceId) ||
          (causeKey && causeKey !== entry.causeKey) ||
          (nodeId && (nodeId === "unknown" ? Boolean(entry.nodeId) : nodeId !== entry.nodeId)) ||
          (serviceRole &&
            (serviceRole === "unknown" ? Boolean(entry.serviceRole) : serviceRole !== entry.serviceRole)) ||
          (releaseSha && (releaseSha === "unknown" ? Boolean(entry.releaseSha) : releaseSha !== entry.releaseSha)) ||
          (q &&
            ![entry.message, entry.path, entry.requestId, entry.traceId].some(value =>
              String(value ?? "")
                .toLowerCase()
                .includes(q.toLowerCase())
            ))
        )
          return false;
        if (entry._id) return true;
        recent.hidden = false;
        liveItems.prepend(renderLog(entry));
        if (liveItems.childElementCount > 10) liveItems.lastElementChild.remove();
        return false;
      });
      logCleanup = () => {
        closeDetails?.();
        stopWatch();
        pager.destroy();
      };
      await pager.ready;
      if (active() && deepLink.get("compare") === "1") openComparison();
    }

    return {
      views: {
        systemGuide: async () => {
          await loadScript("/api/admin/assets/js/system-guide.js");
          window.renderSystemGuide(panel, ctx.systemGuideTopics, new URLSearchParams(location.search).get("guide"));
        },
        cron,
        backups: async () => {
          await loadScripts([
            "/api/admin/assets/js/admin-operations.js",
            "/api/admin/assets/js/admin-release-progress.js",
            "/api/admin/assets/js/backup-recovery.js"
          ]);
          return backups();
        },
        audit: async () => {
          await loadScripts(["/api/admin/assets/js/log-formatter.js", "/api/admin/assets/js/audit-log.js"]);
          return audit();
        },
        emails,
        logs: systemLogs,
        docker: async () => {
          await loadScripts([
            "/api/admin/assets/js/log-formatter.js",
            "/api/admin/assets/js/admin-docker.js",
            "/api/admin/assets/js/admin-docker-detail.js",
            "/api/admin/assets/js/admin-docker-operations.js",
            "/api/admin/assets/js/admin-docker-build.js"
          ]);
          dockerCleanup = window.renderDockerInventory(panel, {
            canResources: root?.dataset.adminRole === "admin",
            canFleet: hasGrant("loadbalancer.read"),
            canLogs: hasGrant("docker.logs"),
            canOperate: hasGrant("docker.operate"),
            canDeploy: hasGrant("docker.deploy")
          });
        },
        retention: async () => {
          await loadScript("/api/admin/assets/js/retention-manager.js");
          const dispose = await window.renderRetentionManager(panel, {
            has: hasGrant,
            active: () => ctx.isActive("retention")
          });
          if (!ctx.isActive("retention")) dispose();
          else retentionCleanup = dispose;
        },
        tasks: async () => {
          await loadScript("/api/admin/assets/js/system-tasks.js");
          if (!ctx.isActive("tasks")) return;
          tasksCleanup = window.renderSystemTasks(panel, vi, {
            node,
            loadScript,
            canReadQueue: hasGrant("jobs.read"),
            canWriteJobs: hasGrant("jobs.write"),
            canReadGithub: hasGrant("system.read") || (hasGrant("tasks.read") && hasGrant("updates.read")),
            canReadV2: hasGrant("system.read") || hasGrant("tasks.read"),
            canReadLegacy: hasGrant("system.read"),
            canReadLogs: hasGrant("system.read") || hasGrant("tasks.logs.read"),
            canLocks: hasGrant("system.read"),
            canDiagnostics: hasGrant("system.read") || hasGrant("tasks.diagnostics"),
            canSettings: hasGrant("system.write") || hasGrant("tasks.settings"),
            canDiscard: hasGrant("system.write") && hasGrant("trash.write")
          });
        },
        updates: async () => {
          await loadScripts([
            "/api/admin/assets/js/admin-release-progress.js",
            "/api/admin/assets/js/admin-updates.js"
          ]);
          if (!ctx.isActive("updates")) return;
          updatesCleanup = window.renderSystemUpdates(panel, vi, {
            canWrite: hasGrant("updates.write"),
            canReadTasks: hasGrant("tasks.read") || hasGrant("system.read"),
            canReadBackups: hasGrant("backups.read"),
            canManageSecrets: hasGrant("secrets.write"),
            canReadLogs: hasGrant("system.read")
          });
        },
        health: async () => {
          await loadScript("/api/admin/assets/js/system-health.js");
          healthCleanup = window.renderSystemHealth(panel, vi, () => show("logs"), {
            canWrite: hasGrant("system.write")
          });
        },
        capacity: async () => {
          await loadScript("/api/admin/assets/js/slo-capacity.js");
          capacityCleanup = window.renderSloCapacity(panel, vi, { canWrite: hasGrant("system.write") });
        },
        "release-smoke": async () => {
          await loadScript("/api/admin/assets/js/release-smoke.js");
          releaseCleanup = window.renderReleaseSmoke(panel, vi, { canWrite: hasGrant("system.write") });
        },
        operations: async () => {
          await loadScript("/api/admin/assets/js/admin-operations.js");
          operationsCleanup = await window.renderOperations(panel, vi, {
            canWrite: hasGrant("system.write"),
            canReadIncidents: hasGrant("incidents.read")
          });
          window.__adminOperationsCleanup = operationsCleanup;
        },
        outbox: async () => {
          await loadScripts(["/api/admin/assets/js/admin-operations.js", "/api/admin/assets/js/admin-email.js"]);
          operationsCleanup = await window.renderEmailOutbox(panel, vi, {
            canWrite: hasGrant("email.write"),
            canCompose: hasGrant("email.write") && hasGrant("users.read")
          });
          window.__adminOperationsCleanup = operationsCleanup;
        },
        ssh: async () => {
          await loadScript("/api/admin/assets/js/admin-ssh.js");
          sshCleanup = window.renderSshTerminal(panel, vi);
        }
      },
      cleanup() {
        cronLiveCleanup?.();
        cronLiveCleanup = null;
        retentionCleanup?.();
        retentionCleanup = null;
        backupRecoveryCleanup?.();
        backupRecoveryCleanup = null;
        backupOffsiteCleanup?.();
        backupOffsiteCleanup = null;
        backupGeneration += 1;
        backupController?.abort();
        backupController = null;
        backupInfinite?.destroy();
        backupInfinite = null;
        cronGeneration += 1;
        cronPreviewController?.abort();
        cronPreviewController = null;
        cronInfinite?.destroy();
        cronInfinite = null;
        for (const handle of cronHistoryInfinite.values()) handle.destroy();
        cronHistoryInfinite.clear();
        stopSystemLogsLive();
        emailInfinite?.destroy();
        emailInfinite = null;
        window.AdminEmail?.dispose();
        auditCleanup?.();
        auditCleanup = null;
        healthCleanup?.();
        healthCleanup = null;
        capacityCleanup?.();
        capacityCleanup = null;
        tasksCleanup?.();
        tasksCleanup = null;
        releaseCleanup?.();
        releaseCleanup = null;
        updatesCleanup?.();
        updatesCleanup = null;
        dockerCleanup?.();
        dockerCleanup = null;
        sshCleanup?.();
        sshCleanup = null;
        if (typeof operationsCleanup === "function") operationsCleanup();
        if (window.__adminOperationsCleanup === operationsCleanup) window.__adminOperationsCleanup = null;
        operationsCleanup = null;
      }
    };
  });
})();
