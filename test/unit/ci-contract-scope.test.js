const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { select } = require("../../scripts/ci-contract-scope");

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
test("workflow preserves native job identity, fail-closed fast dependency and assistant gate", () => {
  const ci = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /name: Native contract tests/);
  assert.match(ci, /needs: native-contract/);
  assert.match(ci, /steps\.scope\.outputs\.native != 'false'/);
  assert.match(ci, /needs\.native-contract\.outputs\.assistant != 'false'/);
  assert.match(ci, /gradle -p android\/native.*:core:test/);
  assert.match(ci, /uses: \.\/\.github\/workflows\/assistant-ci\.yml/);
});
