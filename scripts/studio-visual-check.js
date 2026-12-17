"use strict";
const assert = require("node:assert/strict");
const { compare } = require("../services/studioVisualCheck");
async function verify() {
  const document = (css = "", extra = "") =>
    '<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:white;color:#111}main{padding:12px}button{padding:4px;background:#235072;color:white}' +
    css +
    "</style></head><body><main><h1>Studio</h1><button>Tiếng Việt</button>" +
    extra +
    "</main></body></html>";
  const same = document(),
    params = { width: 390, lang: "vi", theme: "light", slug: "", viewer: "guest", revision: 1 };
  const run = html => compare([same, html], params, [[], []]);
  const a = await run(same),
    b = await run(same);
  assert.equal(a.changedPixels, 0);
  assert.equal(b.changedPixels, 0);
  assert.equal(a.published.hash, b.published.hash);
  assert.equal(a.draft.hash, b.draft.hash);
  assert.equal(a.complete, true);
  const padded = await run(document("main{padding:40px}"));
  const hidden = await run(document("button{display:none}"));
  assert.ok(padded.changedPixels > 0 && hidden.changedPixels > 0);
  assert.ok(padded.regions > 0 && hidden.regions > 0);
  assert.equal(padded.published.hash, a.published.hash);
  const partial = await run(
    document(
      "main{width:720px;color:#eee}",
      '<a href="#absent">Missing</a><img src="/media/not-on-disk-fixture.png"><img src="https://example.invalid/not-loaded.png"><script>document.body.remove()</script>'
    )
  );
  assert.equal(partial.complete, false);
  assert.ok(partial.draft.issues.images >= 2 && partial.draft.issues.links >= 1);
  assert.ok(partial.draft.issues.overflow && partial.draft.issues.contrast > 0);
  return {
    unchanged: [a.changedPixels, b.changedPixels],
    padding: padded.changedPixels,
    hidden: hidden.changedPixels,
    partial: partial.draft.issues
  };
}
module.exports = { verify };
if (require.main === module)
  verify()
    .then(console.log)
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
