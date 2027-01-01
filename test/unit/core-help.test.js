"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const read = target => fs.readFileSync(path.join(root, target), "utf8");
const loadDictionary = require("../../locales");
const vi = loadDictionary("vi").core_help;
const en = loadDictionary("en").core_help;
const core = read("admin-assets/js/core-platform.js");
const help = read("admin-assets/js/core-platform-guide.js");
const security = read("admin-assets/js/admin/security.js");
const registry = core.match(/const tabs = \[([\s\S]*?)\]\.filter\(\(\[, , grant\]\) => has\(grant\)\)/);
assert.ok(registry, "core tab registry must be discoverable");
const tabIds = [...registry[1].matchAll(/\[\s*"([A-Za-z0-9_-]+)"\s*,/g)].map(item => item[1]);
const sections = [
  "summary",
  "prepare",
  "controls",
  "states",
  "steps",
  "scenario",
  "check",
  "fix",
  "checklist",
  "warning"
];

test("all registered advanced-system tabs have complete Vietnamese and English A-Z help", () => {
  assert.ok(tabIds.length >= 18, "unexpectedly removed existing advanced system tabs");
  for (const [locale, dict] of Object.entries({ vi, en })) {
    for (const id of tabIds) {
      assert.match(core, new RegExp('\\["' + id + '",'), locale + ":" + id + " must be a real tab");
      assert.ok(dict[id], locale + ":" + id + " has no guide");
      for (const field of sections) {
        assert.ok(
          typeof dict[id][field] === "string" && dict[id][field].trim().length >= 15,
          locale + ":" + id + "." + field + " missing"
        );
      }
      assert.ok(dict[id].steps.split("\n").length >= 8, locale + ":" + id + " needs detailed steps");
      assert.ok(dict[id].controls.split("\n").length >= 4, locale + ":" + id + " needs real controls");
      assert.ok(dict[id].states.split("\n").length >= 4, locale + ":" + id + " needs states");
      assert.ok(dict[id].fix.split("\n").length >= 3, locale + ":" + id + " needs troubleshooting");
      assert.ok(dict[id].checklist.split("\n").length >= 4, locale + ":" + id + " needs checklist");
      assert.ok(dict[id].scenario.trim().length >= 110, locale + ":" + id + " needs concrete scenario");
    }
    for (const field of [
      "title",
      "open",
      "intro",
      "find",
      "index",
      "back",
      "prepare",
      "controls",
      "states",
      "steps",
      "scenario",
      "check",
      "fix",
      "checklist",
      "warning",
      "empty",
      "related",
      "version"
    ]) {
      assert.ok(typeof dict[field] === "string" && dict[field].trim(), locale + ":" + field);
    }
  }
});

test("contextual guides navigate through the existing authenticated core view", () => {
  assert.match(core, /helpButton\.addEventListener\("click"/);
  assert.match(core, /url\.searchParams\.set\("coreTab", "guide"\)/);
  assert.match(core, /url\.searchParams\.set\("guide", current\)/);
  assert.match(core, /tabs\.length\) tabs\.push\(\["guide"/);
  assert.match(core, /const available = tabs\.filter\(\(\[tab\]\) => tab !== "guide"\)/);
  assert.match(help, /topics\.find\(\(\[id\]\) => id === requestedId\) \|\| topics\[0\]/);
  assert.match(help, /App\.navigate\(target\)/);
  assert.match(help, /url\.searchParams\.delete\("guide"\)/);
  assert.match(security, /guide: \["\/api\/admin\/assets\/js\/core-platform-guide\.js"\]/);
  assert.match(
    security,
    /await ctx\.loadScripts\(\["\/api\/admin\/assets\/js\/core-platform\.js", \.\.\.dependencies\]\)/
  );
});

test("guide content uses translation service and DOM text instead of HTML injection", () => {
  assert.ok(help.includes('App.t(["core_help", key].join("."))'));
  assert.match(help, /el\.textContent = text/);
  assert.doesNotMatch(help, /innerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/);
  assert.match(help, /const search = create\("input"/);
  for (const section of ["controls", "states", "scenario", "checklist"]) {
    assert.ok(help.includes('addSection("' + section + '"'), section + " must render");
  }
  assert.ok(help.includes('link.classList.toggle("d-none", !matched)'));
  assert.match(help, /t\(active\[0\] \+ "\.warning"\)/);
});
