const test = require("node:test");
const assert = require("node:assert/strict");
const createApp = require("../../app");

test("HTTP health, auth page, admin guard and CSRF flows", async t => {
  const previous = globalThis.configs;
  globalThis.configs = Object.freeze({ setup_completed: true });
  t.after(() => {
    globalThis.configs = previous;
  });

  const server = createApp().listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => server.close(error => (error ? reject(error) : resolve()))));
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  const live = await fetch(base + "/api/system/health");
  assert.equal(live.status, 200);
  assert.equal((await live.json()).status, "ok");

  const forgot = await fetch(base + "/auth/forgot-password");
  assert.equal(forgot.status, 200);
  const forgotHtml = await forgot.text();
  assert.match(forgotHtml, /name="username"/);
  assert.doesNotMatch(forgotHtml, /name="password"/);

  const reset = await fetch(base + "/auth/reset-password?token=test");
  assert.equal(reset.status, 200);
  assert.match(await reset.text(), /name="confirmPassword"/);

  const admin = await fetch(base + "/admin", { redirect: "manual" });
  assert.equal(admin.status, 302);
  assert.match(admin.headers.get("location"), /^\/auth\/login\?redirect=/);

  const rejected = await fetch(base + "/api/auth/password/forgot", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: "someone" })
  });
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, 403);
});
