"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const team = require("../../services/mcp/desk/team");
const data = require("../../services/mcp/desk/sources");
const { schemas, draft } = require("../../services/mcp/desk/controller");
const { ciSummary } = require("../../services/mcp/desk/insights");
const { reconcile } = require("../../services/mcp/desk/commerce");
const agents = require("../../services/mcp/agents");
const cli = require("../../scripts/mcp-evidence.cjs");
const user = { role: "admin" };
const roles = Object.keys(team.roles);
const at = "2024-02-11T00:00:00.000Z",
  now = Date.parse(at);
const make = (...keys) => ({ budget: 16, steps: keys.map(role => ({ role, when: "always" })) });
test("Desk recognizes ordered Vietnamese and English topics, filters permissions and suggests times without scheduling", () => {
  const result = team.suggest("Tôi muốn kiểm tra điện thoại, SEO và chi phí 7 giờ sáng", roles);
  assert.deepEqual(result.steps, make("mobile", "publishing", "finance").steps);
  assert.equal(result.hour, 7);
  assert.equal(team.suggest("kiem tra chi phi luc 7 gio toi", roles).hour, 19);
  assert.equal(team.suggest("build and CI at 12 am", roles).hour, 0);
  assert.equal(team.suggest("CI at 12 pm", roles).hour, 12);
  assert.equal(team.suggest("CI at 7 pm", roles).hour, 19);
  assert.deepEqual(team.suggest("xóa đơn hàng và SEO", ["publishing"]), {
    steps: make("publishing").steps,
    hour: null,
    unsupported: true,
    omitted: 1
  });
  assert.deepEqual(team.suggest("????????", roles).steps, []);
  assert.equal(team.suggest("SEO Android APK wallet AWS database CI API", roles).omitted, 3);
  assert.equal(agents.next({ kind: "team", hour: 7 }, now).toISOString(), "2024-02-12T00:00:00.000Z");
  assert.equal(agents.next({ kind: "team", hour: 0 }, now).toISOString(), "2024-02-11T17:00:00.000Z");
});
test("Desk accepts finite distinct read plans only and accounts for shared lookups", () => {
  const { privateCollection } = require("../../services/databaseExplorer");
  for (const model of Object.values(require("../../models/McpDesk"))) assert(privateCollection(model.collection.name));
  for (const k of roles) assert.equal(team.allowed(user, k), true, k);
  assert.equal(team.allowed({ role: "user" }, "packages"), false);
  assert.equal(team.units(make("mobile", "push").steps), 4);
  for (const p of [
    make(),
    make("deploy"),
    make("mobile", "mobile"),
    make(...roles.slice(0, 6)),
    { ...make("transfer"), budget: 3 },
    { ...make("mobile"), command: "anything" },
    { steps: [{ role: "support", when: "clear" }], budget: 5 }
  ])
    assert(!team.plan.safeParse(p).success);
  const signed = team.signed(make("mobile"), "u", user);
  assert(team.permitted(user, signed));
  assert(!team.permitted(user, { ...signed, budget: 2 }));
  assert(!team.permitted(user, { ...signed, ...make("publishing") }));
  assert(!team.permitted(user, { ...signed, signature: "a" }));
  assert(!team.proceed("clear", { issues: ["coverage"], complete: false }));
  assert(!team.proceed("issue", { skipped: true }));
  assert(team.proceed("clear", { issues: [], complete: true }));
  const schedule = {
    context: "a".repeat(64),
    plan: make("code"),
    revision: null,
    notify: false,
    background: true,
    hour: 0
  };
  assert(schemas.schedule.safeParse(schedule).success);
  for (const fields of [
    { interval: 1 },
    { hour: 24 },
    { background: false },
    { ai: { id: "legacy", revision: 0, shareAggregates: false } }
  ])
    assert(!schemas.schedule.safeParse({ ...schedule, ...fields }).success);
});
test("Manual snapshots expire at read time. Costs distinguish partial data, zero budget, leap months and early samples", () => {
  const costs = { at, aws: 5, r2: 2, vps: 3, ai: 0, budget: 0 };
  assert(data.validate("costs", costs, now));
  for (const [v, t] of [
    [costs, now - 1],
    [costs, now + 3 * data.day],
    [{ ...costs, secret: "x" }, now],
    [{ ...costs, vps: -1 }, now]
  ])
    assert(!data.validate("costs", v, t));
  const result = team.imported("costs", costs, now);
  assert.equal(result.metrics.projectedUsd, 29);
  assert.deepEqual(result.issues, ["costLimit"]);
  assert.equal(
    team.imported("costs", { ...costs, at: "2024-02-01T00:00:00Z" }, Date.parse("2024-02-01")).metrics.projectedUsd,
    null
  );
  assert.deepEqual(team.imported("costs", { ...costs, aws: null, r2: null, vps: null, ai: null }, now).issues, [
    "coverage"
  ]);
  assert.deepEqual(team.imported("costs", costs, Date.parse("2024-03-01")).issues, ["coverage"]);
  assert.equal(
    team.imported("costs", { ...costs, at: "2024-02-29T23:59:59Z" }, Date.parse("2024-02-29T23:59:59Z")).metrics
      .projectedUsd,
    10
  );
  assert.deepEqual(team.imported("sentry", { at, issues: 3, errors: 0, slowRequests: 5 }, now).issues, ["incidents"]);
  assert.deepEqual(team.imported("analytics", { at, sessions: 7, previous: 10, conversions: 1 }, now).issues, [
    "visits"
  ]);
  assert.deepEqual(team.imported("telemetry", { at, batteryPct: 4, availableMb: 50, background: false }, now).issues, [
    "phone"
  ]);
  assert(!data.validate("telemetry", { at, batteryPct: 100, availableMb: 50, background: true }, now + 3600000));
});
test("Architecture counts root declaration drift and direct major upgrades. Migration exports counts only", () => {
  const diff = cli.dependencies(
    { dependencies: { a: "2", b: "2" } },
    { packages: { "": { dependencies: { a: "1", b: "2" } } } },
    { b: { current: "2.0.0", latest: "3.1.2" } }
  );
  assert.deepEqual(diff, { dependencies: 2, drift: 1, majorUpdates: 1 });
  const code = { ...diff, at, commit: "b".repeat(40), duplicates: 0, unreferenced: 1, modules: 2 };
  assert(data.validate("architecture", code, now));
  assert(team.imported("architecture", code, now).issues.includes("sourceChanged"));
  const digest = "a".repeat(64),
    file = { digest, bytes: 150 };
  const x = cli.migration(
    { settings: { privateA: digest, privateB: digest }, requiredMb: 100, files: [file, file], latencyMs: 12 },
    { settings: { privateA: "f".repeat(64) }, availableMb: 60, latencyMs: 25 }
  );
  assert.deepEqual(x, {
    missingSettings: 1,
    changedSettings: 1,
    requiredMb: 100,
    duplicateBytes: 150,
    availableMb: 60,
    latencyMs: 25,
    previousMs: 12
  });
  assert(data.validate("migration", { ...x, at }, now));
  assert.deepEqual(team.imported("migration", { at, ...x }, now).issues, ["transfer", "latency", "cleanup"]);
});
test("Package inspection checks manifest, byte hash, repeated builds and missing comparison material", async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-desk-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = "fixture.apk";
  const filename = path.join(folder, file);
  // The filesystem can report a fractional millisecond ahead of Date.now().
  t.mock.timers.enable({ apis: ["Date"], now });
  fs.writeFileSync(filename, "sample package");
  const seconds = now / 1000;
  fs.utimesSync(filename, seconds, seconds);
  const row = { product: "agent", code: 21, version: "0.6.21", file, expected: "a".repeat(64) };
  const manifest = "package: name='com.ismd5.agent' versionCode='21' versionName='0.6.21'";
  const { builds } = await cli.packages([row], folder, () => manifest);
  assert.equal(builds[0].bytes, 14);
  assert.equal(builds[0].builtAt, at);
  assert(!JSON.stringify(builds).includes(file));
  assert.throws(() => cli.checkIdentity({ ...row, code: 20 }, manifest));
  assert.throws(() => cli.checkIdentity({ ...row, version: "0.6.20" }, manifest));
  assert.throws(() => cli.checkIdentity({ ...row, product: "native" }, manifest));
  const sample = { at: new Date().toISOString(), builds: [{ ...builds[0], code: 20, expected: null }, ...builds] };
  assert(data.validate("packages", sample, Date.now()));
  const tested = team.imported("packages", sample, Date.now());
  assert.deepEqual(
    tested.detail.map(x => [x.latest, x.match]),
    [
      [true, false],
      [false, null]
    ]
  );
  assert.deepEqual(tested.issues, ["artifact", "coverage"]);
  assert(!data.validate("packages", { ...sample, builds: [builds[0], builds[0]] }, Date.now()));
  assert(!data.validate("packages", { ...sample, builds: [] }, Date.now()));

  fs.utimesSync(filename, seconds, seconds + 1);
  await assert.rejects(
    cli.packages([row], folder, () => manifest),
    { message: "package" }
  );
});
test("CI retries cost hosted seconds only. Internal reconciliation never certifies bank payment", () => {
  const row = { hostedSeconds: 20, unknownSeconds: 3, attempt: 1, completedAt: new Date(now) };
  const ci = ciSummary([row, { ...row, attempt: 2, conclusion: "failure" }], 25);
  assert.deepEqual(
    [ci.hostedSeconds, ci.retrySeconds, ci.unknownSeconds, ci.scenarioSeconds, ci.retries, ci.failed],
    [40, 20, 6, 5, 1, 1]
  );
  const tx = {
    _id: "abc",
    user: "user",
    type: "credit",
    currency: "VND",
    amount: 10,
    balanceBefore: 5,
    balanceAfter: 15
  };
  const entry = entries => ({ transaction: "abc", user: "user", amount: 10, entries });
  const stats = reconcile([
    entry([tx]),
    entry([]),
    entry([tx, tx]),
    entry([{ ...tx, amount: 3 }]),
    entry([{ ...tx, user: "other" }]),
    entry([{ ...tx, balanceAfter: 10 }])
  ]);
  assert.deepEqual(stats, {
    sample: 6,
    limited: false,
    missing: 1,
    duplicate: 1,
    mismatch: 3,
    matched: 1,
    bankVerified: false
  });
  assert(team.summarize("release_incidents", { unknown: 3, active: 4 }, now).issues.includes("coverage"));
  assert.deepEqual(team.summarize("notification_diagnostics", { events: 0, offline: 1 }, now).issues, [
    "lag",
    "coverage"
  ]);
  assert.deepEqual(team.summarize("seo_snapshot", { stale: true, pages: null }, now).issues, ["coverage"]);
  assert.deepEqual(team.summarize("menu_trends", null, now).issues, ["coverage"]);
});
test("Localized desk templates are literal plain text, review-only and reject markup or unknown languages", () => {
  for (const lang of ["en", "vi"]) {
    const labels = require("../../locales/" + lang + ".json").mcp;
    for (const k of roles) {
      assert(labels["deskRole_" + k]);
      for (const tool of team.roles[k]) assert(labels[tool], tool);
    }
    for (const name of Object.keys(data.schemas)) assert(labels["deskSource_" + name] && labels["deskHint_" + name]);
    const request = { subject: "$& QuangIT", lang, kind: "guide", context: "a".repeat(64) };
    for (const kind of ["news", "guide", "product"]) {
      const copy = draft({ ...request, kind });
      assert(copy.review);
      assert(copy.body.includes(request.subject));
    }
    for (const changes of [{ subject: "<b>Hi</b>" }, { lang: "xx" }, { kind: "post" }, { publish: true }])
      assert(!schemas.draft.safeParse({ ...request, ...changes }).success);
  }
});
