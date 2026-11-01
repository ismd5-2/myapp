"use strict";
const assert = require("node:assert/strict");
// Business regressions use the supported deep link; pointer/drawer behavior is
// exercised by the full application navigation matrix, including moved pages.
async function navigateCore(page, id) {
  const navigated = await page.evaluate(id => App.navigate("/admin?tab=core&coreTab=" + encodeURIComponent(id)), id);
  assert.equal(navigated, true, "Admin navigation to " + id);
  await page.waitForFunction(
    id =>
      new URL(location.href).searchParams.get("coreTab") === id &&
      document.querySelector('[data-core-tab="' + id + '"]')?.classList.contains("active"),
    {},
    id
  );
}
module.exports = { navigateCore };
