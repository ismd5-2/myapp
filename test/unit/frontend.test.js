const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..", "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("legacy frontend is canonical and new frontend tree is absent", () => {
  assert.equal(fs.existsSync(path.join(root, "views/themes/default/container.ejs")), true);
  for (const oldNewTree of ["views/layouts", "views/pages", "views/sections", "views/legacy", "public/assets/js"]) {
    assert.equal(fs.existsSync(path.join(root, oldNewTree)), false, oldNewTree);
  }
});

test("legacy scripts path is adapted to current API security", () => {
  const source = read("public/js/scripts.js").toLowerCase();
  assert.match(source, /window\.app/);
  assert.match(source, /x-csrf-token/);
  assert.match(source, /\/api\/auth\/login/);
  assert.match(source, /link\.hasattribute\("download"\)/);
  assert.match(source, /!\["http:", "https:"\]\.includes\(url\.protocol\)/);
  for (const term of ["jsencrypt", "cryptojs", "/api/v1/techcombank", 'localstorage.setitem("authorization']) {
    assert.equal(source.includes(term), false, term);
  }
});
