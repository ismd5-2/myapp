const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));
const repair = require("../../services/repairTools");

test("repair registry exposes controlled tools with explicit risk metadata", () => {
  assert.deepEqual(
    repair.TOOLS.map(item => item.id),
    [
      "cache_rebuild",
      "cache_reconnect",
      "expired_auth_cleanup",
      "missing_indexes",
      "config_repair",
      "orphan_media_cleanup"
    ]
  );
  assert.equal(repair.GRACE_MS, 24 * 60 * 60 * 1000);
  for (const item of repair.TOOLS) {
    assert.ok(item.name);
    assert.ok(item.description);
    assert.ok(["low", "medium"].includes(item.risk));
    assert.equal(typeof item.destructive, "boolean");
  }
  assert.equal(repair.tool("expired_auth_cleanup").destructive, true);
  assert.equal(repair.tool("orphan_media_cleanup").destructive, true);
});

test("repair index tool creates missing indexes and repairs TTL drift without dropping indexes", () => {
  const source = read("services/repairTools.js");
  assert.match(source, /Model\.collection\.createIndex/);
  assert.match(source, /collMod/);
  assert.match(source, /expireAfterSeconds/);
  assert.doesNotMatch(source, /syncIndexes\(/);
  assert.doesNotMatch(source, /dropIndex\(/);
  assert.match(source, /skippedExtras/);
  assert.match(source, /skippedConflicts/);
});

test("repair recognizes expanded English collation defaults without hiding changed index options", async () => {
  const keys = { host: 1, createdAt: 1, _id: 1 };
  const desired = { locale: "en", strength: 2 };
  const expanded = {
    strength: 2,
    locale: "en",
    caseFirst: "off",
    caseLevel: false,
    numericOrdering: false,
    alternate: "non-ignorable",
    maxVariable: "punct",
    normalization: false,
    backwards: false,
    version: "57.1"
  };
  const inspect = (actual, expected = desired, effective = expanded) =>
    repair.indexPlan({
      schema: { indexes: () => [[keys, { collation: expected }]] },
      collection: { name: "visits", indexes: async () => [{ name: "byHost", key: keys, collation: actual }] },
      db: { db: { command: async () => ({ queryPlanner: { collation: effective } }) } }
    });
  // ICU versions vary across servers. Only accept the defaults confirmed by the same server.
  for (const version of ["57.1", "74.2"]) {
    const plan = await inspect({ ...expanded, version }, desired, { ...expanded, version });
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(plan.missing, []);
  }
  assert.deepEqual((await inspect({ strength: 2, locale: "en" })).conflicts, []);
  for (const actual of [
    undefined,
    { ...expanded, version: "74.2" },
    { ...expanded, strength: 3 },
    { ...expanded, locale: "fr" },
    { ...expanded, numericOrdering: true },
    { ...expanded, caseFirst: "upper" },
    { ...expanded, extraOption: true }
  ]) {
    assert.deepEqual((await inspect(actual)).conflicts, [{ name: "byHost", keys, option: "collation" }]);
  }
  assert.equal((await inspect(expanded, null)).conflicts[0].option, "collation");
  assert.equal(
    (await inspect({ ...expanded, locale: "fr_CA" }, { locale: "fr_CA", strength: 2 })).conflicts[0].option,
    "collation"
  );
});

test("a database TTL on a non-TTL schema index is a conflict, including expireAfterSeconds zero", async () => {
  const keys = { expiresAt: 1 };
  const plan = await repair.indexPlan({
    schema: { indexes: () => [[keys, {}]] },
    collection: {
      indexes: async () => [{ name: "expiresAt_1", key: keys, expireAfterSeconds: 0 }]
    }
  });
  assert.deepEqual(plan.conflicts, [{ name: "expiresAt_1", keys, option: "expireAfterSeconds" }]);
  assert.deepEqual(plan.ttlDrift, []);
  assert.deepEqual(plan.missing, []);
});

test("index repair checks server-expanded collation defaults without running the query", async () => {
  const keys = { host: 1, createdAt: 1, _id: 1 };
  const requested = { locale: "en", strength: 2 };
  const actual = { locale: "en", numericOrdering: false, strength: 2, version: "57.1" };
  let command;
  const plan = await repair.indexPlan({
    schema: { indexes: () => [[keys, { collation: requested }]] },
    collection: { name: "visits", indexes: async () => [{ name: "host_time", key: keys, collation: actual }] },
    db: {
      db: {
        command: async input => {
          command = input;
          return { queryPlanner: { collation: { ...requested, numericOrdering: false, version: "57.1" } } };
        }
      }
    }
  });
  assert.equal(command.verbosity, "queryPlanner");
  assert.deepEqual(command.explain, { find: "visits", filter: {}, limit: 1, collation: requested });
  assert.ok(command.maxTimeMS > 0 && command.maxTimeMS <= 2500);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.missing, []);
});

test("index repair preserves conflicts and blocks TTL changes on different or unverified collations", async () => {
  const keys = { expiresAt: 1 };
  const requested = { locale: "vi", strength: 2 };
  const effective = { ...requested, normalization: true, version: "57.1" };
  const confirmed = async () => ({ queryPlanner: { collation: effective } });
  for (const [collation, command] of [
    [undefined, confirmed],
    [{ ...effective, strength: 3 }, confirmed],
    [{ ...effective, locale: "en" }, confirmed],
    [{ ...effective, normalization: false }, confirmed],
    [{ ...effective, version: "older" }, confirmed],
    [effective, async () => ({ queryPlanner: {} })],
    [
      effective,
      async () => {
        throw new Error("planner unavailable");
      }
    ]
  ]) {
    const plan = await repair.indexPlan({
      schema: { indexes: () => [[keys, { collation: requested, expireAfterSeconds: 60 }]] },
      collection: {
        name: "events",
        indexes: async () => [{ name: "expiry", key: keys, collation, expireAfterSeconds: 10 }]
      },
      db: { db: { command } }
    });
    assert.deepEqual(plan.conflicts, [{ name: "expiry", keys, option: "collation" }]);
    assert.deepEqual(plan.ttlDrift, []);
    assert.deepEqual(plan.missing, []);
  }
});

test("expired auth cleanup excludes SecurityQuarantine lifecycle records", () => {
  const source = read("services/repairTools.js");
  assert.match(source, /AuthSession/);
  assert.match(source, /AuthToken/);
  assert.match(source, /LoginApproval/);
  assert.match(source, /PasskeyChallenge/);
  assert.match(source, /PushSubscription/);
  assert.match(source, /AddonLock/);
  assert.match(source, /OperationLock/);
  assert.doesNotMatch(source, /\["SecurityQuarantine"/);
});

test("legacy orphan cleanup cannot bypass durable storage manifests", async () => {
  const source = read("services/repairTools.js");
  assert.match(source, /\["avatars", "site"\]\.includes\(parts\[0\]\)/);
  assert.match(source, /Date\.now\(\) - GRACE_MS/);
  await assert.rejects(repair.run("orphan_media_cleanup"), error => error.statusCode === 409);
  assert.match(source, /User\.find\(\{ avatar:/);
  assert.match(source, /Config\.find\(\{\}\)/);
  assert.match(source, /SiteLayout\.find\(\{\}\)/);
  assert.match(source, /SiteLayoutVersion\.find\(\{\}\)/);
  assert.doesNotMatch(source, /addon-data/);
});

test("Config repair disables sensitive public keys and reports invalid values without coercion", () => {
  const source = read("services/repairTools.js");
  assert.match(source, /config\.isSensitiveKey\(item\.key\)/);
  assert.match(source, /\$set: \{ public: false \}/);
  assert.match(source, /invalid/);
  assert.equal(repair.valueMatchesType("a", "string"), true);
  assert.equal(repair.valueMatchesType(1, "number"), true);
  assert.equal(repair.valueMatchesType(true, "boolean"), true);
  assert.equal(repair.valueMatchesType([], "array"), true);
  assert.equal(repair.valueMatchesType({}, "object"), true);
  assert.equal(repair.valueMatchesType(null, "null"), true);
  assert.equal(repair.valueMatchesType("1", "number"), false);
});

test("cache rebuild delegates to the centralized Core Cache", () => {
  const source = read("services/repairTools.js");
  assert.match(source, /cache\.rebuildAll\(\)/);
  assert.match(source, /cache\.stats\(\)/);
});

test("repair API is permission-gated and all mutations run through SystemTask and Audit", () => {
  const permissions = require("../../services/permissionEngine");
  const router = read("routers/coreAdmin.js");
  assert.ok(permissions.grants().includes("repair.read"));
  assert.ok(permissions.grants().includes("repair.write"));
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/repair", method: "GET" }), "repair.read");
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/repair/cache_rebuild/run", method: "POST" }),
    "repair.write"
  );
  assert.match(router, /router\.get\("\/repair"/);
  assert.match(router, /router\.post\("\/repair\/:id\/run"/);
  assert.match(read("services/repairCenter.js"), /tasks\.start/);
  assert.match(read("services/repairCenter.js"), /action: "repair\.run"/);
});

test("Metronic Repair tab previews candidates and confirms destructive actions", () => {
  const ui = read("admin-assets/js/core-platform.js");
  assert.match(ui, /\["repair", App\.t\("frontend.core_platform.repair"\), "repair\.read"\]/);
  assert.match(ui, /async function renderRepair/);
  assert.match(read("admin-assets/js/repair-center.js"), /\/api\/admin\/core\/repair/);
  assert.match(read("admin-assets/js/repair-center.js"), /await App\.confirm/);
  assert.match(read("admin-assets/js/repair-center.js"), /plan\.destructive/);
  assert.match(ui, /else if \(id === "repair"\) await renderRepair\(\)/);
});

test("Module Registry tracks Repair Tools as a dependency-aware core module", () => {
  const source = read("services/moduleRegistry.js");
  assert.match(source, /id: "repair"/);
  assert.match(source, /name: "Repair Tools"/);
  assert.match(source, /dependencies: \["database", "config", "cache", "systemTasks", "storage"\]/);
  assert.match(source, /require\("\.\/repairTools"\)\.TOOLS\.length/);
});
