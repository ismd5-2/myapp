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
    ".github/workflows/assistant-ci.yml",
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
  assert.equal(select([".github/workflows/deploy.yml", ".github/workflows/android-agent.yml"]).assistant, false);
  assert.equal(select([".github/workflows/deploy.yml", "services/adminAssistant.js"]).assistant, true);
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
test("workflow routes Fast CI and the Assistant without starting Gradle", () => {
  const ci = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /name: CI scope and admission routing/);
  assert.match(ci, /needs: native-contract/);
  assert.doesNotMatch(ci, /setup-gradle|setup-java|:core:test/);
  assert.match(ci, /needs\.native-contract\.outputs\.assistant != 'false'/);
  assert.match(ci, /ISOLATED: "false"/);
  assert.match(ci, /DR_READY: "false"/);
  assert.match(ci, /ADMISSION_LEASE: ""/);
  assert.match(ci, /Verify required exact-head feature suites/);
  assert.match(ci, /uses: \.\/\.github\/workflows\/assistant-ci\.yml/);
});

test("task-only source changes select task tests; mixed unknown core source falls back", t => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "task-ci-scope-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.mkdirSync(path.join(dir, "test/unit"), { recursive: true });
  for (const file of ["ci-fast.js", "ci-test-files.js"])
    fs.copyFileSync(path.join(__dirname, "../../scripts", file), path.join(dir, "scripts", file));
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

test("shared CI runs web and backend tests while Android suites remain manual", t => {
  const { spawnSync } = require("node:child_process");
  const { isAndroidTest } = require("../../scripts/ci-test-files");
  for (const file of ["android-a3-users", "ui3-admin-android-devices", "mobile-twa-m4", "mobile-bubblewrap-ci"])
    assert.equal(isAndroidTest(file + ".test.js"), true, file);
  for (const file of ["mobile-footer-ajax", "mobile-shell", "addon-native", "login-methods"])
    assert.equal(isAndroidTest(file + ".test.js"), false, file);

  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ci-test-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.mkdirSync(path.join(dir, "test/unit"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../../scripts/ci-test-files.js"), path.join(dir, "scripts/ci-test-files.js"));
  const write = (file, body) => fs.writeFileSync(path.join(dir, "test/unit", file + ".test.js"), body);
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const run = (ci = "true") =>
    spawnSync(process.execPath, ["scripts/ci-test-files.js", "unit", "--test-concurrency=1"], {
      cwd: dir,
      env: { ...env, CI: ci },
      encoding: "utf8"
    });
  write("android-native", "throw Error('unexpected Android test');");
  write("mobile-shell", "require('node:fs').writeFileSync('web-ran', 'yes');");
  const ok = run();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(fs.readFileSync(path.join(dir, "web-ran"), "utf8"), "yes");
  assert.notEqual(run("false").status, 0, "local test runs include Android");
  write("mobile-shell", "throw Error('web regression');");
  assert.notEqual(run().status, 0);
});

test("the suite selector accounts for every test file, including moves below the suite root", () => {
  const { listTestFiles, isAndroidTest } = require("../../scripts/ci-test-files");
  const root = path.resolve(__dirname, "../..");
  for (const suite of ["browser", "integration", "unit", "e2e"]) {
    const dir = path.join("test", suite);
    const inventory = fs
      .readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(".test.js"))
      .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
      .sort();
    assert.deepEqual(listTestFiles(suite, false), inventory, "Incomplete local selection in " + dir);
    assert.deepEqual(
      listTestFiles(suite, true),
      inventory.filter(file => !isAndroidTest(path.basename(file))),
      "Incomplete CI selection in " + dir
    );
  }
});
