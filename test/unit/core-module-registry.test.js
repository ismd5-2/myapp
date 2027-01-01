const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));
const registry = require("../../services/moduleRegistry");

test("module registry declares unique core modules with valid dependency references", () => {
  const ids = registry.CORE.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  const known = new Set(ids);
  for (const item of registry.CORE) {
    assert.ok(item.name);
    assert.ok(Array.isArray(item.dependencies));
    for (const dependency of item.dependencies) assert.ok(known.has(dependency), item.id + " -> " + dependency);
  }
  for (const id of ["database", "permissions", "events", "jobs", "migrations", "storage", "retention", "addons"])
    assert.ok(known.has(id), id);
});

test("dependency health propagation degrades dependents but preserves explicitly disabled modules", () => {
  const byId = new Map([
    ["database", { id: "database", status: "degraded" }],
    ["config", { id: "config", status: "healthy" }]
  ]);
  const degraded = registry.dependencyState(
    { id: "permissions", status: "healthy", reason: "", dependencies: ["database", "config"] },
    byId
  );
  assert.equal(degraded.status, "degraded");
  assert.equal(degraded.reason, "dependency:database:degraded");

  const disabled = registry.dependencyState(
    { id: "analytics", status: "disabled", reason: "disabled_by_config", dependencies: ["database"] },
    byId
  );
  assert.equal(disabled.status, "disabled");
  assert.equal(disabled.reason, "disabled_by_config");
});

test("dependents graph and module summary remain deterministic", () => {
  const items = registry.withDependents([
    { id: "database", dependencies: [], type: "core", status: "healthy", critical: true },
    { id: "config", dependencies: ["database"], type: "core", status: "healthy", critical: true },
    { id: "addon:demo", dependencies: ["config"], type: "addon", status: "disabled", critical: false }
  ]);
  assert.deepEqual(items.find(item => item.id === "database").dependents, ["config"]);
  assert.deepEqual(items.find(item => item.id === "config").dependents, ["addon:demo"]);

  assert.deepEqual(registry.summarize(items), {
    total: 3,
    core: 2,
    addons: 1,
    healthy: 2,
    degraded: 0,
    disabled: 1,
    criticalDegraded: 0
  });
});

test("addon registry health checks core compatibility and addon-local errors", () => {
  const source = read("services/moduleRegistry.js");
  assert.match(source, /Addon\.find\(\{\}\)/);
  assert.match(source, /semver\.satisfies\(app\.version, coreRange\)/);
  assert.match(source, /core_incompatible/);
  assert.match(source, /addon_last_error/);
  assert.match(source, /addon_disabled/);
  assert.match(source, /dependencies: \["addons"\]/);
});

test("module registry is available through centralized services, permission and core admin API", () => {
  const services = read("services/index.js");
  const permissions = require("../../services/permissionEngine");
  const router = read("routers/coreAdmin.js");
  assert.match(services, /const moduleRegistry = require\("\.\/moduleRegistry"\)/);
  assert.match(services, /moduleRegistry,/);
  assert.ok(permissions.grants().includes("modules.read"));
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/modules", method: "GET" }), "modules.read");
  assert.match(router, /router\.get\("\/modules"/);
  assert.match(router, /services\.moduleRegistry\.snapshot/);
  assert.match(router, /force: req\.query\.force === "1"/);
});

test("Metronic Core Platform exposes module health tab and force recheck", () => {
  const ui = read("admin-assets/js/core-platform.js") + read("admin-assets/js/core-platform-modules.js");
  assert.match(ui, /\["modules", App\.t\("frontend.core_platform.modules"\), "modules\.read"\]/);
  assert.match(ui, /window\.renderCoreModules = async/);
  assert.match(ui, /\/api\/admin\/core\/modules/);
  assert.match(ui, /\?force=1/);
  assert.match(ui, /Critical/);
  assert.match(ui, /Dependencies/);
  assert.match(ui, /Dependents/);
});
