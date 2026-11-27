const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const scope = require("../../scripts/ci-workflow-scope");
const consolidated = require("../../ops/ci-consolidated-suites.json");
const legacyPaths = name =>
  consolidated.ui.find(suite => suite.workflow === name + ".yml")?.paths ||
  scope.patterns(fs.readFileSync(`.github/workflows/${name}.yml`, "utf8"));

const before = JSON.stringify({ frontend: { admin_updates: { link: "old" } }, android_automation: { run: "Run" } });
const adminOnly = JSON.stringify({ frontend: { admin_updates: { link: "new" } }, android_automation: { run: "Run" } });
const android = JSON.stringify({ frontend: { admin_updates: { link: "old" } }, android_automation: { run: "Start" } });
const read = newText => side => (side === "base" ? before : newText);

test("unrelated Admin wording does not trigger Android, media or visual suites", () => {
  const changed = ["locales/en.json", "admin-assets/js/admin-updates.js", "scripts/verify-release-ci.php"];
  for (const name of ["android-automation", "ui5-media", "ui8-polish"]) {
    const paths = legacyPaths(name);
    assert.equal(scope.shouldRun(paths, changed, read(adminOnly)), false, name);
  }
});
test("relevant translation, source, workflow and unknown locale changes still run", () => {
  const paths = scope.patterns(fs.readFileSync(".github/workflows/android-automation.yml", "utf8"));
  assert.equal(scope.shouldRun(paths, ["locales/en.json"], read(android)), true);
  assert.equal(scope.shouldRun(paths, ["admin-assets/js/admin/automation-packages.js"], read(adminOnly)), true);
  assert.equal(scope.shouldRun(paths, [".github/workflows/android-automation.yml"], read(adminOnly)), true);
  assert.equal(scope.shouldRun(paths, ["test/android-automation-basic.test.js"], read(adminOnly)), true);
  assert.equal(scope.shouldRun(paths, ["test/integration/android-automation-basic.test.js"], read(adminOnly)), true);
  assert.equal(
    scope.shouldRun(paths, ["locales/en.json"], () => {
      throw Error("missing");
    }),
    true
  );
});
test("shared component changes remain covered by media and visual suites", () => {
  for (const [name, file] of [
    ["ui5-media", "public/js/ui-components.js"],
    ["ui8-polish", "public/css/custom.css"]
  ]) {
    const paths = legacyPaths(name);
    assert.equal(scope.shouldRun(paths, [file], read(adminOnly)), true);
  }
});
