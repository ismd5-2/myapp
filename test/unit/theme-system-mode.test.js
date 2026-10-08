const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Metronic theme links do not navigate and System follows OS color-scheme changes", () => {
  const menu = read("views/themes/default/header/theme-mode.ejs");
  const scripts = read("public/js/scripts.js");

  assert.doesNotMatch(menu, /href="#"/);
  assert.equal((menu.match(/href="javascript:void\(0\)"/g) || []).length, 4);
  assert.match(menu, /data-kt-value="light"/);
  assert.match(menu, /data-kt-value="dark"/);
  assert.match(menu, /data-kt-value="system"/);

  assert.match(scripts, /matchMedia\?\.\("\(prefers-color-scheme: dark\)"\)/);
  assert.match(scripts, /localStorage\.setItem\("data-bs-theme", mode\)/);
  assert.match(scripts, /data-bs-theme-mode/);
  assert.match(scripts, /media\.addEventListener\("change", syncSystem\)/);
  assert.match(scripts, /if \(selectedPreference === "system"\) apply\("system"\)/);
  assert.match(scripts, /event\.preventDefault\(\)/);
});
