"use strict";
/** Shared, display-only application log formatter. Structured JSON storage/transport stays unchanged. */
(() => {
  if (window.QuangLogFormatter) return;

  const colors = {
    info: ["info", "information-5"],
    error: ["danger", "cross-circle"],
    warn: ["warning", "warning-2"],
    debug: ["secondary", "code"],
    log: ["secondary", "document"]
  };
  const events = {
    "cache.initialized": "cache_initialized",
    "cache.initialization_failed": "cache_failed",
    "cache.initialize_failed": "cache_failed",
    "cache.failed": "cache_failed",
    "realtime.cluster_initialized": "realtime_cluster_initialized",
    "realtime.socket_enabled": "realtime_socket_enabled",
    "realtime.socket_disabled": "realtime_socket_disabled",
    "realtime.cluster_publish_failed": "realtime_cluster_publish_failed",
    "realtime.handshake_failed": "realtime_handshake_failed",
    "realtime.pusher_failed": "realtime_pusher_failed",
    "database.connected": "database_connected",
    "server.started": "server_started",
    "server.startup_failed": "server_startup_failed",
    "server.shutdown_started": "server_shutdown_started",
    "server.shutdown_complete": "server_shutdown_complete",
    "server.shutdown_failed": "server_shutdown_failed",
    "server.shutdown_timeout": "server_shutdown_timeout",
    "node.draining": "node_draining",
    "process.unhandled_rejection": "process_unhandled_rejection",
    "process.uncaught_exception": "process_uncaught_exception",
    "system.log_store_failed": "system_log_store_failed",
    "system.alert_failed": "system_alert_failed",
    "incident.capture_failed": "incident_capture_failed",
    "request.completed": "request_completed",
    "request.failed": "request_failed",
    "request.rejected": "request_rejected",
    "security.sensitive_path_probe": "sensitive_path_probe",
    "task_center.reconcile_failed": "task_reconcile_failed",
    "tracing.slow_api": "slow_api",
    "system_updates.status_failed": "update_status_failed",
    "security.url_blocklist_sync_failed": "url_blocklist_sync_failed",
    "worker_overview.heartbeat_failed": "worker_heartbeat_failed",
    "processCpuPct.breach": "process_cpu_breach",
    "processRssMb.breach": "process_memory_breach",
    "requestRps.breach": "request_rate_breach",
    "jobBacklog.breach": "job_backlog_breach",
    "webhookBacklog.breach": "webhook_backlog_breach",
    "socketConnections.breach": "socket_connections_breach",
    "eventLoopP95Ms.breach": "event_loop_breach",
    "mongoLatencyMs.breach": "mongo_latency_breach",
    "redisLatencyMs.breach": "redis_latency_breach",
    "cluster.degraded.breach": "cluster_degraded",
    "slo.auth.breach": "slo_auth_breach",
    "slo.api.breach": "slo_api_breach",
    "slo.adminApi.breach": "slo_admin_api_breach",
    "slo.bffWeb.breach": "slo_web_breach",
    "slo.bffMobile.breach": "slo_mobile_breach",
    "slo.bffAdmin.breach": "slo_admin_dashboard_breach"
  };
  const auditEvents = {
    "user.email_change": "audit_user_email_changed",
    "docker.operation_approval_approved": "audit_docker_approval_approved",
    "docker.operation_approval_requested": "audit_docker_approval_requested",
    "docker.operation_approval_revoked": "audit_docker_approval_revoked",
    "docker.operation_prepared": "audit_docker_operation_prepared",
    "docker.operation_confirmed": "audit_docker_operation_confirmed",
    "docker.operation_succeeded": "audit_docker_operation_succeeded",
    "docker.operation_failed": "audit_docker_operation_failed",
    "docker.operation_reconciled": "audit_docker_operation_reconciled",
    "docker.build_prepared": "audit_docker_build_prepared",
    "docker.build_confirmed": "audit_docker_build_confirmed",
    "docker.build_succeeded": "audit_docker_build_succeeded",
    "docker.build_failed": "audit_docker_build_failed",
    "docker.build_reconciled": "audit_docker_build_reconciled",
    "docker.build_approval_requested": "audit_docker_build_approval_requested",
    "docker.build_approval_approved": "audit_docker_build_approval_approved",
    "docker.build_approval_revoked": "audit_docker_build_approval_revoked",
    "system.full_ci_requested": "audit_full_ci_requested",
    "system.full_ci_request_confirmed": "audit_full_ci_confirmed"
  };
  const excluded = new Set([
    "time",
    "timestamp",
    "level",
    "message",
    "error",
    "stack",
    "alert",
    "requestId",
    "details",
    "_id",
    "__v"
  ]);

  function parse(value, timestamp = "") {
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    let data = null;
    if (value && typeof value === "object" && !Array.isArray(value)) data = value;
    else if (typeof value === "string" && value.trimStart().startsWith("{")) {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
      } catch {}
    }
    if (!data) return { time: timestamp, level: "log", message: String(value ?? ""), meta: {}, raw };
    const meta = { ...data, ...(data.details && typeof data.details === "object" ? data.details : {}) };
    return {
      time: data.time || data.timestamp || timestamp,
      level: ["info", "error", "warn", "debug"].includes(data.level) ? data.level : "log",
      message: String(data.message ?? data.event ?? raw),
      meta,
      raw
    };
  }

  function time(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return "";
    const pad = n => String(n).padStart(2, "0");
    // Source log timestamps are UTC: show their original clock (e.g. 04:29Z -> 04:29).
    return (
      [pad(date.getUTCHours()), pad(date.getUTCMinutes()), pad(date.getUTCSeconds())].join(":") +
      " " +
      [pad(date.getUTCDate()), pad(date.getUTCMonth() + 1), date.getUTCFullYear()].join("/")
    );
  }

  function translate(log, t) {
    if (log.message === "cache.initialized" && log.level === "error") return t("cache_failed");
    const message = String(log.message).replace(/^capacity\./, "");
    const event = Object.hasOwn(events, message) && events[message];
    return event ? t(event) : log.message;
  }

  function incidentTitle(item, t) {
    const message = item.title || "";
    const translated = key => {
      const label = t(key);
      return typeof label === "string" && label !== key && !label.includes("{{") ? label : "";
    };
    const title = translate(
      { message, level: item.severity === "warning" ? "warn" : "error" },
      key => translated("log_format." + key) || message
    );
    if (title !== message) return title;
    if (!message || message === "System incident") return t("incidents_v2.system_incident");
    if (/^[a-z][a-z0-9]*(?:[._:-][a-z0-9_]+)+$/i.test(message))
      return translated(message) || t("incidents_v2.system_incident");
    return message;
  }

  function auditAction(action, t) {
    const key = auditEvents[action];
    return key ? t(key) : String(action ?? "");
  }

  function summary(log) {
    if (log.message.startsWith("cache.") && log.meta.redis != null) return "redis: " + String(log.meta.redis);
    const values = [];
    for (const [key, value] of Object.entries(log.meta)) {
      if (
        excluded.has(key) ||
        /pass(word)?|secret|token|cookie|authorization|credential|(?:api|access).?key/i.test(key)
      )
        continue;
      if (value === null || typeof value === "object" || (typeof value === "string" && value.length > 90)) continue;
      values.push(key + ": " + String(value));
      if (values.length === 3) break;
    }
    return values.join(", ");
  }

  function element(tag, value = "", cls = "") {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    if (cls) node.className = cls;
    return node;
  }

  function row(value, t, options = {}) {
    const log = value && Object.hasOwn(value, "meta") && Object.hasOwn(value, "raw") ? value : parse(value);
    const line = element("div", "", "d-flex flex-wrap align-items-start gap-2 py-2 border-bottom border-gray-200");
    line.dataset.logLevel = log.level;
    if (options.raw) {
      const raw = element("span", log.raw, "font-monospace fs-7 text-break");
      raw.style.whiteSpace = "pre-wrap";
      raw.style.overflowWrap = "anywhere";
      line.append(raw);
      return line;
    }
    const clock = options.formatTime ? options.formatTime(log.time) : time(log.time);
    if (clock) {
      const stamp = element("time", clock, "font-monospace fs-8 text-muted text-nowrap");
      stamp.dateTime = log.time;
      if (!options.formatTime) stamp.title = t("timestamp_utc");
      line.append(stamp);
    }
    const [color, iconName] = colors[log.level] || colors.log;
    const badge = element("span", "", "badge badge-light-" + color + " d-inline-flex gap-1 align-items-center");
    const icon = element("i", "", "ki-solid ki-" + iconName + " text-" + color + " fs-6");
    icon.setAttribute("aria-hidden", "true");
    badge.append(icon, element("span", "[" + log.level + "]"));
    line.append(badge, element("span", translate(log, t), "fw-semibold fs-7 text-break"));
    const details = summary(log);
    if (details) line.append(element("span", "(" + details + ")", "text-muted fs-7 text-break"));
    return line;
  }
  window.QuangLogFormatter = Object.freeze({ parse, time, translate, incidentTitle, auditAction, summary, row });
})();
