const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("page loader starts hidden and is an opaque fixed overlay", () => {
  const container = read("views/themes/default/container.ejs");
  const css = read("public/css/custom.css");

  assert.match(container, /class="page-loader flex-column" style="display:none" aria-hidden="true"/);
  assert.match(css, /\.page-loader\s*\{/);
  assert.match(css, /position:\s*fixed\s*!important/);
  assert.match(css, /inset:\s*0\s*!important/);
  assert.match(css, /background:\s*var\(--bs-body-bg,\s*#fff\)/);
  assert.match(css, /\.page-loader\.show/);
});

test("AJAX navigation delays the loader and waits for a paint after hydration", () => {
  const scripts = read("public/js/scripts.js");
  new vm.Script(scripts);

  assert.match(scripts, /function schedulePageLoader\(delay = 120\)/);
  assert.match(scripts, /const loaderToken = schedulePageLoader\(\)/);
  assert.match(scripts, /loaderToken !== ajaxLoadToken/);
  assert.match(scripts, /await hydratePage\(target, url\)/);
  assert.match(scripts, /await nextPaint\(\)/);
  assert.match(scripts, /hidePageLoader\(loaderToken\)/);
  assert.doesNotMatch(scripts, /async function loadPage\(url, push = true\) \{\s*showPageLoader\(\)/);
});
