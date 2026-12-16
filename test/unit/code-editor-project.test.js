"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createService, MAX_FILE } = require("../../services/codeEditor");
const owner = "2".repeat(24);
async function sample(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "editor-project-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const editor = createService(root);
  const save = async (name, content) => editor.save(owner, { ...(await editor.read(owner, name)), content });
  const add = async (name, content) => {
    await editor.create(owner, { path: name });
    return save(name, content);
  };
  const fn = "export function compute(n: number){ return n*2; }\r\n";
  const user =
    'import { compute } from "./calc";\r\n// compute()\r\nconst label = "compute";\r\nfunction other(compute){return compute;}\r\ncompute(7);\r\n';
  await add("calc.ts", fn);
  for (const file of ["one.ts", "two.js", "three.tsx"]) await add(file, user);
  const revision = (await editor.read(owner, "one.ts")).revision;
  const pos = { path: "one.ts", line: 5, column: 2, revision };
  const rename = () => editor.previewRename(owner, { ...pos, next: "doubleValue" });
  return { editor, fn, user, root, add, save, pos, rename };
}
test("isolated TypeScript host locates definitions, completions, references and renames across closed TS/JS/TSX modules", async t => {
  const { editor, rename, fn, user, pos } = await sample(t);
  const find = action => editor.projectLookup(owner, { ...pos, action });
  const result = await find("definition");
  assert.equal(result.partial, false);
  assert.deepEqual(
    result.items.map(i => [i.path, i.line, i.column]),
    [["calc.ts", 1, 17]]
  );
  assert.ok(result.heap > 0 && result.elapsed >= 0);
  assert.equal((await find("references")).total, 7);
  const suggestions = await find("suggest");
  assert.ok(suggestions.items.some(i => i.name === "compute"));
  const plan = await rename();
  assert.equal(plan.files.length, 4);
  assert.equal(plan.count, 7);
  assert.equal((await editor.read(owner, "calc.ts")).content, fn);
  await editor.commitBatch(owner, plan.id);
  assert.equal((await editor.read(owner, "calc.ts")).content, fn.replace("compute", "doubleValue"));
  for (const name of ["one.ts", "two.js", "three.tsx"]) {
    assert.equal(
      (await editor.read(owner, name)).content,
      user.replace("{ compute }", "{ doubleValue }").replace("compute(7)", "doubleValue(7)")
    );
  }
  await editor.commitBatch(owner, plan.id, true);
  assert.equal((await editor.read(owner, "two.js")).content, user);
});
test("detect an unreviewed new dependency at apply time, invalidate a moved module and never fall back to disk", async t => {
  const { editor, rename, add, pos } = await sample(t);
  const plan = await rename();
  await add("four.ts", 'import {compute} from "./calc"; compute(666);');
  await assert.rejects(editor.commitBatch(owner, plan.id), /conflict/);
  await editor.move(owner, { path: "calc.ts", to: "moved.ts" });
  const result = await editor.projectLookup(owner, { ...pos, action: "definition" });
  assert.equal(result.partial, true);
  assert.equal(result.diagnostics[0].message, "TS2307");
  assert.deepEqual(result.items, []);
  await assert.rejects(rename(), /project_partial/);
});
test("deny stale positions, cancelled jobs, syntax gaps, bad names and files beyond the project budget", async t => {
  const { editor, rename, root, add, pos } = await sample(t);
  await assert.rejects(
    editor.projectLookup(owner, { ...pos, action: "references", revision: "0".repeat(64) }),
    /conflict/
  );
  const control = new AbortController();
  const pending = editor.projectLookup(owner, { ...pos, action: "references" }, control.signal);
  setTimeout(() => control.abort(), 45);
  await assert.rejects(pending, /project_cancelled/);
  await assert.rejects(editor.previewRename(owner, { ...pos, next: "a; b" }), /project_name/);
  await assert.rejects(editor.previewRename(owner, { ...pos, next: "label" }), /project_symbol/);
  await add("broken.ts", "const value = ;");
  await assert.rejects(rename(), /project_partial/);
  await fs.writeFile(path.join(root, owner, "broken.ts"), "a".repeat(MAX_FILE + 1));
  await assert.rejects(rename(), /project_partial/);
  assert.equal((await editor.projectLookup(owner, { ...pos, action: "definition" })).partial, true);
});
test("unsupported compiler path mappings block cross-file changes, even after preparing a rename", async t => {
  const { editor, rename, add } = await sample(t);
  const plan = await rename();
  await add("tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "alias/*": ["./*"] } } }));
  await assert.rejects(editor.commitBatch(owner, plan.id), /conflict/);
  await assert.rejects(rename(), /project_partial/);
});
