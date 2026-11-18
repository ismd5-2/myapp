const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../../views/themes/default/auth");

test("active auth pages link only to implemented destinations", () => {
  for (const name of ["login.ejs", "regsiter.ejs", "password-reset.ejs"]) {
    const source = fs.readFileSync(path.join(root, name), "utf8");
    for (const dead of [
      'href="#"',
      'href="/plans"',
      'href="/contact"',
      "/about-us",
      "/contact-us",
      "Your Social Campaigns",
      "site_email"
    ]) {
      assert.equal(source.includes(dead), false, name + ": " + dead);
    }
  }
});

test("implemented legal pages are linked from authentication", () => {
  const routes = fs.readFileSync(path.resolve(root, "../../../../routers/pages.js"), "utf8");
  assert.match(routes, /router\.get\(\s*"\/terms",\s*page\("legal\/terms"/);
  assert.match(routes, /router\.get\(\s*"\/privacy",\s*page\("legal\/privacy"/);
  for (const name of ["login.ejs", "regsiter.ejs", "password-reset.ejs"]) {
    assert.match(fs.readFileSync(path.join(root, name), "utf8"), /include\("\.\.\/footer\/legal-links"\)/);
  }
});

test("language choices navigate directly through the language route", () => {
  for (const name of ["login.ejs", "regsiter.ejs"]) {
    const source = fs.readFileSync(path.join(root, name), "utf8");
    assert.match(source, /include\("\.\.\/footer\/language"\)/);
    const menu = fs.readFileSync(path.join(root, "../footer/language.ejs"), "utf8");
    assert.match(
      menu,
      /href="\/change-language\?lang=<%=encodeURIComponent\(item\.code\)%>&redirect=<%=encodeURIComponent\(/
    );
    assert.match(menu, /typeof currentPath !== 'undefined'/);
    assert.match(menu, /disable-smooth/);
    assert.doesNotMatch(source, /javascript:void\(0\)/);
  }
});
