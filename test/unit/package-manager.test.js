"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { source, kind, valid, stable, rows, references } = require("../../services/packages/catalog");
const { policy, defaults, select } = require("../../services/packages/policy");
const { validate, delta, findings, checkLock } = require("../../services/packages/resolve");
const { summarize, scan } = require("../../services/packages/registry");
const permissions = require("../../services/permissionEngine");
const fs = require("node:fs");
const path = require("node:path");
const error = key => e => e.i18nKey === "packages." + key;
const row = { name: "demo", version: "1.2.3", section: "dependencies" };
const src = { digest: "demo", packages: [row] };
const opts = { ...defaults, enabled: true };
const input = { action: "set", name: "demo", version: "1.2.4" };
test("read fixed manifests only and distinguish installed, requested and locked versions", async () => {
  for (const scope of ["core", "soketi"]) {
    const s = await source(scope);
    assert.ok(s.packages.length);
    checkLock(s.lock);
    for (const p of rows(s)) {
      if (p.section === "indirect") continue;
      assert.equal(p.range, s.manifest[p.section][p.name]);
      assert.equal(p.version, s.lock.packages[p.path].version);
      assert.equal(p.kind, "unknown");
    }
  }
  await assert.rejects(source("../"), error("invalid"));
});
test("npm inputs reject paths, aliases, shell fragments and prereleases", () => {
  assert.ok(valid("@scope/name.js"));
  for (const n of ["--git", "npm:a", "file:abc", "x/y", "a;ls", "__proto__", "constructor", null, {}])
    assert.equal(valid(n), false);
  for (const v of ["1.0.0-beta.1", "latest", "~2", "v1.0.0", "1.0.0+foo", "", null, 1]) assert.equal(stable(v), false);
  assert.deepEqual(
    ["1.2.3", "1.2.4", "1.3.0", "2.0.0", "1.2.1"].map(v => kind(row.version, v)),
    ["same", "patch", "minor", "major", "downgrade"]
  );
});
test("only direct packages can be changed and locks apply to removals", () => {
  for (const batch of [
    [],
    [input, input],
    [{ ...input, name: "missing" }],
    [{ ...input, version: "latest" }],
    Array(21).fill(input)
  ])
    assert.throws(() => validate(batch, src, opts), error("invalid"));
  assert.throws(
    () => validate([{ action: "remove", name: "demo" }], src, { ...opts, locked: ["demo"] }),
    error("locked")
  );
  assert.throws(() => validate([input], { packages: [{ ...row, section: "indirect" }] }, opts), error("invalid"));
  assert.equal(
    validate([{ ...input, action: "add", section: "devDependencies", name: "new" }], src, opts)[0].section,
    "devDependencies"
  );
  assert.equal(validate([{ action: "remove", name: "demo" }], src, opts)[0].version, null);
  assert.equal(validate([input], src, opts)[0].section, "dependencies");
});
test("detect tampering and changed install scripts in nested locks", () => {
  const k = "node_modules/a/node_modules/b";
  const old = {
    lockfileVersion: 3,
    packages: { "": {}, [k]: { version: "1.0.0", resolved: "https://registry.npmjs.org/b", integrity: "sha512-b2s=" } }
  };
  const next = structuredClone(old);
  next.packages[k].integrity = "sha512-bm8=";
  assert.throws(() => delta(old, next), error("integrity"));
  next.packages[k].version = "1.0.1";
  next.packages[k].hasInstallScript = true;
  assert.equal(delta(old, next)[0].script, true);
  next.packages[k].resolved = "https://registry.npmjs.org.example.com/y";
  assert.throws(() => checkLock(next), error("integrity"));
});
test("automation fails closed on disabled, stale, missing, young, major or opted-out packages", () => {
  assert.equal(defaults.enabled, false);
  const now = 400000000;
  const record = { digest: src.digest, items: [{ name: "demo", latest: "1.2.4", at: 1 }], audit: [], missing: [] };
  assert.deepEqual(select(src, record, opts, now), [input]);
  for (const change of [
    { enabled: false },
    { skip: ["demo"] },
    { locked: ["demo"] },
    { only: ["other"] },
    { wait: 720 }
  ])
    assert.deepEqual(select(src, record, { ...opts, ...change }, now), []);
  for (const change of [
    { audit: null },
    { digest: "old" },
    { missing: ["other"] },
    { items: [{ name: "demo", latest: "2.0.0", at: 1 }] }
  ])
    assert.deepEqual(select(src, { ...record, ...change }, opts, now), []);
  assert.throws(() => policy({ ...opts, enabled: "true" }), error("invalid"));
  assert.throws(() => policy({ ...opts, hour: 24 }), error("invalid"));
  assert.throws(() => policy({ ...opts, wait: -1 }), error("invalid"));
  assert.throws(() => policy({ ...opts, limit: 21 }), error("invalid"));
  assert.deepEqual(policy(opts), opts);
});
test("do not mix patches and minors, and enforce batch limit", () => {
  const src2 = { ...src, packages: [row, { ...row, name: "other" }] };
  const record = {
    digest: src.digest,
    items: [
      { name: "demo", latest: "1.2.4", at: 1 },
      { name: "other", latest: "1.4.0", at: 1 }
    ],
    missing: [],
    audit: []
  };
  assert.deepEqual(select(src2, record, opts, 400000000), [input]);
  record.items[1].latest = "1.2.5";
  assert.equal(select(src2, record, { ...opts, limit: 1 }, 400000000).length, 1);
});
test("registry excludes beta and verifies package identity", () => {
  const data = {
    name: "demo",
    "dist-tags": { latest: "1.2.3" },
    versions: { "1.2.3": { scripts: { install: "node x" } }, "1.2.4-beta.1": {} }
  };
  const result = summarize("demo", data);
  assert.equal(result.details.length, 1);
  assert.equal(result.details[0].script, true);
  assert.throws(() => summarize("other", data), error("registry"));
});
test("never equate unavailable audit with a clean scan", async () => {
  const s = await scan({ packages: [], digest: "test" }, async () => {
    throw Error();
  });
  assert.equal(s.audit, null);
  assert.throws(() => findings({ error: {} }, {}), error("auditFailed"));
  const item = { severity: "high", vulnerable_versions: "<2", url: "https://github.com/advisories/GHSA-123" };
  assert.equal(findings({ demo: [item] }, { demo: ["1.0.0"] })[0].via[0].id, "GHSA-123");
});
test("package request permissions and contextual navigation use update grants", () => {
  for (const method of ["GET", "POST"])
    assert.equal(
      permissions.forRequest({ originalUrl: "/api/admin/core/packages", method }),
      method === "GET" ? "updates.read" : "updates.write"
    );
  const translations = require("../../services/frontendI18n").select(["/api/admin/assets/js/packages.js"]);
  assert.ok(translations.includes("packages.title"));
  assert.ok(translations.includes("packages.preview"));
});
test("static impact search sees actual core imports", async () => {
  const found = await references(["express", "semver"], "core");
  assert.ok(found.get("express").includes("routers/coreAdmin.js"));
  assert.ok(found.get("semver").includes("services/packages/catalog.js"));
});
test("manual review capability is advertised only alongside the stricter host gate", () => {
  const read = p => fs.readFileSync(path.join(__dirname, "../../scripts", p), "utf8");
  assert.match(read("update-agent.php"), /'packageReview' => true/);
  assert.match(
    read("code-editor-publish.php"),
    /editorChangesReleaseGate\(\$paths\) \|\| \(\$submission\['requireReview'\]/
  );
});
