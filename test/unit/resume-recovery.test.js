const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("core Metronic stylesheets are marked for lifecycle recovery", () => {
  const container = read("views/themes/default/container.ejs");
  assert.match(container, /plugins\.bundle\.css[^>]+data-app-core-style="plugins"/);
  assert.match(container, /style\.bundle\.css[^>]+data-app-core-style="theme"/);
  assert.match(container, /css\/custom\.css[^\r\n]+data-app-core-style="custom"/);
});

test("returning from background probes Bootstrap and reloads broken core styles", () => {
  const scripts = read("public/js/scripts.js");
  new vm.Script(scripts);

  assert.match(scripts, /function coreStylesReady\(\)/);
  assert.match(scripts, /probe\.className = "d-flex position-fixed"/);
  assert.match(scripts, /function reloadCoreStyle\(link, revision\)/);
  assert.match(scripts, /url\.searchParams\.set\("__resume", revision\)/);
  assert.match(scripts, /async function recoverAfterResume\(reason = "resume"\)/);
  assert.match(scripts, /addEventListener\("pageshow"/);
  assert.match(scripts, /event\.persisted/);
  assert.match(scripts, /addEventListener\("visibilitychange"/);
  assert.match(scripts, /addEventListener\("online"/);
  assert.match(scripts, /reinitializePageComponents\(\)/);
  assert.match(scripts, /sessionStorage\.setItem\(RESUME_RELOAD_KEY/);
  assert.match(scripts, /location\.reload\(\)/);
});
