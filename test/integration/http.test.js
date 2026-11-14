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

  const language = await fetch(
    base + "/change-language?lang=en&redirect=" + encodeURIComponent("/auth/login?redirect=%2Fprofile#signin"),
    { redirect: "manual" }
  );
  assert.equal(language.status, 302);
  assert.equal(language.headers.get("location"), "/auth/login?redirect=%2Fprofile#signin");
  assert.match(language.headers.get("set-cookie"), /lang=en/);

  for (const unsafe of ["//evil.invalid", "/\\evil.invalid", "https://evil.invalid"]) {
    const response = await fetch(base + "/change-language?lang=en&redirect=" + encodeURIComponent(unsafe), {
      redirect: "manual"
    });
    assert.equal(response.headers.get("location"), "/");
  }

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

  // Core parser errors use localized API JSON; addon admission authenticates before reading bodies.
  const oversized = JSON.stringify({ padding: "x".repeat(4 * 1024 * 1024) });
  for (const [path, method] of [["/api/auth/password/forgot", "POST"]]) {
    const response = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", cookie: "lang=en", "accept-language": "vi" },
      body: oversized
    });
    assert.equal(response.status, 413);
    const json = await response.json();
    assert.equal(json.status, false);
    assert.equal(json.code, 413);
    assert.equal(json.data, null);
    assert.equal(json.message, require("../../services/i18n").translate("en", "errors.payload_too_large"));
  }
  for (const method of ["POST", "PUT"]) {
    const menuTooLarge = await fetch(base + "/api/addons/food-order/menu", {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(16 * 1024 * 1024) })
    });
    assert.equal(menuTooLarge.status, 401);
    assert.equal((await menuTooLarge.json()).code, 401);
  }
  const badJson = await fetch(base + "/api/auth/password/forgot", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"identifier":'
  });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).code, 400);
  const bigForm = await fetch(base + "/api/auth/password/forgot", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "identifier=" + "x".repeat(256 * 1024)
  });
  assert.equal(bigForm.status, 413);
  assert.equal((await bigForm.json()).code, 413);
});
