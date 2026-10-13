"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const base = path.resolve(__dirname, "../..");
const read = filename => fs.readFileSync(path.join(base, filename), "utf8");

test("M3.2 dashboard descriptions wrap instead of truncating long text", () => {
  const dashboard = read("public/js/mobile-dashboard.js");
  const css = read("public/css/mobile-shell.css");
  assert.match(dashboard, /item\.description, "text-muted fs-8 d-block mobile-addon-wrap"/);
  assert.doesNotMatch(dashboard, /item\.description, "text-muted fs-8 d-block text-truncate"/);
  assert.match(css, /\[data-mobile-addons-list\] \.mobile-addon-wrap/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /white-space: normal/);
  assert.match(css, /flex: 1 1 0/);
});

test("notification UI has no manual Load more button and accessible loading status", async () => {
  const template = await ejs.renderFile(path.join(base, "views/themes/default/header/notifications.ejs"), {
    t: key => key,
    systemData: { dynamicConfig: { site_name: "QuangIT", site_logo: "/logo.svg" } }
  });
  assert.doesNotMatch(template, /data-notification-more/);
  assert.match(template, /data-notification-loading/);
  assert.match(
    read("views/themes/default/container.ejs"),
    /\/js\/notifications\.js\?v=<%=String\(process\.env\.RELEASE_SHA/
  );
  assert.match(template, /notifications.loading_more/);
  assert.match(template, /aria-live="polite"/);
  assert.match(template, /data-notification-read-all/);
  assert.match(template, /data-push-toggle/);
  const langs = ["vi", "en"].map(lang => JSON.parse(read("locales/" + lang + ".json")).notifications.loading_more);
  assert.ok(langs.every(Boolean));
});

test("pagination is cursor-based and loads after 80% scroll without parallel or duplicate requests", () => {
  const source = read("public/js/notifications.js");
  assert.doesNotMatch(source, /data-notification-more/);
  assert.match(source, /list\.addEventListener\(/);
  assert.match(source, /"scroll"/);
  assert.match(source, /list\.scrollTop \/ remaining >= 0\.8/);
  assert.match(source, /nextCursor && !loading/);
  assert.match(source, /\{ passive: true \}/);
  assert.match(source, /append && !nextCursor/);
  assert.match(source, /if \(loading \|\| opening\.size/);
  assert.match(source, /encodeURIComponent\(nextCursor\)/);
  assert.match(source, /loadingMore\.hidden = false/);
  assert.match(source, /loadingMore\.hidden = true/);
  assert.match(source, /if \(!append\) list\.replaceChildren\(\)/);
  assert.match(source, /result\.items\.forEach\(render\)/);
  assert.match(source, /if \(started !== revision\) return/);
});
