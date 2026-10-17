"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

test("user confirmation includes three Android positional string placeholders in both locales", () => {
  const dollar = String.fromCharCode(36);
  const ids = [1, 2, 3].map(n => "%" + n + dollar + "s");
  for (const locale of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + locale + "/strings.xml");
    const match = xml.match(/<string name="admin_user_confirm_help">([^<]+)<\/string>/);
    assert.ok(match, "missing confirmation string: " + locale);
    for (const id of ids) assert.ok(match[1].includes(id), locale + " missing " + id);
  }
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  assert.match(ui, /admin_user_confirm_help,\s*selected\.name, editedName\.trim\(\), editedStatus/);
});
