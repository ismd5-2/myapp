const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const registry = require("../../ops/ci-consolidated-suites.json");
const { select } = require("../../scripts/ci-consolidated-scope");
const { selectedTests } = require("../../scripts/ci-ui-tests");
const gate = require("../../scripts/ci-required-suites.cjs");
const root = path.join(__dirname, "../..");

test("profile account linking and the shared reauth dialog require credential browser evidence", () => {
  for (const file of [
    "public/js/profile-login-methods.js",
    "public/js/recent-auth.js",
    "test/browser/profile-login-methods.browser.test.js"
  ]) {
    assert.equal(select("security", [file]).credentials_browser, true, file);
    assert.ok(
      gate
        .selected([file])
        .some(suite => suite.workflow === "security-ci.yml" && suite.jobs.includes("Credential browser checks")),
      file
    );
  }
});

test("consolidated path selection retains every former suite path and named job", () => {
  for (const [group, suites] of Object.entries(registry)) {
    for (const suite of suites) {
      for (const pattern of suite.paths) {
        const file = pattern
          .replace(/\*\*\//g, "nested/")
          .replace(/\*/g, "fixture")
          .replace(/\?/g, "a");
        assert.equal(select(group, [file])[suite.id], true, file);
        const required = gate.selected([file]);
        const jobs = group === "ui" ? ["UI consolidated checks"] : suite.jobs;
        for (const job of jobs)
          assert.ok(
            required.some(s => s.workflow === group + "-ci.yml" && s.jobs.includes(job)),
            file + " " + job
          );
      }
    }
    assert.ok(Object.values(select(group, [])).every(Boolean));
    assert.ok(Object.values(select(group, ["ops/ci-consolidated-suites.json"])).every(Boolean));
    assert.ok(Object.values(select(group, ["docs/unrelated.md"])).every(v => !v));
  }
});

test("all three manual workflows select their complete group with read-only permissions", () => {
  for (const [group, suites] of Object.entries(registry)) {
    const source = fs.readFileSync(path.join(root, ".github/workflows", group + "-ci.yml"), "utf8");
    assert.match(source, /^on:\n[\s\S]*?^  workflow_dispatch: \{\}\n^permissions:\n  contents: read\n/m);
    assert.deepEqual(
      select(group, ["docs/unrelated.md"], "workflow_dispatch"),
      Object.fromEntries(suites.map(suite => [suite.id, true]))
    );
  }
});

test("UI consolidation deduplicates only replica tests and preserves complete file union", () => {
  const all = Object.fromEntries(registry.ui.map(s => [s.id.toUpperCase(), "true"]));
  const original = registry.ui.filter(s => s.id !== "ui5_media").flatMap(s => s.tests);
  const unique = selectedTests(all);
  assert.equal(original.length - unique.length, 11);
  assert.deepEqual(unique, [...new Set(original)]);
  const moved = selectedTests(all, "lab");
  assert.equal(moved.length, 7);
  const after = { ...all, UI_LAB_PASSED: "true" };
  const hosted = [...selectedTests(after, "replica"), ...selectedTests(after, "standalone")];
  assert.equal(hosted.length + moved.length, new Set(registry.ui.flatMap(s => s.tests)).size);
  assert.deepEqual(new Set([...hosted, ...moved]), new Set(registry.ui.flatMap(s => s.tests)));
  assert.ok(moved.every(file => !hosted.includes(file)));
  for (const file of registry.ui.flatMap(s => s.tests)) assert.ok(fs.existsSync(path.join(root, file)), file);
  assert.equal(selectedTests({ UI5_MEDIA: "true" }).length, 0);
  assert.deepEqual(selectedTests({ UI7_USER_ADDON: "true" }), registry.ui.find(s => s.id === "ui7_user_addon").tests);
});

test("replacement manifest never accepts old evidence or skipped required jobs", () => {
  const required = gate.selected(["public/js/ui-media.js"]).find(s => s.workflow === "ui-ci.yml");
  const sha = "a".repeat(40);
  const run = {
    head_sha: sha,
    head_branch: "feature",
    event: "pull_request",
    status: "completed",
    conclusion: "success"
  };
  const jobs = [{ name: "UI consolidated checks", status: "completed", conclusion: "success" }];
  assert.equal(gate.passed(required, run, jobs, sha, "feature"), true);
  assert.equal(gate.passed(required, run, [{ ...jobs[0], conclusion: "skipped" }], sha, "feature"), false);
  assert.equal(gate.passed(required, run, [{ ...jobs[0], name: "UI6 Admin adoption checks" }], sha, "feature"), false);
});

test("CI and required lab completion events wake the strict merger; legacy files stay migration-only", () => {
  const auto = fs.readFileSync(path.join(root, ".github/workflows/auto-merge.yml"), "utf8");
  assert.match(
    auto,
    /workflows:\n      - CI\n      - ISMD5 lab CI \(quangpro\)\n      - Backup recovery HTTP and browser lab\n      - Backup recovery image lab\n    types:/
  );
  for (const file of ["ci.yml", "quangpro-lab-ci.yml", "backup-recovery-acceptance.yml", "backup-rebuild-lab.yml"])
    assert.ok(auto.includes("github.event.workflow_run.path == '.github/workflows/" + file + "'"));
  assert.match(auto, /CI_EXPECTED_HEAD="\$HEAD_SHA" node scripts\/ci-required-suites\.cjs/);
  assert.match(auto, /if ! node scripts\/ci-admission-shadow\.cjs/);
  for (const suites of Object.values(registry))
    for (const suite of suites) {
      const source = fs.readFileSync(path.join(root, ".github/workflows", suite.workflow), "utf8");
      const paths = require("../../scripts/ci-workflow-scope").patterns(source);
      assert.deepEqual(paths, [".github/workflows/" + suite.workflow]);
    }
});

test("retired Lab runner routes cannot replace hosted evidence", () => {
  const ui = fs.readFileSync(path.join(root, ".github/workflows/ui-ci.yml"), "utf8");
  assert.match(ui, /ISOLATED: "false"/);
  assert.match(ui, /if: \$\{\{ false \}\}/);
  assert.doesNotMatch(ui, /vars\.(?:ISMD5|QUANGIT)_UI_LAB_READY/);
  assert.match(ui, /ismd5-ui-isolated/);
  assert.match(ui, /needs: \[scope, lab\]/);
  assert.match(ui, /needs\.lab\.result == 'success' \|\| needs\.lab\.result == 'skipped'/);
  assert.match(ui, /UI_LAB_PASSED: \$\{\{ needs\.lab\.result == 'success' \}\}/);
  const full = fs.readFileSync(path.join(root, ".github/workflows/full-ci.yml"), "utf8");
  assert.match(full, /default: hosted/);
  assert.match(full, /options: \[hosted\]/);
  assert.match(full, /if: github\.event_name == 'workflow_dispatch' && inputs\.runner == 'hosted'/);
  assert.match(full, /if: github\.event_name == 'workflow_dispatch' && inputs\.runner == 'isolated-lab'/);
  assert.doesNotMatch(full, /self-hosted|ISMD5_ISOLATED_FULL_CI_READY/);
  assert.match(full, /Validate release checkout/);
  assert.match(full, /\$\(git rev-parse HEAD\)" = "\$EXPECTED_SHA"/);
});
