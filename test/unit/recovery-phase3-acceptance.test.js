"use strict";
/**
 * Phase 3 acceptance contracts: BK10 (source reference), BK15 (version diff),
 * BK16 (per-component restore), BK18/BK19 (GHCR push + manual deploy).
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const resolver = require("../../services/backupSourceResolver");
const diff = require("../../services/backupVersionDiff");
const { evaluateRestore } = require("../../services/migrationCompatibility");

test("BK10: source reference parsing accepts owner/repo, @ref, and URL forms", () => {
  const a = resolver.parseReference("old-user/widget");
  assert.deepEqual(a, { owner: "old-user", repo: "widget", ref: "" });
  const b = resolver.parseReference("old-user/widget@main");
  assert.deepEqual(b, { owner: "old-user", repo: "widget", ref: "main" });
  const c = resolver.parseReference("https://github.com/old-user/widget/tree/v1.2.3");
  assert.deepEqual(c, { owner: "old-user", repo: "widget", ref: "v1.2.3" });
  const d = resolver.parseReference("https://github.com/old-user/widget.git");
  assert.deepEqual(d, { owner: "old-user", repo: "widget", ref: "" });
});

test("BK10: source reference parsing rejects invalid forms", () => {
  for (const bad of ["", "not-a-repo", "a/b/c", "https://example.com/x/y", "../evil"]) {
    assert.throws(() => resolver.parseReference(bad), /invalid_source_reference/);
  }
});

test("BK10: archive URL is constructed from the parsed reference", () => {
  const url = resolver.archiveUrl({ owner: "old-user", repo: "widget", ref: "main" });
  assert.equal(url, "https://codeload.github.com/old-user/widget/tar.gz/main");
  const url2 = resolver.archiveUrl({ owner: "old-user", repo: "widget", ref: "" });
  assert.equal(url2, "https://codeload.github.com/old-user/widget/tar.gz");
});

test("BK15: version diff summarizes changed files by category", () => {
  const summary = diff.summarize([
    "src/app.js",
    "migrations/20261008_001_x.js",
    "docker-compose.yml",
    "public/uploads/avatar.png",
    "package.json"
  ]);
  assert.equal(summary.total, 5);
  assert.equal(summary.migration.changedCount, 1);
  assert.equal(summary.compose.changedCount, 1);
  assert.equal(summary.runtime.changedCount, 1);
  assert.equal(summary.source.changedCount, 2);
});

test("BK15: migration comparison reports added/removed/changed", () => {
  const current = [
    { id: "20261008_001_a", checksum: "a".repeat(64) },
    { id: "20261009_002_b", checksum: "b".repeat(64) }
  ];
  const target = [
    { id: "20261008_001_a", checksum: "a".repeat(64) },
    { id: "20261009_002_b", checksum: "c".repeat(64) },
    { id: "20261010_003_c", checksum: "d".repeat(64) }
  ];
  const result = diff.compareMigrations(current, target);
  assert.deepEqual(result.added, ["20261010_003_c"]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.changed, ["20261009_002_b"]);
});

test("BK16: restore compatibility blocks when target lacks an applied migration", () => {
  const files = [{ id: "20261008_001_a", checksum: "a".repeat(64) }];
  const records = [
    { migrationId: "20261008_001_a", checksum: "a".repeat(64), status: "applied" },
    { migrationId: "20261010_999_future", checksum: "z".repeat(64), status: "applied" }
  ];
  assert.equal(evaluateRestore(files, records).reason, "migration_schema_newer_than_source");
});

test("BK16: the shared recovery selection supports runtime files and custom component scopes", () => {
  const { selection } = require("../../services/backupControl");
  assert.deepEqual(selection("runtime-files"), {
    scope: "runtime-files",
    components: null,
    code: false,
    database: false,
    files: true
  });
  assert.deepEqual(selection("custom", ["runtime-files", "database", "code"]), {
    scope: "custom",
    components: ["code", "database", "runtime-files"],
    code: true,
    database: true,
    files: true
  });
});

test("BK16: backupControl.plan validates component selection", async () => {
  const control = require("../../services/backupControl");
  // Invalid component selection is rejected at validation.
  await assert.rejects(control.plan("00000000000000000000000000000000-000000", "full", ["evil"]), /errors\.validation/);
});
