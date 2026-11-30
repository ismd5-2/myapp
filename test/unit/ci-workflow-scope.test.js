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

test("unrelated Admin wording does not trigger media or visual suites", () => {
  const changed = ["locales/en.json", "admin-assets/js/admin-updates.js", "scripts/verify-release-ci.php"];
  for (const name of ["ui5-media", "ui8-polish"]) {
    const paths = legacyPaths(name);
    assert.equal(scope.shouldRun(paths, changed, read(adminOnly)), false, name);
  }
});
test("relevant translation, source, workflow and unknown locale changes still run", () => {
  const paths = [
    "locales/*.json",
    "admin-assets/js/admin/automation*.js",
    ".github/workflows/example.yml",
    "test/**/android-automation*"
  ];
  assert.equal(scope.shouldRun(paths, ["locales/en.json"], read(android)), true);
  assert.equal(scope.shouldRun(paths, ["admin-assets/js/admin/automation-packages.js"], read(adminOnly)), true);
  assert.equal(scope.shouldRun(paths, [".github/workflows/example.yml"], read(adminOnly)), true);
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

test("Nginx skips unrelated incident translations while preserving shared and Nginx checks", () => {
  const workflow = ".github/workflows/nginx-manager.yml";
  const paths = scope.patterns(fs.readFileSync(workflow, "utf8"));
  const locale = ["locales/vi.json"];
  const scoped = value =>
    scope.shouldRun(paths, locale, side => (side === "base" ? "{}" : JSON.stringify(value)), workflow);
  assert.equal(scoped({ incidents_v2: { label: "Lỗi" }, log_format: { request_rejected: "Từ chối" } }), false);
  assert.equal(scoped({ nginx_manager: { upgrade: "Nâng cấp" } }), true);
  assert.equal(scoped({ common: { close: "Đóng" } }), true);
  assert.equal(
    scope.shouldRun(
      paths,
      locale,
      () => {
        throw Error("missing locale");
      },
      workflow
    ),
    true
  );
});
