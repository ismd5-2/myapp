const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("sensitive source probes are rejected before application routing", async () => {
  const middleware = require("../../middleware/sensitivePaths");
  for (const target of ["/.env", "/.env.local", "/@fs/.env", "/.git/config"]) {
    let nextCalled = false;
    const result = {};
    const req = {
      path: target,
      url: target,
      headers: { host: "fixture.example.test" },
      ip: "127.0.0.1",
      log: { warn() {} }
    };
    const res = {
      set(name, value) {
        result[name] = value;
        return this;
      },
      status(value) {
        result.status = value;
        return this;
      },
      type(value) {
        result.type = value;
        return this;
      },
      send(value) {
        result.body = value;
        return this;
      }
    };
    await middleware(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false, target);
    assert.equal(result.status, 404, target);
    assert.equal(result["Cache-Control"], "no-store", target);
  }

  let normalNext = false;
  await middleware({ path: "/profile", ip: "127.0.0.1", log: { warn() {} } }, {}, () => {
    normalNext = true;
  });
  assert.equal(normalNext, true);
});

test("admin bugfix UI includes stale-render guard, loader retry, hidden secrets and stable sidebar icon", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const scripts = read("public/js/scripts.js");
  const loginSettings = read("admin-assets/js/login-methods-admin.js");
  const login = read("views/themes/default/auth/login.ejs");
  const container = read("views/themes/default/container.ejs");
  const sidebar = read("views/themes/default/header/sidebar.ejs");

  assert.match(admin, /viewGeneration/);
  assert.match(admin, /!ctx\.isActive\("analytics"\)/);
  assert.match(admin, /!ctx\.isActive\("users"\)/);
  assert.doesNotMatch(admin, /showBusy|pendingShow/);

  assert.match(scripts, /AppPageLoader\?\.start\(\)/);
  assert.match(scripts, /Thử lại/);
  assert.match(container, /shared\/page-loader/);
  assert.match(read("views/themes/default/shared/page-loader.ejs"), /data-page-loader-error/);
  assert.match(read("public/js/page-loader.js"), /12_000/);

  assert.match(loginSettings, /type === "password"/);
  assert.match(loginSettings, /input\.type = visible \? "password" : "text"/);
  assert.match(login, /name="remember"/);
  assert.ok(login.includes('i18n.t("auth.remember_me")'));
  const i18n = require("../../services/i18n");
  assert.equal(i18n.translate("vi", "auth.remember_me"), "Ghi nhớ tôi");
  assert.equal(i18n.translate("en", "auth.remember_me"), "Remember me");

  assert.match(sidebar, /<svg/);
  assert.doesNotMatch(sidebar, /ki-black-left-line/);
});

test("admin human traffic excludes probes/bots and backup/error UI exposes useful details", () => {
  const analytics = read("services/analytics.js");
  const backups = read("services/backup.js");
  const health = read("services/systemHealth.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(analytics, /isBot: \{ \$ne: true \}/);
  assert.match(analytics, /path: \{ \$not: traffic\.PROBE_PATH \}/);
  assert.match(backups, /sizeBytes/);
  assert.match(admin, /Tải xuống/);
  assert.match(health, /requestId method path statusCode details/);
  assert.match(health, /count: 1/);
});
