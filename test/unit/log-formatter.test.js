"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.join(__dirname, "../..");
function formatter() {
  const document = {
    createElement(tag) {
      return {
        tag,
        className: "",
        children: [],
        dataset: {},
        style: {},
        textContent: "",
        append(...children) {
          this.children.push(...children);
        },
        setAttribute(name, value) {
          this[name] = value;
        }
      };
    }
  };
  const siteTime = require("../../services/siteTime");
  const window = { App: { siteTime, formatDateTime: siteTime.formatDateTime } };
  vm.runInNewContext(fs.readFileSync(path.join(root, "admin-assets/js/log-formatter.js"), "utf8"), {
    document,
    window
  });
  return window.QuangLogFormatter;
}
const log = formatter();

test("structured cache log becomes human-readable Vietnamese with time, blue info icon and redis state", () => {
  const vi = require("../../locales/vi.json").log_format;
  const t = key => vi[key];
  const item = log.parse(
    '{"time":"2026-10-15T04:29:37.167Z","level":"info","message":"cache.initialized","driver":"redis","redis":"up","fallback":false}',
    "2026-10-15T04:29:38Z"
  );
  assert.equal(log.time(item.time), "15/10/2026 11:29:37");
  assert.equal(log.translate(item, t), "Hệ thống Cache đã khởi tạo");
  assert.equal(log.summary(item), "redis: up");
  const row = log.row(item, t);
  assert.equal(row.dataset.logLevel, "info");
  assert.equal(row.children[0].title, "Asia/Ho_Chi_Minh");
  assert.equal(row.children[0].textContent, "15/10/2026 11:29:37");
  assert.match(row.children[1].className, /badge-light-info/);
  assert.match(row.children[1].children[0].className, /ki-information-5.*text-info/);
  assert.equal(row.children[2].textContent, "Hệ thống Cache đã khởi tạo");
  assert.equal(row.children[3].textContent, "(redis: up)");
});
test("red error icon and fail translation for cache, with missing redis exposed as unknown", () => {
  const t = key => require("../../locales/vi.json").log_format[key];
  const item = log.parse({ time: "2026-10-15T04:29:37Z", level: "error", message: "cache.failed", redis: "unknown" });
  const row = log.row(item, t);
  assert.match(row.children[1].className, /badge-light-danger/);
  assert.match(row.children[1].children[0].className, /ki-cross-circle.*text-danger/);
  assert.equal(row.children[2].textContent, "Hệ thống Cache khởi tạo thất bại");
  assert.equal(row.children[3].textContent, "(redis: unknown)");
});
test("system log object, malformed JSON and plain text safely preserve original content", () => {
  const item = log.parse({
    time: "2026-10-15T04:29:37Z",
    level: "warn",
    message: "request.rejected",
    method: "POST",
    statusCode: 403,
    token: "redacted"
  });
  const t = key => require("../../locales/en.json").log_format[key];
  assert.equal(log.translate(item, t), "Request rejected");
  assert.match(log.summary(item), /method: POST/);
  assert.doesNotMatch(log.summary(item), /token/);
  const raw = log.row(item, t, { raw: true });
  assert.match(raw.children[0].textContent, /request.rejected/);
  const malicious = "<img src=x onerror=alert(1)>";
  const unstructured = log.parse(malicious, "2026-10-15T04:29:37Z");
  assert.equal(unstructured.message, malicious);
  assert.equal(log.row(unstructured, t).children[2].textContent, malicious);
  assert.equal(log.parse("{invalid-json", "2026-10-15T04:29:37Z").message, "{invalid-json");
});
test("single formatter is loaded for both Docker and system logs; raw download and filtering retained", () => {
  const system = fs.readFileSync(path.join(root, "admin-assets/js/admin/system-journals.js"), "utf8");
  const docker = fs.readFileSync(path.join(root, "admin-assets/js/admin-docker-detail.js"), "utf8");
  assert.match(system, /loadScript\("\/api\/admin\/assets\/js\/log-formatter\.js"\)/);
  assert.match(system, /QuangLogFormatter\.row/);
  assert.match(docker, /QuangLogFormatter\.parse/);
  assert.match(docker, /QuangLogFormatter\.row/);
  assert.match(docker, /mode\.addEventListener\("click", changeMode\)/);
  assert.match(docker, /\/download\?tail=/);
  assert.match(docker, /lines\.slice\(-500\)/);
  assert.doesNotMatch(docker, /innerHTML\s*=/);
  for (const lang of ["vi", "en"]) {
    const keys = require("../../locales/" + lang + ".json").log_format;
    for (const name of ["cache_initialized", "cache_failed", "view_raw", "view_formatted"])
      assert.equal(typeof keys[name], "string");
  }
});

