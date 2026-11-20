const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("page loader supports Metronic and skeleton effects with progressive hide", () => {
  const container = read("views/themes/default/container.ejs");
  const css = read("public/css/custom.css");
  const loader = read("views/themes/default/shared/page-loader.ejs");

  assert.match(loader, /class="page-loader show" aria-hidden="false"/);
  assert.match(loader, /app-skeleton-page/);
  assert.match(loader, /app-skeleton-grid/);
  assert.match(loader, /app-loader-metronic/);
  assert.match(container, /data-page-loader-mode/);
  assert.match(loader, /spinner-border/);
  assert.match(css, /\.page-loader\s*\{/);
  assert.match(css, /position:\s*fixed\s*!important/);
  assert.match(css, /inset:\s*0\s*!important/);
  assert.match(css, /background:\s*var\(--bs-body-bg,\s*#fff\)/);
  assert.match(css, /\.page-loader\.show/);
  assert.match(css, /@keyframes app-skeleton-shimmer/);
});

test("AJAX navigation delays the loader and waits for a paint after hydration", () => {
  const scripts = read("public/js/scripts.js");
  new vm.Script(scripts);

  assert.match(scripts, /function schedulePageLoader\(delay = 120\)/);
  assert.match(scripts, /const loaderToken = schedulePageLoader\(\)/);
  assert.match(scripts, /loaderToken !== ajaxLoadToken/);
  assert.match(scripts, /const hydration = hydratePage\(\s*target,\s*href,/);
  assert.match(scripts, /await hydration;/);
  assert.match(scripts, /await nextPaint\(\)/);
  assert.match(scripts, /hidePageLoader\(loaderToken\)/);
  assert.match(scripts, /showPageLoader\(true\)/);
  assert.match(scripts, /loader\.classList\.toggle\("app-route-loader", route\)/);
  assert.match(read("public/css/custom.css"), /\.page-loader\.app-route-loader/);
  assert.doesNotMatch(scripts, /async function loadPage\(url, push = true\) \{\s*showPageLoader\(\)/);
});
