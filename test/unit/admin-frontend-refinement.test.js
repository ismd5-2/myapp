const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);

test("admin analytics and users use compact Metronic dashboard components", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system-journals.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  new vm.Script(admin);

  assert.match(admin, /card card-flush border border-gray-200 shadow-sm/);
  assert.match(admin, /dataUserSummary|dataset\.userSummary = "1"/);
  assert.match(admin, /dataset\.usersOnlineCount = "1"/);
  assert.match(admin, /Admin \/ Moderator/);
  assert.match(admin, /setTimeout\(reload, 300\)/);
  assert.match(admin, /page === 1 && !panel\.querySelector\("\[data-admin-users-body\]"\)/);
  assert.match(admin, /progress-bar bg-primary/);
  assert.match(admin, /badge badge-light-secondary/);
  assert.match(admin, /analyticsConnectHandler/);
  assert.match(admin, /analyticsDisconnectHandler/);
  assert.doesNotMatch(admin, /Browser-provided details|Thông tin trình duyệt cung cấp/);
});

test("admin users API exposes aggregate summary and presence updates carry online count", () => {
  const router = read("routers/adminUsers.js");
  const presence = read("services/userPresence.js");
  const realtime = read("services/realtime.js");

  assert.match(router, /summary:\s*\{/);
  assert.match(router, /total: totalAll/);
  assert.match(router, /online: services\.userPresence\.onlineCount\(\)/);
  assert.match(router, /moderators/);
  assert.match(router, /restricted/);
  assert.match(presence, /function onlineCount\(\)/);
  assert.match(realtime, /onlineCount: userPresence\.onlineCount\(\)/);
});

test("connection state is presented as a small status dot without infrastructure labels", async () => {
  const files = [
    "admin-assets/js/admin.js",
    "admin-assets/js/admin/analytics.js",
    "admin-assets/js/admin/users.js",
    "admin-assets/js/admin/website.js",
    "admin-assets/js/admin/system-journals.js",
    "admin-assets/js/system-health.js",
    "admin-assets/js/system-tasks.js",
    "admin-assets/js/audit-log.js",
    "admin-assets/js/admin-ssh.js",
    "views/themes/default/account/activity.ejs"
  ];
  const source = files.map(read).join("\n");

  for (const phrase of [
    "Realtime qua Socket.IO",
    "Live via Socket.IO",
    "Syncing through Socket.IO",
    "Socket.IO đã ngắt",
    "Socket disconnected",
    "Socket realtime",
    "không dùng polling",
    "without periodic polling"
  ]) {
    assert.equal(source.includes(phrase), false, phrase);
  }

  assert.match(read("admin-assets/js/system-health.js"), /bullet bullet-dot bg-warning h-10px w-10px/);
  assert.match(read("admin-assets/js/system-tasks.js"), /bullet bullet-dot bg-success h-10px w-10px/);
  assert.match(read("admin-assets/js/audit-log.js"), /watchJournal\("admin:audit", statusDot/);
  assert.match(read("admin-assets/js/admin/system-journals.js"), /connected \? "bg-success" : "bg-danger"/);
  assert.match(read("admin-assets/js/admin-ssh.js"), /const transportStatus = node/);
  assert.match(read("admin-assets/js/admin-ssh.js"), /socket\?\.on\("connect", onSocketConnect\)/);

  const html = await ejs.renderFile(path.join(root, "views/themes/default/account/activity.ejs"), {
    t: key => key
  });
  assert.match(html, /data-activity-connection/);
  assert.match(html, /bullet bullet-dot bg-warning/);
});

test("frontend omits non-actionable notification security and push explanations", async () => {
  const view = read("views/themes/default/account/notifications.ejs");
  const vi = JSON.parse(read("locales/vi.json"));
  const en = JSON.parse(read("locales/en.json"));

  assert.equal(vi.activity.retention, "Lịch sử bảo mật được lưu trong 90 ngày.");
  assert.equal(en.activity.retention, "Security history is kept for 90 days.");
  assert.equal("preferences_required_hint" in vi.notifications, false);
  assert.equal("push_permission_hint" in vi.notifications, false);
  assert.equal("email_recipient" in vi.notifications, false);
  assert.equal("push_hint" in vi.notifications, false);
  assert.doesNotMatch(view, /preferences_required_hint|push_permission_hint|email_recipient/);
  assert.doesNotMatch(read("views/themes/default/header/notifications.ejs"), /notifications\.push_hint/);
  assert.doesNotMatch(view, /category === "security"/);

  const html = await ejs.renderFile(path.join(root, "views/themes/default/account/notifications.ejs"), {
    t: key => key
  });
  assert.doesNotMatch(html, /data-preference-category="security"/);
  for (const category of ["account", "system", "messages", "addons"]) {
    assert.match(html, new RegExp('data-preference-category="' + category + '"'));
  }
});

test("public frontend comments do not advertise live transport implementation", () => {
  for (const file of [
    "admin-assets/js/addon-manager.js",
    "public/js/notifications.js",
    "admin-assets/js/admin-updates.js",
    "public/js/scripts.js"
  ]) {
    const source = read(file);
    const comments = [...source.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)].map(match => match[0]).join("\n");
    assert.doesNotMatch(comments, /Socket\.IO|Web Push|realtime|real-time|polling/i, file);
  }
});
