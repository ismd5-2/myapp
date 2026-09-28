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
  const admin = read("routers/admin.js");
  for (const fragment of ["/users", "/backups", "/restore", "/cron", "/audit"])
    assert.ok(admin.includes(fragment), `missing admin flow ${fragment}`);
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
