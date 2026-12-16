"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createService, relative } = require("../../services/codeEditor");
const { collect } = require("../../services/codeEditorDiagnostics");
const owner = "a".repeat(24),
  other = "b".repeat(24),
  id = "1".repeat(24),
  sha = "c".repeat(40);
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "editor-problems-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const editor = createService(dir);
  const name = "bad.js",
    content = "const one=1;\nconst broken = ;\n";
  await editor.create(owner, { path: name });
  await editor.save(owner, { ...(await editor.read(owner, name)), content });
  await editor.create(owner, { path: "ok.js" });
  return { editor, name, content };
}
test("compiler diagnostics remove code frames, disallowed paths, duplicate and sensitive values", async t => {
  const { editor, name } = await fixture(t);
  const { report, log } = collect(relative);
  log("checks", {
    lines: [
      "bad.js:2:6: warning invalid name",
      "bad.js:2:6: warning invalid name",
      "a.ts(7,8): syntax issue",
      "::error file=../x.js,line=3,col=4::unsafe",
      "::error file=.env,line=1::unsafe",
      "error: token=my-private-value",
      "fail: Bearer private-token",
      "::warning file=good.js,line=9,col=4::test warning"
    ],
    truncated: true
  });
  assert.equal(report.truncated, true);
  assert.equal(report.invalid, 2);
  assert.equal(report.duplicates, 1);
  assert.equal(report.items[0].severity, "warning");
  assert.equal(report.items[1].column, 8);
  assert.doesNotMatch(JSON.stringify(report), /my-private-value|private-token|unsafe/);
  const draft = await editor.scanDraft(owner);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].path, name);
  assert.equal(draft.items[0].line, 2);
  assert.equal(draft.items[0].revision, (await editor.read(owner, name)).revision);
  assert.doesNotMatch(draft.items[0].message, /const broken/);
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(editor.scanDraft(owner, "", 0, cancel.signal), /search_cancelled/);
});
test("receipt and verified CI report locations refer only to the submitted image and become stale on edits", async t => {
  const { editor, name, content } = await fixture(t);
  const snapshot = { baseSha: sha, files: [{ path: name, base64: Buffer.from(content).toString("base64") }] };
  await editor.publication(
    owner,
    { id, result: { id, sha, baseSha: sha, files: [name], status: "failed" } },
    null,
    snapshot
  );
  const source = { repository: "fixtures/review", repositoryId: 7, generation: "c".repeat(64) };
  const ci = require("../../services/ciEconomy");
  const publisher = require("../../services/codeEditorPublish");
  t.mock.method(publisher, "log", async (_owner, phase) => ({
    lines: phase === "tests" ? ["bad.js:1:3: error assertion", "../bad.js:4:1: invalid"] : [],
    next: phase === "tests" ? 40 : null
  }));
  t.mock.method(ci, "runs", async () => ({
    ...source,
    runs: [
      { sha, conclusion: "failure" },
      { sha: "f".repeat(40), conclusion: "failure" }
    ]
  }));
  t.mock.method(ci, "assertCurrent", async () => {});
  const jobs = t.mock.method(ci, "jobs", async () => ({
    ...source,
    sha,
    jobs: [
      {
        conclusion: "failure",
        errors: ["compiler error", "cookie=do-not-output"],
        locations: [{ path: name, line: 2, column: 7 }]
      }
    ]
  }));
  const report = await editor.reportDiagnostics(owner, id, true);
  assert.equal(jobs.mock.calls.length, 1);
  assert.equal(report.invalid, 1);
  assert.equal(report.truncated, true);
  assert.equal(report.items.find(row => row.source === "ci").column, 7);
  assert.equal(report.items[0].stale, false);
  assert.doesNotMatch(JSON.stringify(report), /do-not-output/);
  await editor.save(owner, { ...(await editor.read(owner, name)), content: "const valid = true;" });
  assert.equal((await editor.reportDiagnostics(owner, id, false)).items[0].stale, true);
  assert.equal((await editor.checkedContent(owner, id, name)).content, content);
  await assert.rejects(editor.checkedContent(owner, id, "ok.js"), /checked_expired/);
  await assert.rejects(editor.checkedContent(other, id, name), /missing/);
  assert.ok(!(await editor.archive(owner)).includes("diagnostics"));
  jobs.mock.mockImplementation(async () => ({ ...source, sha: "d".repeat(40), jobs: [] }));
  assert.equal((await editor.reportDiagnostics(owner, id, true)).ciUnavailable, true);
  const time = Date.now();
  t.mock.method(Date, "now", () => time + 8 * 86400000);
  await assert.rejects(editor.checkedContent(owner, id, name), /checked_expired/);
});
