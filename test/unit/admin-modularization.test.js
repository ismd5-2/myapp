"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");

const project = path.join(__dirname, "..", "..");
const read = file => fs.readFileSync(path.join(project, file), "utf8");

test("admin shell lazy-loads feature modules", () => {
  const view = read("views/themes/default/users/content.ejs");
  const eagerScripts = [...view.matchAll(/<script\s+src="([^"]+)"/g)].map(match => match[1].split("?")[0]);
  assert.deepEqual(eagerScripts, ["/api/admin/assets/js/admin-access.js"]);

  const core = read("admin-assets/js/admin.js");
  for (const name of ["analytics", "users", "website", "system", "addons", "security"]) {
    assert.match(core, new RegExp("/js/admin/" + name + "\\.js"));
    assert.ok(fs.existsSync(path.join(project, "admin-assets/js/admin", name + ".js")));
  }
});

test("Admin loads the progress helper and update screen together for each release", async () => {
  const core = read("admin-assets/js/admin.js");
  const loader = core.slice(core.indexOf("const lazyScripts ="), core.indexOf("const moduleSources ="));
  const root = { dataset: { release: "abc123" } };
  const loaded = [];
  const document = {
    createElement: () => Object.assign(new EventTarget(), { dataset: {} }),
    head: {
      append(script) {
        loaded.push(script);
        script.dispatchEvent(new Event("load"));
      }
    }
  };
  const load = require("node:vm").runInNewContext(loader + "\nloadScripts", { window: {}, root, document });
  const scripts = ["/api/admin/assets/js/admin-release-progress.js", "/api/admin/assets/js/admin-updates.js"];
  await load([scripts[0]]);
  await load(scripts);
  root.dataset.release = "def456";
  await Promise.all([load(scripts), load(scripts)]);
  assert.deepEqual(
    loaded.map(script => script.src),
    ["abc123", "def456"].flatMap(sha => scripts.map(src => src + "?v=" + sha))
  );
  // A cached script must not retain listeners from a previous dashboard.
  for (const script of loaded) {
    assert.equal(getEventListeners(script, "error").length, 0);
    assert.equal(getEventListeners(script, "load").length, 0);
  }
});

test("admin core remains a loader instead of another feature monolith", () => {
  const core = read("admin-assets/js/admin.js");
  const lineCount = core.split("\n").length;
  assert.ok(lineCount < 750, "expected admin core under 750 lines, got " + lineCount);
  assert.doesNotMatch(core, /async function analyticsDashboard/);
  assert.doesNotMatch(core, /async function users\(/);
  assert.doesNotMatch(core, /async function site\(/);
});
