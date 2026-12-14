"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { selection, selectable, cases, reserve } = require("../../services/ciSelection");
const { createService } = require("../../services/codeEditor");
const file = "test/unit/workflow-studio.test.js";
const root = path.resolve(__dirname, "../..");
const second = "test/unit/ci-economy.test.js";
const sha = "a".repeat(40);
test("selected runs only accept registered unit files, with no Android or untrusted paths", () => {
  assert.ok(selectable(file));
  for (const value of [
    "test/unit/android-agent.test.js",
    "test/unit/nonexistent.test.js",
    "test/unit/../../app.test.js",
    "test/unit/a.test.js --watch",
    "test/browser/app.test.js",
    "--help",
    {},
    null
  ]) {
    assert.equal(selectable(value), false);
    assert.throws(() => selection([value]));
  }
  assert.throws(() => selection([]));
  assert.throws(() => selection([file, file]));
  assert.throws(() => selection([file], "test(.)"));
  assert.throws(() => selection([file, second], "a".repeat(64)));
  assert.throws(() => selection(require("../../ops/ci-test-registry.json").files.filter(selectable).slice(0, 9)));
});
test("static names are unique, bounded and never evaluated", () => {
  const src =
    "throw Error('must not execute');\n test('case [a].*', fn);test(dynamic,fn);test('dup',fn);test('dup',fn);test.skip('disabled',fn);";
  const items = cases(src);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "case [a].*");
  assert.equal(items[0].line, 2);
  assert.equal(items[0].id.length, 64);
  assert.deepEqual(cases("test("), []);
});
test("only the private owner's clean snapshot can supply case names", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selected-tests-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const owner = "f".repeat(24),
    editor = createService(dir);
  fs.mkdirSync(path.dirname(path.join(dir, owner, file)), { recursive: true });
  const src = "test('one',fn);";
  fs.writeFileSync(path.join(dir, owner, file), src);
  fs.writeFileSync(
    path.join(dir, owner, ".baseline.json"),
    JSON.stringify({ sha, hashes: { [file]: createHash("sha256").update(src).digest("hex") } })
  );
  assert.equal((await editor.workflowCases(owner, file, sha)).cases[0].name, "one");
  assert.equal((await editor.workflowCases(owner, file, "1".repeat(40))).synced, false);
  assert.equal((await editor.workflowCases("a".repeat(24), file, sha)).synced, false);
  fs.writeFileSync(path.join(dir, owner, file), "test('other',fn);");
  assert.equal((await editor.workflowCases(owner, file, sha)).synced, false);
});
test("same request in two tabs consumes one dispatch slot even if selection order differs", async () => {
  const used = new Set();
  const lock = {
    async findOneAndUpdate(q, update, options) {
      assert.equal(options.upsert, true);
      assert.equal(update.$set.expiresAt - q.expiresAt.$lte, 120000);
      if (used.has(q._id)) throw Object.assign(new Error(), { code: 11000 });
      used.add(q._id);
    }
  };
  assert.deepEqual(
    await Promise.all([
      reserve(7, sha, selection([file, second]), lock),
      reserve(7, sha, selection([second, file]), lock)
    ]),
    [true, false]
  );
  assert.equal(await reserve(8, sha, selection([file, second]), lock), true);
});
test("real Node test worker runs only the named case and rejects missing cases or stale SHA", () => {
  const chosen = cases(fs.readFileSync(path.join(root, file), "utf8")).find(c =>
    c.name.startsWith("isolated deployment timeout")
  );
  const exec = extra => {
    const env = {
      ...process.env,
      CI: "true",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main",
      GITHUB_SHA: sha,
      TARGET_SHA: sha,
      CI_SELECTED_FILES: JSON.stringify([file]),
      CI_SELECTED_CASE: chosen.id,
      ...extra
    };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ["--require", "./test/helpers/env.js", "scripts/ci-selected.js"], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 30000
    });
  };
  const result = exec({});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Verified selected tests: 1\b/);
  assert.doesNotMatch(result.stdout, /Git snapshot, private drafts/);
  for (const invalid of [
    { CI_SELECTED_CASE: "c".repeat(64) },
    { TARGET_SHA: "0".repeat(40) },
    { GITHUB_EVENT_NAME: "pull_request" }
  ])
    assert.notEqual(exec(invalid).status, 0);
});
test("selected workflow has no release or write authority and no PR triggers", () => {
  const text = fs.readFileSync(path.join(root, ".github/workflows/ci-selected.yml"), "utf8");
  const parsed = require("yaml").parse(text);
  assert.deepEqual(Object.keys(parsed.on), ["workflow_dispatch"]);
  assert.deepEqual(parsed.permissions, { contents: "read" });
  assert.equal(parsed.jobs.selected["runs-on"], "ubuntu-24.04");
  assert.match(text, /github\.sha == inputs\.sha/);
  assert.match(text, /persist-credentials: false/);
  assert.doesNotMatch(text, /secrets\.|gh workflow run|deploy\.yml|full-ci\.yml|self-hosted/);
  for (const step of parsed.jobs.selected.steps) if (step.run) assert.doesNotMatch(step.run, /\$\{\{/);
});
