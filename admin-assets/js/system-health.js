"use strict";

/** One initial read, then snapshots from the shared, permission-scoped socket. */
window.renderSystemHealth = (panel, vi, openLogs, options = {}) => {
  const canWrite = options.canWrite === true;
  const t = (key, vars) => App.t(`frontend.system_health.${key}`, vars);
  const node = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  const icon = name => {
    const item = node("i", "", "ki-outline ki-" + name);
    item.setAttribute("aria-hidden", "true");
    return item;
  };
  const button = (text, handler, cls = "btn-light-primary") => {
    const item = node("button", text, "btn btn-sm " + cls);
    item.type = "button";
    item.onclick = handler;
    return item;
  };
  const labels = {
    acknowledged: App.t("nc.smtp_acknowledged"),
    stale: App.t("nc.smtp_stale_label"),
    up: t("operational"),
    warning: t("attention_needed"),
    down: t("unavailable"),
    unknown: t("unknown"),
    unchecked: t("not_checked"),
    checking: t("checking"),
    not_configured: t("not_configured"),
    disabled: t("disabled")
  };
  const smtpReasons = {
    authentication_failed: App.t("nc.smtp_reason_authentication_failed"),
    connection_failed: App.t("nc.smtp_reason_connection_failed"),
    connection_timeout: App.t("nc.smtp_reason_connection_timeout"),
    tls_failed: App.t("nc.smtp_reason_tls_failed"),
    recipient_rejected: App.t("nc.smtp_reason_recipient_rejected")
  };
  function badge(element, state) {
    const color =
      state === "up"
        ? "success"
        : state === "down"
          ? "danger"
          : ["disabled", "unknown", "not_configured"].includes(state)
            ? "secondary"
            : "warning";
    const label = labels[state] || labels.unknown;
    if (element.textContent !== label) element.textContent = label;
    element.className = "badge badge-light-" + color;
  }
  const date = value => (value ? App.formatDateTime(value) || "—" : "—");
  const formatter = new Intl.NumberFormat(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 2 });
  const number = value => (Number.isFinite(value) ? formatter.format(value) : "—");
  const bytes = value => {
    if (!Number.isFinite(value)) return "—";
    let n = value,
      unit = 0;
    const units = ["B", "KB", "MB", "GB", "TB"];
    while (n >= 1024 && unit < units.length - 1) {
      n /= 1024;
      unit++;
    }
    return number(Math.round(n * 10) / 10) + " " + units[unit];
  };
  let ended = false,
    data = null,
    requestBusy = false,
    lastDiskLevel = null;
  let readController,
    historyController,
    staleTimer,
    readGeneration = 0,
    liveVersion = 0,
    watchGeneration = 0;
  const socket = App.socket;
  const root = node("div", "", "health-center");
  const active = () => !ended && root.isConnected;
  const sheet = node("link");
  sheet.rel = "stylesheet";
  const release = panel.closest("[data-admin-root]")?.dataset.release || "dev";
  sheet.href = "/api/admin/assets/css/system-health.css?v=" + encodeURIComponent(release);

  const header = node("div", "", "health-header");
  const title = node("div", "", "health-title");
  const summary = node("span");
  summary.dataset.healthSummary = "";
  summary.setAttribute("role", "status");
  badge(summary, "checking");
  const meta = node("div", "", "health-meta");
  const updated = node("span");
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  connection.dataset.healthConnection = "1";
  connection.setAttribute("role", "img");
  const stale = node("span", "", "text-warning");
  stale.dataset.healthDelayed = "";
  stale.setAttribute("role", "status");
  meta.append(connection, updated, stale);
  title.append(node("h2", t("system_health_center")), summary, meta);
  const actions = node("div", "", "d-flex align-items-center");
  actions.dataset.healthActions = "1";
  header.append(icon("pulse"), title, actions);
  const loadStatus = node("div", "", "health-meta");
  loadStatus.dataset.healthStatus = "1";
  loadStatus.setAttribute("role", "status");
  const diskAlert = node("div", "", "alert d-none");
  diskAlert.dataset.healthDiskAlert = "1";

  const metrics = window.createHealthMetrics({ node, icon, t, badge, bytes, number, active });
  const overview = node("div", "", "health-overview");
  const services = node("section", "", "card card-flush health-panel health-services");
  const serviceHeader = node("div", "", "health-heading");
  const filter = node("label", "", "form-check form-switch form-check-custom form-check-solid");
  const attention = node("input", "", "form-check-input w-30px h-20px");
  attention.type = "checkbox";
  attention.dataset.healthAttention = "";
  attention.onchange = filterServices;
  const filterName = node("span", t("attention_filter", { total: 0 }), "form-check-label");
  filter.append(attention, filterName);
  serviceHeader.append(node("h3", t("services")), filter);
  services.append(serviceHeader);
  const cards = {};
  for (const [key, name, symbol] of [
    ["mongodb", "MongoDB", "data"],
    ["smtp", "SMTP", "sms"],
    ["socket", t("realtime_service"), "wifi"],
    ["recovery", t("recovery"), "cloud-download"],
    ["urlBlocklist", App.t("url_blocklist.title"), "shield-tick"],
    ["labDr", t("lab_dr.title"), "technology-2"]
  ]) {
    const row = node("details");
    row.dataset.healthComponent = key;
    const top = node("summary");
    const state = node("span");
    const stat = node("small");
    const label = node("span", name);
    label.append(stat);
    top.append(icon(symbol), label, state, icon("arrow-down"));
    const details = node("div", "", "health-service-info");
    row.append(top, details);
    cards[key] = { state, row, stat, details };
    services.append(row);
  }
  const allClear = node("p", t("all_clear"), "health-empty");
  allClear.hidden = true;
  services.append(allClear);
  const smtpHistory = button(App.t("nc.smtp_history"), toggleHistory);
  smtpHistory.dataset.healthHistory = "";
  smtpHistory.setAttribute("aria-expanded", "false");
  const history = node("div");
  history.id = "health-smtp-history";
  smtpHistory.setAttribute("aria-controls", history.id);
  cards.smtp.row.append(smtpHistory, history);
  overview.append(services, metrics.telemetry);
  const errors = node("section", "", "card card-flush health-panel health-journal");
  const errorHead = node("div", "", "health-heading");
  const logs = button(t("open_system_logs"), openLogs, "btn-link");
  logs.append(icon("arrow-right"));
  errorHead.append(node("h3", t("errors_and_warnings_in_the_last_24_hours")), logs);
  const tools = node("div", "", "health-filters");
  const field = node("div", "", "health-search");
  const search = node("input", "", "form-control form-control-sm form-control-solid");
  search.type = "search";
  search.ariaLabel = search.placeholder = t("search_errors");
  search.dataset.healthSearch = "";
  search.oninput = renderErrors;
  field.append(icon("magnifier"), search);
  tools.append(field);
  let severity = "all",
    renderedErrors;
  const levels = { all: t("all"), error: t("error"), warn: t("warn") };
  const filters = node("div", "", "health-levels");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", t("severity"));
  for (const [key, label] of Object.entries(levels)) {
    const control = button(
      label,
      () => {
        severity = key;
        renderErrors();
      },
      "btn-light"
    );
    control.dataset.healthLevel = key;
    filters.append(control);
  }
  tools.append(filters);
  const errorCount = node("div", "", "health-meta");
  errorCount.dataset.healthCount = "";
  errorCount.setAttribute("role", "status");
  const errorList = node("div");
  errorList.dataset.healthErrors = "1";
  errors.append(errorHead, tools, errorCount, errorList);
  const content = node("div", "", "health-content");
  content.hidden = true;
  content.append(diskAlert, metrics.resources, overview, errors);
  panel.replaceChildren(sheet, root);
  root.append(header, loadStatus, content);

  function filterServices() {
    let total = 0;
    for (const { row, needsCheck } of Object.values(cards)) {
      if (needsCheck) total++;
      row.hidden = attention.checked && !needsCheck;
    }
    filterName.textContent = t("attention_filter", { total });
    allClear.hidden = !attention.checked || total > 0;
  }

  const normalize = value => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("\u0111", "d");
  function renderErrors() {
    if (!data) return;
    const items = data.errors?.items || [];
    const query = normalize(search.value.trim());
    // Preserve focus on request links and text selections across unchanged snapshots.
    const signature = JSON.stringify([severity, query, data.errors]);
    if (renderedErrors === signature) return;
    renderedErrors = signature;
    for (const control of filters.children) {
      const level = control.dataset.healthLevel;
      const total = level === "all" ? items.length : items.filter(item => item.level === level).length;
      control.textContent = levels[level] + " (" + total + ")";
      control.setAttribute("aria-pressed", String(level === severity));
    }
    const matches = items.filter(entry => {
      if (severity !== "all" && severity !== entry.level) return false;
      return (
        !query ||
        normalize(
          [entry.message, entry.method, entry.path, entry.code, entry.statusCode, entry.requestId, entry.detail].join(
            " "
          )
        ).includes(query)
      );
    });
    errorCount.textContent =
      t("groups", { shown: matches.length, total: items.length }) +
      (data.errors?.source === "memory" ? " · " + t("memory_source") : "");
    errorList.replaceChildren();
    if (!matches.length) {
      const empty = node("div", items.length ? t("no_matches") : t("no_recent_errors_or_warnings"), "health-empty");
      if (items.length)
        empty.append(
          button(
            t("reset"),
            () => {
              search.value = "";
              severity = "all";
              renderErrors();
              search.focus();
            },
            "btn-link"
          )
        );
      errorList.append(empty);
    }
    for (const entry of matches) {
      const row = node("article");
      row.dataset.healthError = "1";
      const top = node("div", "", "health-meta");
      top.append(
        node(
          "span",
          App.t(entry.level === "error" ? "admin_p0.log_error" : "admin_p0.log_warning"),
          "badge badge-light-" + (entry.level === "error" ? "danger" : "warning")
        ),
        node("strong", entry.message || "—", "font-monospace")
      );
      if (entry.count > 1) top.append(node("span", "×" + entry.count, "badge badge-light-secondary"));
      top.append(node("time", date(entry.time)));
      row.append(top);
      const context = [
        entry.statusCode ? "HTTP " + entry.statusCode : "",
        [entry.method, entry.path].filter(Boolean).join(" "),
        entry.code
      ]
        .filter(Boolean)
        .join(" · ");
      if (context || entry.requestId) {
        const info = node("div", context, "font-monospace health-meta");
        if (entry.requestId) {
          const label = App.t("frontend.audit_log.request_id") + " " + entry.requestId;
          if (/^[A-Za-z0-9._:-]{1,160}$/.test(entry.requestId)) {
            const link = node("a", label);
            link.href = "/admin?tab=logs&requestId=" + encodeURIComponent(entry.requestId);
            link.title = App.t("admin_journals.related_system");
            link.append(icon("arrow-right"));
            info.append(link);
          } else info.append(node("span", label));
        }
        row.append(info);
      }
      if (entry.detail) row.append(node("div", entry.detail));
      errorList.append(row);
    }
  }

  function renderServices(value) {
    for (const [key, card] of Object.entries(cards)) {
      const part = value[key] || { status: "unknown" };
      const state = key === "labDr" && part.enabled === false ? "disabled" : part.status;
      card.needsCheck = state !== "up" && state !== "disabled";
      card.priority = state === "down" ? 0 : state === "warning" ? 1 : card.needsCheck ? 2 : state === "up" ? 3 : 4;
      badge(card.state, state);
      card.details.replaceChildren();
      const line = text => card.details.append(node("p", text));
      const latency = Number.isFinite(part.latencyMs) ? number(part.latencyMs) + " ms" : "";
      const checked = part.checkedAt && t("last_check") + date(part.checkedAt);
      card.stat.textContent = "";
      if (key === "mongodb") {
        card.stat.textContent = latency;
        if (state === "up") line(t("ping_latency") + (latency || "—"));
        else if (state === "down") line(t("mongodb_is_disconnected_or_its_ping_timed_out"));
        line(t("last_check") + date(value.checkedAt));
      }
      if (key === "socket") {
        if (Number.isFinite(part.connections))
          card.stat.textContent = t("connections", { total: number(part.connections) });
        line(t("socket_scope"));
        line(t("last_check") + date(value.checkedAt));
      }
      if (key === "smtp") {
        card.stat.textContent = latency;
        if (checked) line(checked);
        if (latency) line(t("check_duration") + latency);
        if (part.autoCheck) line(App.t("nc.smtp_interval", { seconds: part.intervalSeconds }));
        if (part.lastSuccessAt) line(App.t("nc.last_success") + " · " + date(part.lastSuccessAt));
        if (part.lastFailureAt) line(App.t("nc.last_failure") + " · " + date(part.lastFailureAt));
        if (part.consecutiveFailures) line(App.t("nc.failure_count", { count: part.consecutiveFailures }));
        if (state === "stale") line(App.t("nc.smtp_stale"));
        if (state === "unchecked" && part.autoCheck) line(App.t("nc.smtp_auto_help"));
        if (state === "not_configured") line(t("smtp_is_not_configured"));
        if (part.reason === "recipient_rejected") line(App.t("nc.smtp_recipient_warning"));
        if (state === "down")
          line(
            t(
              part.reason === "authentication_failed"
                ? "smtp_rejected_authentication_check_the_credentials"
                : "smtp_connection_failed_check_settings_and_network"
            )
          );
        if (!canWrite) line(t("smtp_writer_required"));
      }
      if (key === "recovery") {
        if (Number.isInteger(part.backupCount))
          card.stat.textContent = t("backup_count", { total: number(part.backupCount) });
        if (part.reason === "recovery_check_failed") line(t("recovery_failed"));
        else if (state === "down") line(t("recovery_unavailable"));
        else if (state === "stale") line(t("recovery_stale"));
        if (part.coordinator) line(t("coordinator") + " · " + (labels[part.coordinator] || labels.unknown));
        if (part.lastBackupAt) line(t("last_backup") + " · " + date(part.lastBackupAt));
        if (part.lastDrillAt) line(t("last_drill") + " · " + date(part.lastDrillAt));
        if (part.drillFresh !== undefined) line(t(part.drillFresh ? "drill_fresh" : "drill_missing"));
        if (checked) line(checked);
      }
      if (key === "urlBlocklist") {
        if (part.verified !== null && part.verified !== undefined)
          line(App.t("url_blocklist.applied_revision", { revision: part.verified }));
        if (checked) line(checked);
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
        if (checked) line(checked);
        if (Number.isFinite(part.backupAgeHours))
          line(App.t("frontend.system_health.lab_dr.backup_age") + part.backupAgeHours.toFixed(1) + " h");
        if (Number.isInteger(part.verifiedRecordCount))
          line(App.t("frontend.system_health.lab_dr.verified_records") + part.verifiedRecordCount);
        line(App.t("frontend.system_health.lab_dr.observation_only"));
      }
    }
    // Put failures first without moving a row while the operator is inspecting it.
    if (!services.querySelector("details[open], details:focus-within")) {
      let previous = serviceHeader;
      for (const { row } of Object.values(cards).sort((a, b) => a.priority - b.priority)) {
        if (previous.nextElementSibling !== row) previous.after(row);
        previous = row;
      }
    }
    filterServices();
  }

  function render(value) {
    if (!active() || !value?.runtime) return;
    loadStatus.replaceChildren();
    data = value;
    content.hidden = false;
    badge(summary, value.status);
    updated.textContent = t("checked") + date(value.checkedAt);
    metrics.update(value);
    renderServices(value);
    renderErrors();
    const level = value.disk?.level;
    const messages = {
      critical: "disk_usage_is_at_or_above_90_free_space_immediately_to_avoid_serv",
      warning: "disk_usage_is_at_or_above_80_consider_cleaning_logs_cache_or_unne",
      notice: "disk_usage_is_at_or_above_70_storage_is_being_monitored_closely"
    };
    diskAlert.hidden = !messages[level];
    if (!diskAlert.hidden) {
      const message = t(messages[level]);
      diskAlert.className =
        "alert mb-0 alert-" + (level === "critical" ? "danger" : level === "notice" ? "info" : "warning");
      diskAlert.textContent = message;
      if (lastDiskLevel && lastDiskLevel !== level) App.toast(message, level === "critical");
    }
    lastDiskLevel = level;
  }

  function toggleHistory() {
    const old = history.querySelector("[data-smtp-history]");
    smtpHistory.setAttribute("aria-expanded", String(!old));
    if (old) {
      historyController?.abort();
      old.remove();
      return;
    }
    const controller = new AbortController();
    historyController = controller;
    const area = node("div", "", "health-history");
    area.dataset.smtpHistory = "1";
    const rows = node("div");
    const more = button(App.t("nc.load_more"), next, "btn-light");
    area.append(rows, more);
    history.append(area);
    let cursor;
    async function next() {
      if (!active() || !area.isConnected || more.disabled) return;
      more.disabled = true;
      more.textContent = App.t("common.loading");
      try {
        const query = new URLSearchParams({ limit: "10" });
        if (cursor) query.set("cursor", cursor);
        const { data: result } = await App.request("/api/admin/system/health/smtp/history?" + query, {
          signal: controller.signal
        });
        if (!active() || !area.isConnected) return;
        for (const item of result.items) {
          const source =
            item.source === "probe"
              ? "nc.smtp_probe"
              : item.source === "acknowledge"
                ? "nc.smtp_acknowledged"
                : "nc.smtp_send";
          rows.append(
            node(
              "div",
              [date(item.checkedAt), labels[item.status] || labels.unknown, App.t(source), smtpReasons[item.reason]]
                .filter(Boolean)
                .join(" · ")
            )
          );
        }
        if (!rows.children.length) rows.append(node("div", App.t("nc.history_empty")));
        cursor = result.nextCursor;
        more.hidden = !cursor;
        more.textContent = App.t("nc.load_more");
      } catch (error) {
        if (active() && area.isConnected && !controller.signal.aborted) {
          more.textContent = t("retry_snapshot");
          App.toast(error.message, true);
        }
      } finally {
        more.disabled = false;
      }
    }
    void next();
  }
  async function load(path, options = {}) {
    if (!active() || requestBusy) return;
    const write = options.method === "POST";
    if (write && !canWrite) return;
    readController?.abort();
    if (write) {
      requestBusy = true;
      loadStatus.replaceChildren();
    }
    const controller = write ? null : new AbortController();
    if (controller) readController = controller;
    if (!write) loadStatus.textContent = t("checking_2");
    const generation = ++readGeneration,
      version = liveVersion;
    try {
      const result = (await App.request(path, write ? options : { ...options, signal: controller.signal })).data;
      if (active() && generation === readGeneration && version === liveVersion) render(result);
      if (active() && write) {
        if (path.endsWith("/acknowledge")) {
          App.toast(t("ack_processed"));
          return;
        }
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
        if (!data) badge(summary, "unknown");
        const retry = button(t("retry_snapshot"), () => void load(path));
        retry.dataset.healthRetry = "1";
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

  function connectionState(color, label, message = "") {
    connection.className = "bullet bullet-dot bg-" + color + " h-10px w-10px";
    connection.setAttribute("aria-label", label);
    connection.title = label;
    stale.textContent = message;
  }
  function expectUpdate(seconds = 5) {
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => {
      if (active() && !document.hidden) connectionState("warning", t("delayed"), t("delayed"));
    }, seconds * 3000);
  }
  const onHealth = value => {
    if (!active() || document.hidden || !value?.mongodb || !value.runtime) return;
    liveVersion++;
    connectionState("success", App.t("activity.realtime"));
    expectUpdate(value.intervalSeconds);
    render(value);
  };
  function watch() {
    if (!active() || !socket?.connected || document.hidden) return;
    connectionState("warning", App.t("frontend.audit_log.connecting"));
    expectUpdate();
    const generation = ++watchGeneration,
      version = liveVersion;
    socket.emit("system:health-watch", true, result => {
      if (!active() || generation !== watchGeneration || document.hidden || version !== liveVersion) return;
      if (result?.error === "busy") return;
      if (result?.error) return disconnected();
      onHealth(result);
    });
  }
  const disconnected = () => {
    watchGeneration++;
    clearTimeout(staleTimer);
    if (active()) connectionState("danger", App.t("activity.offline"), t("offline"));
  };
  const logKey = entry =>
    JSON.stringify([
      entry.level,
      entry.message,
      entry.statusCode,
      entry.method || "",
      entry.path || "",
      entry.code || "",
      entry.detail || ""
    ]);
  const onLog = entry => {
    if (!active() || !data?.errors || document.hidden || !["error", "warn"].includes(entry?.level)) return;
    const time = Date.parse(entry.time);
    if (!Number.isFinite(time) || time < Date.now() - 86400000) return;
    const details = entry.details || entry;
    const detail = String(
      entry.detail ||
        details.error?.message ||
        (typeof details.error === "string" ? details.error : "") ||
        entry.details?.message ||
        ""
    ).slice(0, 500);
    const item = {
      ...entry,
      detail,
      code: String(entry.code || details.error?.code || details.code || "").slice(0, 100)
    };
    const key = logKey(item);
    const items = data.errors.items;
    const index = items.findIndex(row => logKey(row) === key);
    const existing = index < 0 ? null : items.splice(index, 1)[0];
    item.count = existing ? Number(existing.count || 1) + 1 : 1;
    item.requestId ||= existing?.requestId;
    data.errors.items = [item, ...items].slice(0, 8);
    liveVersion++;
    if (!loadStatus.querySelector("[data-health-retry]")) loadStatus.replaceChildren();
    renderErrors();
  };
  const visible = () => {
    if (document.hidden) {
      watchGeneration++;
      clearTimeout(staleTimer);
      if (socket?.connected) socket.emit("system:health-watch", false);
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
    readGeneration++;
    watchGeneration++;
    clearTimeout(staleTimer);
    readController?.abort();
    historyController?.abort();
    metrics.destroy();
    if (socket?.connected) socket.emit("system:health-watch", false);
    socket?.off("connect", watch);
    socket?.off("disconnect", disconnected);
    socket?.off("system:health", onHealth);
    socket?.off("system:log", onLog);
    document.removeEventListener("visibilitychange", visible);
  };
};
