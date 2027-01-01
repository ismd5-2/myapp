const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");

test("release wires the critical user and admin flows", () => {
  const auth = read("routers/auth.js");
  for (const route of [
    "/register",
    "/login",
    "/logout",
    "/me",
    "/login/2fa",
    "/email/verification/send",
    "/email/verification/confirm",
    "/password/forgot",
    "/password/reset",
    "/2fa/setup",
    "/2fa/confirm",
    "/2fa/disable"
  ]) {
    assert.ok(auth.includes(`\"${route}\"`), `missing auth route ${route}`);
  }
  const admin = require("../../routers/admin")
    .stack.map(layer => layer.route?.path)
    .filter(Boolean);
  for (const fragment of ["/users", "/backups", "/restore", "/cron", "/audit"])
    assert.ok(
      admin.some(path => path.includes(fragment)),
      `missing admin flow ${fragment}`
    );
  const config = read("routers/config.js");
  for (const verb of ["router.get(", "router.post(", "router.put(", "router.delete("])
    assert.ok(config.includes(verb), `missing config verb ${verb}`);
});

test("release keeps browser security and realtime fallbacks wired", () => {
  const app = read("app.js");
  assert.match(app, /express\.static/);
  const middleware = read("middleware/index.js");
  assert.match(middleware, /security/);
  assert.match(middleware, /csrf/);
  const notifications = read("public/js/scripts.js");
  assert.match(notifications, /socket/i);
  assert.match(notifications, /setInterval/);
});

test("all Admin route groups follow authentication and preserve route precedence", () => {
  const { stack } = require("../../routers/admin");
  assert.equal(stack[0].handle, require("../../middleware/auth"));
  assert.equal(stack[1].handle, require("../../middleware/admin"));
  const paths = stack.map(layer => layer.route?.path);
  let previous = 1;
  for (const route of [
    "/users",
    "/backups/library",
    "/cron",
    "/system/tasks",
    "/system/updates/github",
    "/outbox",
    "/audit",
    "/audit/overdue",
    "/audit/:id"
  ]) {
    const current = paths.indexOf(route);
    assert.ok(current > previous, route);
    previous = current;
  }
  const archive = stack.find(layer => layer.route?.path === "/users/:id/archive").route;
  assert.ok(archive.methods.post);
  assert.equal(archive.stack[0].handle, require("../../middleware/recentAuth"));
});
