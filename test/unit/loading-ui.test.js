const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("global page loader allows both skeleton shimmer and Metronic spinner", () => {
  const layout = read("views/themes/default/shared/page-loader.ejs");
  const css = read("public/css/custom.css");
  assert.match(layout, /page-loader show/);
  assert.match(layout, /app-skeleton-grid/);
  assert.match(layout, /app-loader-metronic/);
  assert.match(layout, /spinner-border/);
  assert.match(css, /@keyframes app-skeleton-shimmer/);
  assert.match(css, /prefers-reduced-motion/);
});

test("shared client exposes local skeleton and addon translation helpers", () => {
  const scripts = read("public/js/scripts.js");
  const addonPage = read("views/themes/default/addons/page.ejs");
  assert.match(scripts, /skeleton: \{ show: showSkeleton, hide: hideSkeleton \}/);
  assert.match(scripts, /function addonT\(/);
  assert.match(scripts, /180 - \(performance\.now\(\) - pageLoaderShownAt\)/);
  assert.doesNotMatch(addonPage, /data-addon-i18n-json/);
  assert.match(scripts, /App\.i18n\?\.addonMessages\(/);
});
