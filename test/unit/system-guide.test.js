"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const source = filename => fs.readFileSync(path.join(root, filename), "utf8");
const vi = JSON.parse(source("locales/vi.json")).system_guide;
const en = JSON.parse(source("locales/en.json")).system_guide;
const admin = source("public/js/admin.js");
const systemSource = source("public/js/admin/system.js");
const guide = source("public/js/system-guide.js");
const fields = ["purpose", "prerequisites", "controls", "steps", "scenario", "verification", "errors", "safety"];
const expected = [
  "defense",
  "tasks",
  "docker",
  "updates",
  "mobileApp",
  "health",
  "capacity",
  "release-smoke",
  "operations",
  "logs",
  "audit",
  "emails",
  "outbox",
  "ssh",
  "backups",
  "cron"
];

test("all 16 current system tabs have complete detailed vi/en guides", () => {
  const group = admin.match(/system:\s*\{\s*tabs:\s*\[([\s\S]*?)\]\s*\}/);
  assert.ok(group, "system tabs must be discoverable");
  const actual = [...group[1].matchAll(/\["([^"]+)",/g)].map(match => match[1]);
  assert.deepEqual(
    actual.filter(name => name !== "systemGuide"),
    expected
  );
  assert.equal(actual.filter(name => name === "systemGuide").length, 1);
  for (const [language, dictionary] of Object.entries({ vi, en })) {
    for (const id of actual.filter(name => name !== "systemGuide")) {
      assert.ok(dictionary[id], language + ": missing guide " + id);
      for (const field of fields) {
        const value = dictionary[id][field];
        assert.ok(typeof value === "string" && value.trim().length > 35, language + ":" + id + "." + field);
      }
      assert.ok(dictionary[id].steps.split("\n").length >= 6, language + ":" + id + " needs >=6 steps");
      assert.ok(dictionary[id].controls.split("\n").length >= 3, language + ":" + id + " needs control glossary");
      assert.ok(dictionary[id].errors.split("\n").length >= 3, language + ":" + id + " needs troubleshooting");
    }
    for (const key of [
      "title",
      "open",
      "intro",
      "visibility_note",
      "go_to_feature",
      "topics",
      "search",
      "no_results",
      "no_permission",
      "status_note",
      ...fields
    ]) {
      assert.ok(typeof dictionary[key] === "string" && dictionary[key].trim(), language + ":" + key);
    }
  }
});

test("guide is attached to all permitted system views without widening grants", () => {
  assert.match(admin, /systemGuide:\s*"system"/);
  assert.match(admin, /\["systemGuide", App\.t\("system_guide\.title"\)\]/);
  assert.match(admin, /id === "systemGuide"/);
  assert.match(admin, /key !== "systemGuide" && canView\(key\)/);
  assert.match(admin, /id === "ssh"\s*\? allowedGrants\.includes\("\*"\)/);
  assert.match(admin, /parentTab\(viewId\) === "system" && viewId !== "systemGuide"/);
  assert.match(admin, /App\.t\("system_guide\.open"\)/);
  assert.match(admin, /App\.navigate\(guideLink\.href\)/);
  assert.match(systemSource, /systemGuide: async \(\) =>/);
  assert.match(systemSource, /loadScript\("\/js\/system-guide\.js"\)/);
});

test("read-only guide uses scoped topics and safe AJAX navigation", () => {
  assert.match(guide, /const topics = permittedTopics \|\| \[\]/);
  assert.match(guide, /topics\.find\(\(\[id\]\) => id === requestedId\) \|\| topics\[0\]/);
  assert.match(guide, /target\.searchParams\.set\("tab", openGuide \? "systemGuide" : id\)/);
  assert.match(guide, /target\.searchParams\.delete\("guide"\)/);
  assert.match(guide, /App\.navigate\(link\.href\)/);
  assert.match(guide, /result\.textContent = text/);
  assert.doesNotMatch(guide, /innerHTML|insertAdjacentHTML|fetch\(|App\.request\(/);
});

test("guide uses managed localization and Metronic components", () => {
  assert.match(guide, /App\.t\(\["system_guide", key\]\.join\("\."\)\)/);
  assert.match(guide, /card card-flush border/);
  assert.match(guide, /nav nav-pills/);
  assert.match(guide, /alert alert-light-warning/);
});
