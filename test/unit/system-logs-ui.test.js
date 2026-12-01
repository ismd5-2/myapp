const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("system log history pages coexist with the legacy reconnect cursor", () => {
  const router = read("routers/admin.js");
  const system = read("admin-assets/js/admin/system.js");

  assert.match(router, /req\.query\.after/);
  assert.match(router, /filter\._id = \{ \$gt: after \}/);
  assert.match(router, /sort\(after \? \{ _id: 1 \} : \{ _id: -1 \}\)/);
  assert.match(system, /tableId: "admin.system-logs"/);
  assert.match(system, /watchJournal\("system:log"/);
  assert.match(system, /row\.dataset\.logKey = entry\._id/);
  assert.match(system, /encodeURIComponent\(entry\._id\)/);
});

test("system log socket handlers are singleton across tab and AJAX reloads", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(admin, /function stopSystemLogsLive\(\)/);
  assert.match(admin, /socket\?\.off\("connect", connect\)/);
  assert.match(admin, /socket\?\.off\(eventName, receive\)/);
  assert.match(admin, /async function renderShow\(next, generation, syncUrl\)/);
  assert.match(admin, /cleanupActiveView\(\)/);
  assert.match(admin, /cleanup\(\) \{[\s\S]*stopSystemLogsLive\(\)/);
  assert.match(admin, /window\.__adminPageCleanup\?\.\(\)/);
  assert.match(admin, /window\.__adminPageCleanup = cleanupAdminPage/);
  assert.match(admin, /if \(!root\.isConnected\) cleanupAdminPage\(\)/);
  assert.match(admin, /logSession/);
  assert.doesNotMatch(admin, /setInterval\(refreshLogs/);
  assert.match(admin, /socket\?\.on\("connect", connect\)/);
});
