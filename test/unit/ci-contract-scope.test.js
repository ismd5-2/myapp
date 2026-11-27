const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { select, requiresHostedAdmission } = require("../../scripts/ci-contract-scope");

test("unrelated PR presentation and documentation avoid native Gradle", () => {
  assert.deepEqual(select(["docs/CI.md"]), { native: false, assistant: false });
  assert.deepEqual(select(["public/js/shop.js"]), { native: false, assistant: true });
  assert.deepEqual(select(["admin-assets/css/admin.css"]), { native: false, assistant: true });
});
test("native sources retain native contract; assistant remains selected for shared or unknown changes", () => {
  assert.deepEqual(select(["android/native/core/src/main/Contract.kt"]), { native: true, assistant: false });
  for (const file of [
    "services/auth.js",
    "routers/coreApi.js",
    "package-lock.json",
    "locales/vi.json",
    ".github/workflows/ci.yml",
    "scripts/ci-contract-scope.js",
    "unknown.txt"
  ]) {
    assert.deepEqual(select([file]), { native: true, assistant: true }, file);
  }
  assert.deepEqual(select(["docs/CI.md", "services/auth.js"]), { native: true, assistant: true });
});
test("release and uncertain changes always run contracts", () => {
  for (const event of ["push", "workflow_dispatch", "unknown"])
    assert.deepEqual(select(["docs/CI.md"], event), { native: true, assistant: true });
  assert.deepEqual(select([]), { native: true, assistant: true });
});
test("recovery labs and uncertain scope keep admission hosted", () => {
  assert.equal(requiresHostedAdmission(["services/backup.js"]), true);
  assert.equal(requiresHostedAdmission(["test/unit/backup-recovery-host.test.py"]), true);
  assert.equal(requiresHostedAdmission(["test/browser/backup-recovery-preview.browser.test.js"]), true);
  assert.equal(requiresHostedAdmission([]), true);
  assert.equal(requiresHostedAdmission(["docs/CI.md"], "workflow_dispatch"), true);
  assert.equal(requiresHostedAdmission(["docs/CI.md", "services/auth.js"]), false);
});
test("workflow preserves native job identity, fail-closed fast dependency and assistant gate", () => {
  const ci = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /name: Native contract tests/);
  assert.match(ci, /needs: native-contract/);
  assert.match(ci, /steps\.scope\.outputs\.native != 'false'/);
  assert.match(ci, /needs\.native-contract\.outputs\.assistant != 'false'/);
  assert.match(ci, /ISOLATED: .*steps\.scope\.outputs\.hosted_admission == 'false'/);
  assert.match(ci, /gradle -p android\/native.*:core:test/);
  assert.match(ci, /uses: \.\/\.github\/workflows\/assistant-ci\.yml/);
});

test("task-only source changes select task tests; mixed unknown core source falls back", t => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "task-ci-scope-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.mkdirSync(path.join(dir, "test/unit"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../../scripts/ci-fast.js"), path.join(dir, "scripts/ci-fast.js"));
  for (const script of ["check-project.js", "release-hygiene.js"])
    fs.writeFileSync(path.join(dir, "scripts", script), "");
  fs.writeFileSync(path.join(dir, "test/unit/task-center-fixture.test.js"), 'require("node:test")("fixture",()=>{});');
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ scripts: { "test:unit": "node -e \"console.log('FULL_UNIT_FALLBACK')\"" } })
  );
  const run = files =>
    spawnSync(process.execPath, [path.join(dir, "scripts/ci-fast.js")], {
      cwd: dir,
      env: { ...process.env, CI_CHANGED_FILES: files.join("\n") },
      encoding: "utf8"
    });
  const targeted = run(["services/tasks/projector.js"]);
  assert.equal(targeted.status, 0, targeted.stderr);
  assert.match(targeted.stdout, /Selected 1 targeted unit test file/);
  assert.match(targeted.stdout, /task-center-fixture.test.js/);
  assert.doesNotMatch(targeted.stdout, /FULL_UNIT_FALLBACK/);
  const mixed = run(["services/tasks/projector.js", "services/unknownModule.js"]);
  assert.equal(mixed.status, 0, mixed.stderr);
  assert.match(mixed.stdout, /FULL_UNIT_FALLBACK/);
  // A mapped auth change must not hide a different unmapped core module.
  for (const name of ["auth-links", "auth-redirect", "passkeys", "totp", "two-factor-security", "account-control"]) {
    fs.writeFileSync(path.join(dir, "test/unit", name + ".test.js"), 'require("node:test")("fixture", () => {});\n');
  }
  const unrelated = run(["services/auth.js", "services/unknownModule.js"]);
  assert.equal(unrelated.status, 0, unrelated.stderr);
  assert.match(unrelated.stdout, /FULL_UNIT_FALLBACK/);
});
