"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const read = target => fs.readFileSync(path.join(root, target), "utf8");
const vi = JSON.parse(read("locales/vi.json")).core_help;
const en = JSON.parse(read("locales/en.json")).core_help;
const core = read("public/js/core-platform.js");
const help = read("public/js/core-platform-guide.js");
const security = read("public/js/admin/security.js");
const tabIds = [
  "assistant",
  "permissions",
  "credentials",
  "loadbalancer",
  "transfer",
  "trash",
  "api",
  "webhooks",
  "jobs",
  "modules",
  "cache",
  "database",
  "repair",
  "storage",
  "retention",
  "migrations",
  "features",
  "incidents"
];
const sections = ["summary", "prepare", "steps", "check", "fix", "warning"];

test("all advanced-system tabs have complete Vietnamese and English A-Z help", () => {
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
      assert.ok(dict[id].steps.split("\n").length >= 3, locale + ":" + id + " needs concrete steps");
    }
    for (const field of [
      "title",
      "open",
      "intro",
      "find",
      "index",
      "back",
      "prepare",
      "steps",
      "check",
      "fix",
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
  assert.match(security, /await ctx\.loadScript\("\/js\/core-platform-guide\.js"\)/);
});

test("guide content uses translation service and DOM text instead of HTML injection", () => {
  assert.match(help, /App\\.t\\(\\["core_help", key\\]\\.join\\("\\."\\)\\)/);
  assert.match(help, /el\.textContent = text/);
  assert.doesNotMatch(help, /innerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/);
  assert.match(help, /const search = create\("input"/);
  assert.match(help, /t\(active\[0\] \+ "\.warning"\)/);
});
