"use strict";

// Keep the grouped list's representative sample small. Never return the sample in list responses.
const fields = ["method", "path", "statusCode", "key", "adapter", "code", "records", "durationMs", "thresholdMs"];
const sampleProjection = Object.fromEntries(fields.map(key => [key, "$sample." + key]));

function translated(t, key) {
  const text = t(key);
  return typeof text === "string" && text !== key && !text.includes("{{") && text !== "[object Object]" ? text : "";
}

function incidentSummary(title, sample, t) {
  if (!sample || !t) return "";
  const parts = [];
  const status = sample.statusCode;
  const httpStatus = Number.isInteger(status) && status >= 100 && status <= 599;
  if (typeof title === "string" && /^docker_watch\.(agent|oom|unhealthy|exit|restarts)$/.test(title)) {
    const reason = translated(t, title);
    if (reason) parts.push(reason);
    if (
      typeof sample.path === "string" &&
      /^docker\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(sample.path)
    )
      parts.push(sample.path.slice(7));
  }
  if (title === "request.rejected" || title === "request.failed") {
    const reasonKey = sample.key;
    let reason = "";
    if (
      typeof reasonKey === "string" &&
      reasonKey.length <= 120 &&
      !reasonKey.split(".").some(part => Object.hasOwn(Object.prototype, part)) &&
      /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(reasonKey)
    ) {
      reason = translated(t, reasonKey);
    }
    if (!reason && httpStatus) reason = translated(t, `http_error.${status}.title`);
    if (reason) parts.push(reason);
  }

  if (title === "task_center.reconcile_failed") {
    if (typeof sample.code === "string" && /^[a-z][a-z0-9_]{1,119}$/.test(sample.code)) {
      const reason = translated(t, "incidents_v2.task_reason." + sample.code);
      if (reason) parts.push(reason);
      else if (sample.code !== "reconcile_failed")
        parts.push(t("incidents_v2.error_code_detail", { code: sample.code }));
    }
    if (typeof sample.adapter === "string" && /^[a-z][a-z0-9-]{1,60}$/.test(sample.adapter)) {
      parts.push(t("incidents_v2.adapter_detail", { adapter: sample.adapter }));
    }
    if (Number.isSafeInteger(sample.records) && sample.records > 0) {
      parts.push(t("incidents_v2.failed_records", { count: sample.records }));
    }
  }

  if (title === "tracing.slow_api") {
    if (Number.isFinite(sample.durationMs) && sample.durationMs >= 0)
      parts.push(t("incidents_v2.response_time", { ms: sample.durationMs }));
    if (Number.isFinite(sample.thresholdMs) && sample.thresholdMs > 0)
      parts.push(t("incidents_v2.alert_threshold", { ms: sample.thresholdMs }));
  }

  if (typeof sample.path === "string" && sample.path.startsWith("/")) {
    const path = sample.path
      .split(/[?#]/, 1)[0]
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .slice(0, 180);
    const method = typeof sample.method === "string" && /^[A-Z]{1,12}$/.test(sample.method) ? sample.method : "";
    parts.push([method, path].filter(Boolean).join(" "));
  }
  if (httpStatus) parts.push("HTTP " + status);
  return parts.join(" · ");
}

module.exports = { incidentSummary, sampleProjection };
