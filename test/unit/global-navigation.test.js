"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

test("all first-party internal link transitions use one delegated AJAX navigator", () => {
  const src = read("public/js/scripts.js");
  assert.match(src, /function canLoadPage\(value\)/);
  assert.match(src, /function navigate\(value, options = \{\}\)/);
  assert.match(src, /document\.addEventListener\("click", event => \{/);
  assert.match(src, /navigate\(url\.href\)\.catch/);
  assert.match(src, /window\.addEventListener\("popstate"/);
  assert.match(src, /navigate\(location\.href, \{ push: false \}\)/);
  assert.match(src, /loadPage,\s*navigate,\s*canLoadPage/);
  assert.match(src, /event\.defaultPrevented \|\|/);
  assert.match(src, /event\.button !== 0/);
  for (const token of ["event.metaKey", "event.ctrlKey", "event.shiftKey", "event.altKey"])
    assert.ok(src.includes(token), token);
});

test("hard-navigation exclusions protect auth, API, file download, share redirects, localization and assets", () => {
  const src = read("public/js/scripts.js");
  for (const path of ["/auth/", "/api/", "/change-language", "/download/", "/share/url/", "/js/", "/css/"]) {
    assert.ok(src.includes('"' + path + '"'), path);
  }
  assert.match(src, /link\.hasAttribute\("download"\)/);
  assert.match(src, /link\.hasAttribute\("data-native-navigation"\)/);
  assert.match(src, /link\.classList\.contains\("disable-smooth"\)/);
  assert.match(src, /url\.origin !== location\.origin/);
  assert.match(src, /response\.redirected/);
  assert.match(src, /!response\.ok/);
  assert.match(src, /!type\.includes\("text\/html"\)/);
  assert.match(src, /location\.assign\(response\.redirected \? response\.url : next\.href\)/);
});

test("history and async lifecycle only hydrate active route, preserve fragment and title", () => {
  const src = read("public/js/scripts.js");
  assert.match(src, /current\.pathname \+ current\.search === path/);
  assert.match(src, /history\.pushState\(\{ url: href \}, "", href\)/);
  assert.match(src, /history\.replaceState\(\{ url: href \}, "", href\)/);
  assert.match(src, /pageFetchController\?\.abort\(\)/);
  assert.match(src, /signal: controller\.signal/);
  assert.match(src, /await hydratePage\(target, href, \(\) => !controller\.signal\.aborted/);
  assert.match(src, /if \(!isCurrent\(\)\) return;/);
  assert.match(src, /scrollToFragment\(next\.hash\)/);
  assert.match(src, /document\.title = decodeURIComponent\(pageTitle\)/);
  const server = read("services/view.js");
  assert.match(server, /res\.set\("X-App-Page-Title", encodeURIComponent\(resolvedTitle/);
  assert.match(server, /res\.set\("X-App-Page-Title", encodeURIComponent\(data\.title/);
});

test("JS-rendered actions use App.navigate; security/identity transitions stay full-document", () => {
  assert.match(read("public/js/notifications.js"), /await App\.navigate\(path\)/);
  assert.match(read("public/js/core-platform.js"), /App\.navigate\(url\)\.catch/);
  const app = read("public/js/scripts.js");
  assert.match(app, /location\.replace\("\/auth\/login"\)/);
  assert.match(app, /location\.assign\(target\)/); // language/cookie switch
  assert.match(read("public/js/profile-settings-2.js"), /location\.reload\(\)/); // 2FA refresh
  assert.match(read("views/themes/default/container.ejs"), /\/js\/scripts\.js\?v=<%=String\(process\.env\.RELEASE_SHA/);
});
