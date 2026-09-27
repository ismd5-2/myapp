const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");

const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

test("Mongo-backed admin login, CSRF, config CRUD and logout", { skip: !isolated && "requires the disposable app_ci MongoDB" }, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const server = createApp().listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({ setup_completed: true });
    const admin = await User.create({
      name: "CI Admin", username: "ci_admin", email: "ci-admin@example.invalid",
      passwordHash: await bcrypt.hash("test-admin-password", 8), role: "admin"
    });

    const csrfResult = await fetch(base + "/api/system/csrf-token");
    assert.equal(csrfResult.status, 200);
    const csrf = (await csrfResult.json()).data.csrfToken;
    const csrfCookie = "csrf_token=" + encodeURIComponent(csrf);
    const headers = { "content-type": "application/json", "x-csrf-token": csrf, cookie: csrfCookie };
    const login = await fetch(base + "/api/auth/login", {
      method: "POST", headers,
      body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password" })
    });
    assert.equal(login.status, 200);
    const authCookie = login.headers.get("set-cookie")?.match(/auth_token=[^;]+/)?.[0];
    assert.ok(authCookie, "login must issue an auth cookie");
    const authorized = { ...headers, cookie: csrfCookie + "; " + authCookie };

    const overview = await fetch(base + "/api/admin", { headers: authorized });
    assert.equal(overview.status, 200);
    assert.equal((await overview.json()).data.admins, 1);
    const users = await fetch(base + "/api/admin/users", { headers: authorized });
    assert.equal(users.status, 200);
    assert.equal((await users.json()).data.items[0]._id, String(admin._id));

    const profilePage = await fetch(base + "/profile?tab=security", { headers: authorized });
    assert.equal(profilePage.status, 200);
    const profileHtml = await profilePage.text();
    assert.match(profileHtml, /data-account-tab="security"/);
    assert.match(profileHtml, /\/api\/fragments\/section\/settings\//);
    const security = await fetch(base + "/api/fragments/section/settings/security", { headers: authorized });
    assert.equal(security.status, 200);
    assert.match((await security.json()).data.html, /id="two-factor-card"/);
    const profileSection = await fetch(base + "/api/fragments/section/settings/profile", { headers: authorized });
    assert.equal(profileSection.status, 200);
    assert.match((await profileSection.json()).data.html, /pages\.profile|Hồ sơ|Profile/);

    const rejected = await fetch(base + "/api/admin/configs", {
      method: "POST", headers: { cookie: authorized.cookie, "content-type": "application/json" },
      body: JSON.stringify({ key: "ci_flag", value: "enabled" })
    });
    assert.equal(rejected.status, 403);

    const created = await fetch(base + "/api/admin/configs", {
      method: "POST", headers: authorized,
      body: JSON.stringify({ key: "ci_flag", value: "enabled", type: "string" })
    });
    assert.equal(created.status, 201);
    const updated = await fetch(base + "/api/admin/configs/ci_flag", {
      method: "PUT", headers: authorized,
      body: JSON.stringify({ value: true, type: "boolean" })
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.value, true);
    const removed = await fetch(base + "/api/admin/configs/ci_flag", { method: "DELETE", headers: authorized });
    assert.equal(removed.status, 200);

    const preview = await fetch(base + "/api/admin/cron/preview", {
      method: "POST", headers: authorized,
      body: JSON.stringify({ schedule: { type: "weekly", weekdays: [1, 5], time: "08:30", timezone: "Asia/Ho_Chi_Minh" } })
    });
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).data.times.length, 5);
    const cronCreated = await fetch(base + "/api/admin/cron", {
      method: "POST", headers: authorized,
      body: JSON.stringify({ name: "CI webhook", task: "http", enabled: false,
        schedule: { type: "weekly", weekdays: [1], time: "08:30", timezone: "Asia/Ho_Chi_Minh" },
        request: { url: "https://example.com/health", method: "POST", body: "{}", headers: { "Content-Type": "application/json" } } })
    });
    assert.equal(cronCreated.status, 201);
    const cronId = (await cronCreated.json()).data._id;
    const cronEdited = await fetch(base + "/api/admin/cron/" + cronId, {
      method: "PATCH", headers: authorized,
      body: JSON.stringify({ schedule: { type: "monthly", monthDays: [1, 15], time: "09:00" },
        request: { url: "https://example.com/new", method: "GET", headers: {} } })
    });
    assert.equal(cronEdited.status, 200);
    const editedJob = (await cronEdited.json()).data;
    assert.deepEqual(editedJob.schedule.monthDays, [1, 15]);
    assert.equal(editedJob.schedule.timezone, "Asia/Ho_Chi_Minh");
    assert.equal(editedJob.request.url, "https://example.com/new");
    const unsafeCron = await fetch(base + "/api/admin/cron", {
      method: "POST", headers: authorized,
      body: JSON.stringify({ name: "Unsafe", task: "http", request: { url: "https://127.0.0.1/" } })
    });
    assert.equal(unsafeCron.status, 400);
    const cronRemoved = await fetch(base + "/api/admin/cron/" + cronId, { method: "DELETE", headers: authorized });
    assert.equal(cronRemoved.status, 200);

    const logout = await fetch(base + "/api/auth/logout", { method: "POST", headers: authorized });
    assert.equal(logout.status, 200);
    const denied = await fetch(base + "/api/admin", { headers: authorized });
    assert.equal(denied.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    delete globalThis.configs;
  }
});
