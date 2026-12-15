"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24);
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-search-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const editor = createService(dir);
  for (const name of ["src", "src/doc", "elsewhere"]) await editor.create(owner, { path: name, directory: true });
  const name = "src/one.js",
    value = "🌙 Brand BRAND brand brand.example BrandNew xbrand Brand_2 Brandệ";
  for (const [file, text] of Object.entries({
    [name]: value,
    "src/two.ts": "let brand = 1;",
    "src/doc/old.md": "brand",
    "elsewhere/skip.js": "brand"
  })) {
    await editor.create(owner, { path: file });
    await editor.save(owner, { ...(await editor.read(owner, file)), content: text });
  }
  await editor.upload(owner, { path: "src/logo", base64: "AA==" });
  return { editor, name, value };
}
test("RE2 filters saved entries and recomputes individual approvals against UTF-16 offsets, preserving literal replacements", async t => {
  const { editor, name, value } = await setup(t);
  const options = { word: true, regex: true, folder: "src/", exclude: "**/*.md, tests" };
  const query = "br[aA]nd";
  const result = await editor.search(owner, query, "content", options);
  assert.equal(result.fileCount, 2);
  assert.deepEqual(result.reasons, { excluded: 1, binary: 1, large: 0 });
  assert.equal(result.matches.length, 5);
  assert.equal(result.matches[0].column, 4);
  const selected = result.matches.slice(0, 3).map(hit => hit.token);
  const body = { ...options, q: query, replacement: "$1", selected };
  const plan = await editor.previewReplacement(owner, body);
  assert.equal(plan.count, 3);
  assert.equal(plan.files.length, 1);
  await editor.commitBatch(owner, plan.id);
  assert.equal((await editor.read(owner, name)).content, value.replace("Brand BRAND brand", "$1 $1 $1"));
  assert.equal((await editor.read(owner, "src/two.ts")).content, "let brand = 1;");
  await assert.rejects(editor.previewReplacement(owner, body), /conflict/);
  await editor.commitBatch(owner, plan.id, true);
  assert.equal((await editor.read(owner, name)).content, value);
  await assert.rejects(editor.previewReplacement(owner, { ...body, selected: [selected[0], selected[0]] }), /conflict/);
  await assert.rejects(editor.previewReplacement(owner, { ...body, word: false }), /conflict/);
  const simple = await editor.search(owner, "brand", "content", { ...options, regex: false });
  assert.deepEqual(
    simple.matches.map(h => h.column),
    result.matches.map(h => h.column)
  );
  const astral = await editor.search(owner, "🌙|Brand", "content", { ...options, word: false });
  assert.deepEqual(
    astral.matches.slice(0, 2).map(m => [m.start, m.end]),
    [
      [0, 2],
      [3, 8]
    ]
  );
});
test("empty, malformed or interrupted scans cannot prepare a batch", async t => {
  const { editor, name, value } = await setup(t);
  for (const [q, message] of [
    ["(", /regex_invalid/],
    ["a*", /regex_empty/],
    ["\\b", /regex_empty/],
    ["^", /regex_empty/]
  ]) {
    await assert.rejects(editor.previewReplacement(owner, { regex: true, q, replacement: "x" }), message);
  }
  await assert.rejects(editor.search(owner, "x", "content", { folder: "../elsewhere" }), /invalid_path/);
  await assert.rejects(editor.search(owner, "x", "content", { exclude: "../etc" }), /invalid_path/);
  const control = new AbortController();
  const scan = editor.previewReplacement(owner, { regex: true, q: "(br+)+and", replacement: "x" }, control.signal);
  setImmediate(() => control.abort());
  await assert.rejects(scan, /search_cancelled/);
  assert.equal((await editor.read(owner, name)).content, value);
  assert.equal((await editor.batchStatus(owner)).id, undefined);
});
