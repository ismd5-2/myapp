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
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/js/log-formatter.js"), "utf8"), {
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
  assert.equal(log.time(item.time), "04:29:37 15/10/2026");
  assert.equal(log.translate(item, t), "Hệ thống Cache đã khởi tạo");
  assert.equal(log.summary(item), "redis: up");
  const row = log.row(item, t);
  assert.equal(row.dataset.logLevel, "info");
  assert.equal(row.children[0].textContent, "04:29:37 15/10/2026");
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
  const system = fs.readFileSync(path.join(root, "public/js/admin/system.js"), "utf8");
  const docker = fs.readFileSync(path.join(root, "public/js/admin-docker-detail.js"), "utf8");
  assert.match(system, /loadScript\("\/js\/log-formatter\.js"\)/);
  assert.match(system, /QuangLogFormatter\.row/);
  assert.match(docker, /QuangLogFormatter\.parse/);
  assert.match(docker, /QuangLogFormatter\.row/);
  assert.match(docker, /mode\.addEventListener\("click", changeMode\)/);
  assert.match(docker, /\/download\?tail=/);
  assert.match(docker, /lines\.slice\(-500\)/);
  assert.doesNotMatch(docker, /innerHTML\s*=/);
  for (const lang of ["vi", "en"]) {
    const keys = require("../../locales/" + lang + ".json").log_format;
    for (const name of ["cache_initialized", "cache_failed", "view_raw", "view_formatted", "timestamp_utc"])
      assert.equal(typeof keys[name], "string");
  }
});
