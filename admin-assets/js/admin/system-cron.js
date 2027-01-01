"use strict";

window.AdminModuleRegistry.define("cron", ctx => {
  const { App, button, cell, formatted, hasGrant, input, node, panel, perform, request, root, select, words } = ctx;
  let cronInfinite = null;
  let cronGeneration = 0;
  let cronLiveCleanup = null;
  let cronPreviewController = null;
  const cronHistoryInfinite = new Map();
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
    function localTime(value, schedule) {
      if (!value) return "—";
      const timeZone = zoneOf(schedule);
      return App.siteTime.validZone(timeZone)
        ? App.siteTime.formatDateTime(value, { ...App.siteTime.settings(), timeZone })
        : App.formatDateTime(value);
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
        if (expand) {
          name.focus({ preventScroll: true });
          void showRoutes();
        }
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
    const outbound = choices([
      ["inherit", App.t("egress.inherit")],
      ["direct", App.t("egress.direct")]
    ]);
    const fullAdmin = root.dataset.adminRole === "admin" && canWrite;
    let loadingRoutes = false;
    async function showRoutes() {
      if (!fullAdmin || loadingRoutes) return;
      loadingRoutes = true;
      try {
        const items = await request("/api/admin/cron/outbound");
        if (!isCurrent() || !Array.isArray(items)) return;
        const selected = outbound.value;
        while (outbound.options.length > 2) outbound.remove(2);
        for (const item of items) outbound.append(new Option(item.name, item.id));
        if (selected && ![...outbound.options].some(o => o.value === selected))
          outbound.append(new Option(App.t("egress.unavailable"), selected));
        outbound.value = selected;
        window.jQuery?.(outbound).trigger("change.select2");
      } catch (error) {
        if (isCurrent()) App.toast(error.message, true);
      } finally {
        loadingRoutes = false;
      }
    }
    if (fullAdmin) {
      const col = node("div", "", "col-12");
      httpGrid.append(col);
      control(col, App.t("egress.connection"), outbound, App.t("egress.cronHint"));
    }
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
      App.siteTime.settings().timeZone,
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
    timezone.value = App.siteTime.settings().timeZone;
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
      label("device_time") + " · " + App.siteTime.settings().timeZone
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
    const previewButton = button(App.t("frontend.system.preview"), () => refreshPreview(), "btn btn-sm btn-light-info");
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
        expiresAt: expiry.value ? App.siteTime.inputISO(expiry.value) : null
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
      timezone.value = App.siteTime.settings().timeZone;
      dailyTime.value = "03:00";
      interval.value = "60";
      expiry.value = "";
      enabled.checked = true;
      redirect.checked = false;
      saveResponse.checked = true;
      outbound.value = "inherit";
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
      expiry.value = App.siteTime.localInput(job.schedule?.expiresAt);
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
      const selected = job.request?.outbound || "inherit";
      if (![...outbound.options].some(o => o.value === selected))
        outbound.append(new Option(App.t("egress.unavailable"), selected));
      outbound.value = selected;
      void showRoutes();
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
              ...(fullAdmin ? { outbound: outbound.value } : {}),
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
    for (const el of [kindFilter, stateFilter, enabledFilter, archived]) el.addEventListener("change", () => reload());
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
    const jobColumns = [words.name, App.t("frontend.system.schedule_2"), label("next"), label("result"), words.actions];
    jobColumns.forEach(text => tr.append(node("th", text)));
    thead.append(tr);
    t.append(thead);
    const body = node("tbody");
    body.dataset.cronJobs = "1";
    t.append(body);
    wrap.append(t);
    listBody.append(wrap);
    const rowFor = job => body.querySelector('[data-cron-job="' + CSS.escape(String(job._id)) + '"]');
    async function showHistory(job) {
      const row = rowFor(job);
      if (!row) return;
      const expand = row.querySelector("[data-cron-expand]");
      const existing = row.nextElementSibling?.dataset?.cronHistory === String(job._id) ? row.nextElementSibling : null;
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
          const details = node("div", "", "text-break");
          if (run.message)
            details.append(node("div", run.message, run.status === "failed" ? "text-danger" : "text-muted"));
          if (run.response) {
            const pre = node("pre", run.response, "bg-light-primary p-3 rounded mt-2 mb-0 mw-400px text-wrap");
            pre.style.maxHeight = "180px";
            pre.style.overflow = "auto";
            const disclosure = node("details");
            disclosure.append(node("summary", label("response"), "text-primary cursor-pointer fw-semibold"), pre);
            details.append(disclosure);
          }
          cell(item, details);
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

  return {
    views: {
      cron
    },
    cleanup() {
      cronLiveCleanup?.();
      cronLiveCleanup = null;
      cronGeneration += 1;
      cronPreviewController?.abort();
      cronPreviewController = null;
      cronInfinite?.destroy();
      cronInfinite = null;
      for (const handle of cronHistoryInfinite.values()) handle.destroy();
      cronHistoryInfinite.clear();
    }
  };
});
