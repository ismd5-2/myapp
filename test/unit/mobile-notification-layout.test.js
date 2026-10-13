"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.join(__dirname, "../..");

test("push notification controls are above status and list, only once", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/header/notifications.ejs"), {
    t: key => key,
    systemData: { dynamicConfig: { site_name: "QuangIT", site_logo: "/logo.png" } }
  });
  const positions = [
    "data-notification-read-all",
    "data-push-toggle",
    "data-notification-status",
    "data-notification-list"
  ].map(key => html.indexOf(key));
  assert.ok(
    positions.every(n => n >= 0),
    positions.join(",")
  );
  assert.deepEqual(
    positions,
    positions.slice().sort((a, b) => a - b)
  );
  assert.equal((html.match(/data-push-toggle/g) || []).length, 1);
  assert.equal((html.match(/data-push-status/g) || []).length, 1);
  assert.match(html, /notification-toolbar-actions/);
  assert.match(html, /data-push-label-short/);
  assert.match(html, /data-push-label-full/);
  assert.doesNotMatch(html, /data-notification-more/);
  const js = fs.readFileSync(path.join(root, "public/js/notifications.js"), "utf8");
  assert.match(js, /toggle.setAttribute\("aria-label", full\)/);
  assert.match(js, /notifications.push_short_enable/);
  assert.match(js, /notifications.push_short_disable/);
  for (const lang of ["vi", "en"]) {
    const config = JSON.parse(fs.readFileSync(path.join(root, "locales/" + lang + ".json"), "utf8")).notifications;
    assert.ok(config.push_short_enable && config.push_short_disable);
  }
});

test("mobile navigation highlights only the active route, never the focused notification tab", () => {
  const css = fs.readFileSync(path.join(root, "public/css/mobile-shell.css"), "utf8");
  const js = fs.readFileSync(path.join(root, "public/js/mobile-shell.js"), "utf8");
  assert.doesNotMatch(css, /\.mobile-shell-tab:hover,\s*\.mobile-shell-tab:focus-visible\s*\{/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.match(css, /\.mobile-shell-tab:not\(\.active\):not\(\[aria-current="page"\]\):hover/);
  assert.match(js, /activeLink \|\| notificationTab/);
  assert.match(js, /getAttribute\("aria-current"\) === "page"/);
});
