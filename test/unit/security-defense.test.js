const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("security defense scores abusive IP behavior without payload signatures", () => {
  const defense = require("../../services/securityDefense");
  const policy = {
    perIpRps: 12,
    suspiciousScore: 30,
    throttleScore: 50,
    quarantineScore: 70,
    criticalScore: 90
  };
  const normal = {
    startedAt: Date.now() - 5000,
    count: 10,
    paths: new Set(["/"]),
    authFails: 0,
    rateLimited: 0,
    notFound: 0,
    forbidden: 0,
    serverErrors: 0
  };
  assert.equal(defense.requestScore(normal, policy), 0);

  const abusive = {
    startedAt: Date.now() - 5000,
    count: 160,
    paths: new Set(Array.from({ length: 40 }, (_, index) => "/route-" + index)),
    authFails: 3,
    rateLimited: 2,
    notFound: 120,
    forbidden: 5,
    serverErrors: 6
  };
  const score = defense.requestScore(abusive, policy);
  assert.ok(score >= policy.quarantineScore);
  assert.equal(defense.scoreLevel(score, policy), score >= 90 ? "critical" : "attack");
});

test("defense middleware and lifecycle are wired before application routes", () => {
  const app = read("app.js");
  const server = read("server.js");
  const services = read("services/index.js");
  assert.match(app, /services\/securityDefense/);
  assert.match(app, /app\.use\(securityDefense\.middleware\)/);
  assert.match(server, /await services\.securityDefense\.init\(\)/);
  assert.match(server, /services\.securityDefense\.stop\(\)/);
  assert.match(services, /const securityDefense = require\("\.\/securityDefense"\)/);
  assert.match(services, /const cloudflareDefense = require\("\.\/cloudflareDefense"\)/);
});

test("quarantine storage keeps expiry under service control so edge rules can be removed", () => {
  const model = read("models/SecurityQuarantine.js");
  const service = read("services/securityDefense.js");
  assert.match(model, /expiresAt: \{ type: Date, required: true, index: true \}/);
  assert.doesNotMatch(model, /expireAfterSeconds/);
  assert.match(service, /deleteIpRule/);
  assert.match(service, /cleanupExpired/);
  assert.match(service, /Automatic quarantine expired/);
});

test("Cloudflare integration uses encrypted token, zone security level and IP access rules", () => {
  const source = read("services/cloudflareDefense.js");
  assert.match(source, /secrets\.encrypt/);
  assert.match(source, /secrets\.decrypt/);
  assert.match(source, /\/settings\/security_level/);
  assert.match(source, /under_attack/);
  assert.match(source, /firewall\/access_rules\/rules/);
  assert.match(source, /managed_challenge/);
  assert.match(source, /Authorization: "Bearer " \+ token/);
});

test("security admin API is permission-gated and auditable", () => {
  const router = read("routers/securityDefense.js");
  const routes = read("routers/index.js");
  const permissions = require("../../services/permissionEngine");
  assert.ok(permissions.grants().includes("security.read"));
  assert.ok(permissions.grants().includes("security.write"));
  assert.match(routes, /\/api\/admin\/security-defense/);
  for (const fragment of [
    'router.get("/"',
    'router.put("/settings"',
    'router.put("/cloudflare"',
    'router.post("/cloudflare/test"',
    'router.post("/cloudflare/under-attack"',
    'router.post("/quarantine"',
    'router.post("/quarantine/release"',
    'router.post("/baseline/reset"'
  ])
    assert.ok(router.includes(fragment), fragment);
  assert.match(router, /services\.audit\.transaction/);
  assert.match(router, /services\.audit\.operation/);
  assert.match(router, /requireAction/);
});

test("Metronic admin exposes the defense center and automatic cleanup", () => {
  const ui = read("admin-assets/js/security-defense.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const view = read("views/themes/default/users/content.ejs");
  assert.doesNotThrow(() => new Function(ui));
  assert.match(admin, /\["defense", App\.t\("frontend.admin.security_defense_center"\)\]/);
  assert.match(admin, /defense: "security\.read"/);
  assert.match(ui, /Điểm đe dọa/);
  assert.match(ui, /Cloudflare Edge Defense/);
  assert.match(ui, /Managed Challenge/);
  assert.doesNotMatch(ui, /setInterval/);
  assert.match(ui, /socket\?\.on\("security:defense:metrics"/);
  assert.match(ui, /socket\?\.off\("security:defense:metrics"/);
  assert.match(ui, /readController\.abort\(\)/);
  assert.doesNotMatch(view, /\/js\/security-defense\.js/);
  assert.match(admin, /loadScript\("\/api\/admin\/assets\/js\/security-defense\.js"\)/);
});