test("startup and realtime events are readable in vi/en, and original event remains traceable", () => {
  for (const lang of ["vi", "en"]) {
    const dictionary = require("../../locales/" + lang + ".json").log_format;
    const t = key => dictionary[key];
    for (const [event, label] of [
      [
        "realtime.socket_enabled",
        lang === "vi" ? "Kết nối thời gian thực đã được kích hoạt" : "Realtime connections enabled"
      ],
      ["server.started", lang === "vi" ? "Máy chủ ứng dụng đã khởi động" : "Application server started"],
      ["database.connected", lang === "vi" ? "Đã kết nối cơ sở dữ liệu" : "Database connected"],
      [
        "realtime.cluster_initialized",
        lang === "vi" ? "Hệ thống đồng bộ thời gian thực đã khởi tạo" : "Realtime cluster initialized"
      ]
    ]) {
      const item = log.parse({ time: "2026-10-15T04:59:07Z", level: "info", message: event });
      assert.equal(log.translate(item, t), label);
      assert.equal(log.row(item, t).children[2].textContent, label);
      assert.match(log.row(item, t, { raw: true }).children[0].textContent, new RegExp(event.replace(".", "\\.")));
    }
    assert.equal(log.translate(log.parse({ message: "unknown.plugin_state" }), t), "unknown.plugin_state");
    for (const [event, key] of [
      ["docker.operation_approval_approved", "audit_docker_approval_approved"],
      ["docker.operation_approval_requested", "audit_docker_approval_requested"],
      ["system.full_ci_requested", "audit_full_ci_requested"],
      ["system.full_ci_request_confirmed", "audit_full_ci_confirmed"]
    ])
      assert.equal(log.auditAction(event, t), dictionary[key], event);
    assert.equal(log.auditAction("some.unregistered_action", t), "some.unregistered_action");
  }
});

test("mobile Audit UI uses compact single-column table and localized actions, preserves filters and details", () => {
  const audit = fs.readFileSync(path.join(root, "admin-assets/js/audit-log.js"), "utf8");
  const system = fs.readFileSync(path.join(root, "admin-assets/js/admin/system-journals.js"), "utf8");
  assert.doesNotMatch(audit, /minWidth\s*=\s*"860px"/);
  assert.match(audit, /d-none", "d-md-table-cell"/);
  assert.match(audit, /d-md-none/);
  assert.match(audit, /overflowWrap\s*=\s*"anywhere"/);
  assert.match(audit, /QuangLogFormatter\?\.auditAction/);
  assert.match(audit, /mobileDetails = detailDisclosure\(item\._id\)/);
  assert.match(audit, /window\.App\.ui\.dataTable/);
  assert.match(audit, /tableId: "admin.audit"/);
  assert.match(
    system,
    /loadScripts\(\["\/api\/admin\/assets\/js\/log-formatter\.js", "\/api\/admin\/assets\/js\/audit-log\.js"\]\)/
  );
});

test("incident titles and recorded causes are readable in both admin languages", () => {
  const { incidentSummary } = require("../../services/incidentSummary");
  for (const lang of ["vi", "en"]) {
    const dictionary = require("../../locales/" + lang + ".json");
    const t = (key, vars = {}) => {
      const value = key.split(".").reduce((row, part) => row?.[part], dictionary);
      return typeof value === "string" ? value.replace(/{{(\w+)}}/g, (match, name) => vars[name] ?? match) : key;
    };
    const window = { QuangLogFormatter: log };
    vm.runInNewContext(fs.readFileSync(path.join(root, "admin-assets/js/incident-center.js"), "utf8"), {
      window,
      App: { t }
    });
    const center = window.incidentCenterUI({});
    for (const [title, key] of [
      ["request.rejected", "request_rejected"],
      ["security.sensitive_path_probe", "sensitive_path_probe"],
      ["task_center.reconcile_failed", "task_reconcile_failed"],
      ["processCpuPct.breach", "process_cpu_breach"],
      ["capacity.processCpuPct.breach", "process_cpu_breach"],
      ["system_updates.status_failed", "update_status_failed"],
      ["security.url_blocklist_sync_failed", "url_blocklist_sync_failed"],
      ["tracing.slow_api", "slow_api"]
    ])
      assert.equal(center.displayTitle({ title }), dictionary.log_format[key]);
    assert.equal(center.displayTitle({ title: "new.event" }), dictionary.incidents_v2.system_incident);
    assert.equal(center.displayTitle({ title: "Legacy plain title" }), "Legacy plain title");
    const sample = { method: "GET", path: "/api/test?token=private", statusCode: 403, key: "errors.forbidden" };
    assert.equal(
      incidentSummary("request.rejected", sample, t),
      [t(sample.key), "GET /api/test", "HTTP 403"].join(" · ")
    );
    for (const key of ["unknown.reason", "errors.duplicate_data", "errors.constructor"]) {
      assert.equal(
        incidentSummary("request.rejected", { ...sample, key }, t),
        [t("http_error.403.title"), "GET /api/test", "HTTP 403"].join(" · ")
      );
    }
    assert.equal(
      incidentSummary("security.sensitive_path_probe", { method: "GET", path: "/private#fragment" }, t),
      "GET /private"
    );
    assert.equal(
      incidentSummary("tracing.slow_api", { durationMs: 1800, thresholdMs: 1500 }, t),
      [t("incidents_v2.response_time", { ms: 1800 }), t("incidents_v2.alert_threshold", { ms: 1500 })].join(" · ")
    );
    assert.equal(
      incidentSummary(
        "task_center.reconcile_failed",
        { adapter: "cron-run", code: "task_observation_host_invalid", records: 3 },
        t
      ),
      [
        t("incidents_v2.task_reason.task_observation_host_invalid"),
        t("incidents_v2.adapter_detail", { adapter: "cron-run" }),
        t("incidents_v2.failed_records", { count: 3 })
      ].join(" · ")
    );
    assert.equal(incidentSummary("request.rejected", null, t), "");
  }
});
