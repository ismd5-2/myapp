const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("system logs reconnect catch-up requests only records newer than the current cursor", () => {
  const router = read("routers/admin.js");
  const system = read("admin-assets/js/admin/system.js");
  const refresh = system.slice(
    system.indexOf("async function refreshLogs()"),
    system.indexOf('logToolbar.addEventListener("submit"')
  );

  assert.match(router, /req\.query\.after/);
  assert.match(router, /_id:\s*\{ \$gt: after \}/);
  assert.match(router, /sort\(after \? \{ _id: 1 \} : \{ _id: -1 \}\)/);
  assert.match(refresh, /const query = filterQuery\(\)/);
  assert.match(refresh, /query\.set\("limit", cursor \? "100" : "50"\)/);
  assert.match(refresh, /if \(cursor\) query\.set\("after", cursor\)/);
  assert.match(refresh, /request\("\/api\/admin\/system\/logs\?" \+ query\)/);
  assert.match(refresh, /cursor = entries\[entries\.length - 1\]\._id \|\| cursor/);
  assert.doesNotMatch(refresh, /list\.replaceChildren\(\)/);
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
  assert.match(admin, /socket\?\.off\("connect", logConnectHandler\)/);
  assert.match(admin, /socket\?\.off\("system:log", logSocketHandler\)/);
  assert.match(admin, /async function renderShow\(next, generation, syncUrl\)/);
  assert.match(admin, /cleanupActiveView\(\)/);
  assert.match(admin, /cleanup\(\) \{[\s\S]*stopSystemLogsLive\(\)/);
  assert.match(admin, /window\.__adminPageCleanup\?\.\(\)/);
  assert.match(admin, /window\.__adminPageCleanup = cleanupAdminPage/);
  assert.match(admin, /if \(!root\.isConnected\) cleanupAdminPage\(\)/);
  assert.match(admin, /logSession/);
  assert.doesNotMatch(admin, /setInterval\(refreshLogs/);
  assert.match(admin, /socket\.on\("connect", logConnectHandler\)/);
});
