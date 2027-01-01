"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const permissions = require("../../services/permissionEngine");

const router = fs.readFileSync("routers/adminTasks.js", "utf8");

test("diagnostics ZIP route generates per request, audits before response, and disables caching", () => {
  const start = router.indexOf('router.get("/system/tasks/:id/diagnostics.zip"');
  const nextRoute = router.slice(start).search(/\n\s*router\.post\(\s*"\/system\/tasks\/:id\/actions\/:action"/);
  assert.ok(start >= 0 && nextRoute > 0, "ZIP route must be explicit and bounded by its next route");
  const handler = router.slice(start, start + nextRoute);
  assert.match(handler, /readModel\.diagnostics\(\{ user: req\.user, id: req\.params\.id \}\)/);
  assert.match(handler, /diagnosticsArchive\.build\(result\)/);
  assert.match(handler, /services\.audit\.record\(req/);
  assert.match(handler, /if \(!recorded\) throw new AppError\(503/);
  assert.match(handler, /"Content-Type": "application\/zip"/);
  assert.match(handler, /"Content-Disposition": `attachment; filename=/);
  assert.match(handler, /"Cache-Control": "private, no-store/);
  assert.match(handler, /Expires: "0"/);
  assert.match(handler, /serverRetention: "none"/);
  assert.ok(handler.indexOf("services.audit.record") < handler.indexOf("return res.send(archive)"));
  assert.equal(
    permissions.forRequest({
      originalUrl: "/api/admin/system/tasks/0123456789abcdef01234567/diagnostics.zip",
      method: "GET"
    }),
    null
  );
});
