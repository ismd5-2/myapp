/** Metronic admin health view; one initial fetch, subsequent snapshots arrive through App.socket. */
window.renderSystemHealth = (panel, vi, openLogs, options = {}) => {
  const canWrite = options.canWrite === true;
  let readController = null,
    readGeneration = 0,
    liveVersion = 0,
    watchGeneration = 0;
  const node = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  const labels = {
    acknowledged: App.t("nc.smtp_acknowledged"),
    stale: App.t("nc.smtp_stale_label"),
    up: App.t("frontend.system_health.operational"),
    warning: App.t("frontend.system_health.attention_needed"),
    down: App.t("frontend.system_health.unavailable"),
    unknown: App.t("frontend.system_health.unknown"),
    unchecked: App.t("frontend.system_health.not_checked"),
    checking: App.t("frontend.system_health.checking"),
    not_configured: App.t("frontend.system_health.not_configured")
  };
  const color = state => (state === "up" ? "success" : state === "down" ? "danger" : "warning");
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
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
  title.append(node("h2", App.t("frontend.system_health.system_health_center"), "fs-2 fw-bold"));
  const summary = node("span", App.t("frontend.system_health.checking_2"), "badge badge-light-warning");
  const updated = node("p", "", "text-muted fs-7 mt-3 mb-0");
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  connection.dataset.healthConnection = "1";
  connection.setAttribute("aria-label", App.t("frontend.audit_log.connecting"));
  title.append(summary, updated);
  const actions = node("div", "", "d-flex align-items-center gap-3");
  actions.dataset.healthActions = "1";
  actions.append(connection);
  header.append(title, actions);
  const grid = node("div", "", "row g-4 mb-5");
  const cards = {};
  for (const [key, name] of [
    ["mongodb", "MongoDB"],
    ["smtp", "SMTP"],
    ["cpu", "CPU"],
    ["memory", App.t("frontend.system_health.ram_memory")],
    ["disk", App.t("frontend.system_health.disk")],
    ["recovery", App.t("frontend.system_health.recovery")],
    ["labDr", App.t("frontend.system_health.lab_dr.title")],
    ["urlBlocklist", App.t("url_blocklist.title")]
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
  errors.append(node("h3", App.t("frontend.system_health.errors_and_warnings_in_the_last_24_hours"), "fs-5"));
  const errorList = node("div", "", "d-flex flex-column gap-3");
  errors.append(errorList);
  const loadStatus = node("div", "", "text-muted mb-4");
  loadStatus.dataset.healthStatus = "1";
  loadStatus.setAttribute("role", "status");
  errorList.dataset.healthErrors = "1";
  panel.replaceChildren(header, loadStatus, diskAlert, grid, runtime, errors);

  function renderErrors(value) {
    errorList.replaceChildren();
    if (!value.items.length)
      errorList.append(node("p", App.t("frontend.system_health.no_recent_errors_or_warnings"), "text-muted mb-0"));
    for (const entry of value.items) {
      const row = node("div", "", "border rounded p-3 text-break");
      row.dataset.healthError = "1";
      const top = node("div", "", "d-flex flex-wrap align-items-center gap-2");
      top.append(
        node("span", entry.level, "badge badge-light-" + (entry.level === "error" ? "danger" : "warning")),
        node("small", date(entry.time), "text-muted")
      );
      if (Number(entry.count || 1) > 1) top.append(node("span", "×" + entry.count, "badge badge-light-secondary"));
      row.append(top, node("p", entry.message || "—", "font-monospace fs-7 mt-2 mb-1"));
      const context = [
        entry.statusCode ? "HTTP " + entry.statusCode : "",
        [entry.method, entry.path].filter(Boolean).join(" "),
        entry.code,
        entry.requestId ? "requestId=" + entry.requestId : ""
      ]
        .filter(Boolean)
        .join(" · ");
      if (context) row.append(node("div", context, "text-muted fs-8 font-monospace"));
      const detail =
        entry.detail ||
        entry.details?.error?.message ||
        (typeof entry.details?.error === "string" ? entry.details.error : "") ||
        entry.details?.message ||
        "";
      if (detail) row.append(node("div", detail, "text-danger fs-7 mt-2"));
      errorList.append(row);
    }
  }
  function render(value) {
    if (!active() || !value?.runtime) return;
    loadStatus.replaceChildren();
    data = value;
    summary.textContent = labels[value.status] || labels.unknown;
    summary.className = "badge badge-light-" + color(value.status);
    updated.textContent = App.t("frontend.system_health.checked") + date(value.checkedAt);
    for (const key of Object.keys(cards)) {
      const part = value[key] || { status: "unknown" },
        card = cards[key];
      card.badge.textContent = labels[part.status] || labels.unknown;
      card.badge.className = "badge badge-light-" + color(part.status);
      card.details.replaceChildren();
      const line = text => card.details.append(node("p", text, "mb-2"));
      if (key === "mongodb")
        line(
          part.status === "up"
            ? App.t("frontend.system_health.ping_latency") + part.latencyMs + " ms"
            : App.t("frontend.system_health.mongodb_is_disconnected_or_its_ping_timed_out")
        );
      if (key === "urlBlocklist") {
        if (part.verified !== null && part.verified !== undefined)
          line(App.t("url_blocklist.applied_revision", { revision: part.verified }));
        if (part.checkedAt) line(App.t("frontend.system_health.last_check") + date(part.checkedAt));
        const reasonKey = {
          sync_failed: "url_blocklist.sync_failed",
          redis_unavailable: "url_blocklist.redis_unavailable",
          stale: "url_blocklist.stale"
        }[part.reason];
        if (reasonKey) line(App.t(reasonKey));
        if (part.counter) {
          const sourceKey = {
            local: "url_blocklist.counter_local",
            redis: "url_blocklist.counter_redis",
            unmeasured: "url_blocklist.counter_unmeasured"
          }[part.counter];
          if (sourceKey) line(App.t(sourceKey));
        }
        if (part.counterDiagnostics?.attempts)
          line(App.t("url_blocklist.counter_diagnostics", part.counterDiagnostics));
        if (part.evidenceUnavailable) line(App.t("url_blocklist.stats_unavailable"));
        if (part.evidence) {
          const evidence = part.evidence;
          line(App.t("url_blocklist.fleet_observed", evidence.fleet));
          line(App.t("url_blocklist.capacity_used", evidence.capacity));
          if (evidence.queue.state === "observed") line(App.t("url_blocklist.health_queue", evidence.queue));
          line(
            App.t("url_blocklist.health_edge", {
              nginx: evidence.edge.nginx.pending,
              cloudflare: evidence.edge.cloudflare.pending
            })
          );
          if (evidence.expiryDue) line(App.t("url_blocklist.health_expiry_due"));
        }
      }
      if (key === "smtp") {
        if (part.autoCheck) line(App.t("nc.smtp_interval", { seconds: part.intervalSeconds }));
        if (part.lastSuccessAt) line(App.t("nc.last_success") + ": " + date(part.lastSuccessAt));
        if (part.lastFailureAt) line(App.t("nc.last_failure") + ": " + date(part.lastFailureAt));
        if (part.consecutiveFailures) line(App.t("nc.failure_count", { count: part.consecutiveFailures }));
        if (part.status === "stale") line(App.t("nc.smtp_stale"));
        if (part.reason === "recipient_rejected") line(App.t("nc.smtp_recipient_warning"));
        const history = node("button", App.t("nc.smtp_history"), "btn btn-sm btn-light-primary mt-2");
        history.type = "button";
        history.onclick = () => void showSmtpHistory(panel);
        card.details.append(history);
        if (part.checkedAt) line(App.t("frontend.system_health.last_check") + date(part.checkedAt));
        if (part.latencyMs !== null) line(App.t("frontend.system_health.check_duration") + part.latencyMs + " ms");
        if (part.status === "unchecked") line(App.t("nc.smtp_auto_help"));
        if (part.reason && part.status === "down")
          line(
            part.reason === "authentication_failed"
              ? App.t("frontend.system_health.smtp_rejected_authentication_check_the_credentials")
              : App.t("frontend.system_health.smtp_connection_failed_check_settings_and_network")
          );
      }
      // BK7: recovery health — last restore/drill status, backup freshness, and
      // coordinator liveness so operators see recovery readiness at a glance.
      if (key === "recovery") {
        if (part.status === "up") {
          if (part.lastBackupAt) line(App.t("frontend.system_health.last_backup") + ": " + date(part.lastBackupAt));
          if (part.lastDrillAt) line(App.t("frontend.system_health.last_drill") + ": " + date(part.lastDrillAt));
          if (part.backupCount !== undefined)
            line(App.t("frontend.system_health.backups_available") + ": " + part.backupCount);
          if (part.drillFresh) line(App.t("frontend.system_health.drill_fresh"));
          else line(App.t("frontend.system_health.drill_stale"));
        } else if (part.status === "down") {
          line(App.t("frontend.system_health.recovery_unavailable"));
          if (part.reason) line(part.reason);
        } else if (part.status === "stale") {
          line(App.t("frontend.system_health.recovery_stale"));
          if (part.reason) line(part.reason);
        }
        if (part.checkedAt) line(App.t("frontend.system_health.last_check") + date(part.checkedAt));
      }
      if (key === "labDr") {
        const reasons = {
          ldr_observer_disabled: App.t("frontend.system_health.lab_dr.observer_disabled"),
          ldr_observer_unavailable_or_stale: App.t("frontend.system_health.lab_dr.observer_unavailable"),
          ldr_lab_offline: App.t("frontend.system_health.lab_dr.lab_offline"),
          ldr_lab_unknown: App.t("frontend.system_health.lab_dr.lab_unknown"),
          ldr_backup_unverified_or_stale: App.t("frontend.system_health.lab_dr.backup_unverified"),
          ldr_observer_attested: App.t("frontend.system_health.lab_dr.observer_attested")
        };
        line(reasons[part.reason] || App.t("frontend.system_health.lab_dr.evidence_unavailable"));
        if (part.checkedAt) line(App.t("frontend.system_health.last_check") + date(part.checkedAt));
        if (Number.isFinite(part.backupAgeHours))
          line(App.t("frontend.system_health.lab_dr.backup_age") + part.backupAgeHours.toFixed(1) + " h");
        if (Number.isInteger(part.verifiedRecordCount))
          line(App.t("frontend.system_health.lab_dr.verified_records") + part.verifiedRecordCount);
        line(App.t("frontend.system_health.lab_dr.observation_only"));
      }
      if (key === "cpu") {
        line(
          App.t("frontend.system_health.usage") +
            (Number.isFinite(part.usagePercent) ? part.usagePercent.toLocaleString(vi ? "vi-VN" : "en-US") + "%" : "—")
        );
        addProgress(card.details, part.usagePercent, part.level);
        line(App.t("frontend.system_health.logical_cpus") + part.cores);
        line(
          App.t("frontend.system_health.load_average_1_5_15_min") +
            (Array.isArray(part.loadAverage) ? part.loadAverage.join(" / ") : "—")
        );
      }
      if (key === "memory") {
        line(
          App.t("frontend.system_health.used") +
            bytes(part.usedBytes) +
            " / " +
            bytes(part.totalBytes) +
            " (" +
            part.usedPercent +
            "%)"
        );
        line(App.t("frontend.system_health.available") + bytes(part.availableBytes));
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
      }
      if (key === "disk") {
        if (part.status === "unknown") line(App.t("frontend.system_health.disk_capacity_is_unavailable"));
        else {
          line(
            App.t("frontend.system_health.available_2") +
              bytes(part.availableBytes) +
              " / " +
              bytes(part.totalBytes) +
              " (" +
              part.availablePercent +
              "%)"
          );
          line(App.t("frontend.system_health.used") + bytes(part.usedBytes) + " (" + part.usedPercent + "%)");
          addProgress(card.details, part.usedPercent, part.level);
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
          ? App.t("frontend.system_health.disk_usage_is_at_or_above_90_free_space_immediately_to_avoid_serv")
          : diskLevel === "warning"
            ? App.t("frontend.system_health.disk_usage_is_at_or_above_80_consider_cleaning_logs_cache_or_unne")
            : App.t("frontend.system_health.disk_usage_is_at_or_above_70_storage_is_being_monitored_closely");
      diskAlert.className = "alert alert-" + alertClass + " d-flex align-items-center gap-3 mb-5";
      diskAlert.textContent = diskMessage + " (" + value.disk.usedPercent + "%)";
      if (lastDiskLevel !== null && lastDiskLevel !== diskLevel) App.toast(diskMessage, diskLevel === "critical");
    }
    lastDiskLevel = diskLevel;

    runtime.replaceChildren(node("h3", App.t("frontend.system_health.application_process"), "fs-5"));
    const uptime =
      Math.floor(value.runtime.uptimeSeconds / 3600) +
      App.t("frontend.system_health.hours") +
      Math.floor((value.runtime.uptimeSeconds % 3600) / 60) +
      App.t("frontend.system_health.minutes");
    runtime.append(
      node(
        "p",
        App.t("frontend.system_health.version") + value.runtime.version + " · Node.js " + value.runtime.nodeVersion,
        "mb-2"
      ),
      node("p", App.t("frontend.system_health.uptime") + uptime, "mb-2"),
      node(
        "p",
        App.t("frontend.system_health.process_memory") +
          bytes(value.runtime.rssBytes) +
          " · Heap: " +
          bytes(value.runtime.heapUsedBytes),
        "mb-0"
      )
    );
    renderErrors(value.errors);
  }
  async function showSmtpHistory(target) {
    if (!active()) return;
    const old = target.querySelector("[data-smtp-history]");
    if (old) {
      old.remove();
      return;
    }
    const area = node("div", "", "mt-4");
    area.dataset.smtpHistory = "1";
    const rows = node("div", "", "d-flex flex-column gap-3");
    area.append(rows);
    target.append(area);
    try {
      let cursor = null,
        busy = false;
      const more = node("button", App.t("nc.load_more"), "btn btn-sm btn-light mt-3");
      more.type = "button";
      area.append(more);
      const next = async () => {
        if (busy || !active() || !area.isConnected) return;
        busy = true;
        more.disabled = true;
        try {
          const query = new URLSearchParams({ limit: "10" });
          if (cursor) query.set("cursor", cursor);
          const result = (await App.request("/api/admin/system/health/smtp/history?" + query)).data;
          if (!active() || !area.isConnected) return;
          for (const item of result.items) {
            rows.append(
              node(
                "div",
                date(item.checkedAt) +
                  " · " +
                  (labels[item.status] || item.status) +
                  " · " +
                  App.t(
                    item.source === "probe"
                      ? "nc.smtp_probe"
                      : item.source === "acknowledge"
                        ? "nc.smtp_acknowledged"
                        : "nc.smtp_send"
                  ) +
                  (item.reason ? " · " + App.t(`nc.smtp_reason_` + item.reason) : ""),
                "border-bottom pb-2 text-break"
              )
            );
          }
          if (!rows.children.length) rows.append(node("div", App.t("nc.history_empty"), "text-muted"));
          cursor = result.nextCursor;
          more.hidden = !cursor;
        } catch (error) {
          if (active() && area.isConnected) App.toast(error.message, true);
        } finally {
          busy = false;
          more.disabled = false;
        }
      };
      more.onclick = () => void next();
      await next();
    } catch (error) {
      if (active()) App.toast(error.message, true);
    }
  }
  async function load(path, options = {}) {
    if (!active() || requestBusy) return;
    const write = options.method === "POST";
    if (write && !canWrite) return;
    readController?.abort();
    if (write) requestBusy = true;
    const controller = write ? null : new AbortController();
    if (controller) readController = controller;
    const generation = ++readGeneration,
      version = liveVersion;
    try {
      const result = (await App.request(path, write ? options : { ...options, signal: controller.signal })).data;
      if (active() && generation === readGeneration && version === liveVersion) render(result);
      if (active() && write) {
        const ok = result.smtp.status === "up";
        App.toast(
          ok
            ? App.t("frontend.system_health.smtp_connection_succeeded")
            : result.smtp.status === "not_configured"
              ? App.t("frontend.system_health.smtp_is_not_configured")
              : App.t("frontend.system_health.smtp_connection_was_not_confirmed_see_its_status_for_details"),
          !ok
        );
      } else if (active() && path.includes("refresh=1")) App.toast(App.t("frontend.system_health.status_updated"));
    } catch (error) {
      if (!active() || controller?.signal.aborted) return;
      if (write) App.toast(error.message, true);
      else {
        if (generation !== readGeneration || version !== liveVersion) return;
        const retry = node("button", App.t("frontend.system_health.retry_snapshot"), "btn btn-sm btn-light-primary");
        retry.type = "button";
        retry.dataset.healthRetry = "1";
        retry.addEventListener("click", () => void load(path));
        loadStatus.replaceChildren(node("span", error.message, "text-break me-3"), retry);
      }
    } finally {
      if (write) requestBusy = false;
    }
  }
  actions.append(
    App.actionMenu(
      [
        { label: App.t("login_security.refresh"), action: () => load("/api/admin/system/health?refresh=1") },
        ...(canWrite
          ? [
              {
                label: App.t("frontend.system_health.check_smtp"),
                action: () => load("/api/admin/system/health/smtp", { method: "POST", body: {} })
              },
              {
                label: App.t("nc.smtp_acknowledge"),
                action: async () => {
                  if (await App.confirm(App.t("nc.smtp_acknowledge_confirm")))
                    return load("/api/admin/system/health/smtp/acknowledge", { method: "POST", body: {} });
                }
              }
            ]
          : []),
        { label: App.t("frontend.system_health.open_system_logs"), action: openLogs }
      ],
      { label: App.t("login_security.actions") }
    )
  );
  const onHealth = value => {
    if (!active() || !value?.mongodb) return;
    liveVersion += 1;
    render(value);
  };
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    connection.className = "bullet bullet-dot bg-warning h-10px w-10px";
    connection.setAttribute("aria-label", App.t("frontend.audit_log.connecting"));
    const generation = ++watchGeneration,
      version = liveVersion;
    socket.emit("system:health-watch", true, result => {
      if (!active() || generation !== watchGeneration || document.hidden) return;
      if (result?.error === "busy") return;
      if (result?.error) {
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        connection.setAttribute("aria-label", App.t("activity.offline"));
        return;
      }
      if (version === liveVersion) onHealth(result);
      connection.className = "bullet bullet-dot bg-success h-10px w-10px";
      connection.setAttribute("aria-label", App.t("activity.realtime"));
    });
  }
  const disconnected = () => {
    watchGeneration += 1;
    if (!active()) return;
    connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
    connection.setAttribute("aria-label", App.t("activity.offline"));
  };
  const onLog = entry => {
    if (!active() || !data || new Date(entry.time).getTime() < Date.now() - 86400000) return;
    liveVersion += 1;
    const detail =
      entry.detail ||
      entry.details?.error?.message ||
      (typeof entry.details?.error === "string" ? entry.details.error : "") ||
      entry.details?.message ||
      "";
    const key = [entry.level, entry.message, entry.statusCode, entry.method, entry.path, detail].join("|");
    const existing = data.errors.items.find(
      item => [item.level, item.message, item.statusCode, item.method, item.path, item.detail || ""].join("|") === key
    );
    if (existing) {
      existing.count = Number(existing.count || 1) + 1;
      existing.time = entry.time;
      existing.requestId = entry.requestId || existing.requestId;
    } else data.errors.items = [{ ...entry, detail, count: 1 }, ...data.errors.items].slice(0, 8);
    renderErrors(data.errors);
  };
  const visible = () => {
    if (document.hidden) {
      watchGeneration += 1;
      socket?.emit("system:health-watch", false);
    } else watch();
  };
  socket?.on("connect", watch);
  socket?.on("disconnect", disconnected);
  socket?.on("system:health", onHealth);
  socket?.on("system:log", onLog);
  document.addEventListener("visibilitychange", visible);
  if (socket?.connected) watch();
  else disconnected();
  void load("/api/admin/system/health");
  return () => {
    ended = true;
    readGeneration += 1;
    watchGeneration += 1;
    readController?.abort();
    socket?.emit("system:health-watch", false);
    socket?.off("connect", watch);
    socket?.off("disconnect", disconnected);
    socket?.off("system:health", onHealth);
    socket?.off("system:log", onLog);
    document.removeEventListener("visibilitychange", visible);
  };
};
