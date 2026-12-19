"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { inspect, validate } = require("../../services/workflowStudio");
const edits = require("../../admin-assets/js/workflow-edits");
const { createService } = require("../../services/codeEditor");
const dir = path.join(__dirname, "../../.github/workflows");
const read = name => fs.readFileSync(path.join(dir, name), "utf8");
const sample =
  "name: CI\non:\n  push:\n    branches: [main]\njobs:\n  alpha:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo one\n      - run: echo two\n  beta:\n    needs: alpha\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo three\n";
test("five release workflows round-trip without re-emitting YAML", () => {
  for (const name of ["ci.yml", "full-ci.yml", "quangpro-lab-ci.yml", "deploy.yml", "portable-build-ghcr.yml"]) {
    const source = read(name);
    const model = inspect(source);
    assert.deepEqual(model.issues, [], name);
    assert.ok(model.jobs.length);
    assert.equal(edits.field(source, model, "name", model.fields.find(f => f.key === "name").value), source);
    assert.deepEqual(edits.diff(source, source).removed, []);
  }
});
test("isolated deployment timeout is a single scalar change with shared blocks intact", () => {
  const source = read("deploy.yml");
  const model = inspect(source),
    target = model.jobs.find(j => j.id === "deploy-isolated");
  assert.deepEqual(
    target.shared.map(item => item.prop),
    ["steps", "env"]
  );
  assert.deepEqual(target.shared[0].jobs, ["deploy", "deploy-isolated"]);
  const timeoutFor = job => job.fields.find(f => f.key === "timeout-minutes")?.value;
  const timeout = timeoutFor(target);
  assert.ok(Number.isInteger(timeout) && timeout > 0);
  const updatedTimeout = timeout === 30 ? 31 : 30;
  const output = edits.field(source, target, "timeout-minutes", String(updatedTimeout));
  const delta = edits.diff(source, output);
  assert.deepEqual(delta.removed, [`    timeout-minutes: ${timeout}`]);
  assert.deepEqual(delta.added, [`    timeout-minutes: ${updatedTimeout}`]);
  assert.ok(delta.line > target.line);
  const changed = edits.impact(source, model, output, inspect(output));
  assert.deepEqual(changed.jobs, ["deploy-isolated"]);
  assert.deepEqual(changed.shared, []);
  assert.deepEqual(changed.fields, ["timeout-minutes"]);
  for (const key of ["env", "steps"]) {
    const field = model.jobs[1].fields.find(f => f.key === key);
    const shared = source.slice(0, field.start) + source.slice(field.start).replace("\n", "\n      # sample\n");
    const impact = edits.impact(source, model, shared, inspect(shared));
    assert.deepEqual(impact.jobs, ["deploy", "deploy-isolated"]);
    assert.deepEqual(impact.shared, ["deploy, deploy-isolated"]);
  }
  assert.deepEqual(
    inspect(output).jobs.map(j => [j.id, timeoutFor(j)]),
    model.jobs.map(j => [j.id, j.id === target.id ? updatedTimeout : timeoutFor(j)])
  );
  assert.throws(() => edits.field(source, target, "steps", "[]"), /shared/);
  assert.deepEqual(inspect(output).issues, []);
});
test("edit spans preserve comments, expressions, CRLF and the YAML 1.2 on key", () => {
  const text = sample.replace("echo one", "echo '${{ github.sha }}' # retain").replace(/\n/g, "\r\n");
  const model = inspect(text);
  const updated = edits.field(text, model.jobs[1], "timeout-minutes", "45");
  assert.equal(updated, text.replace("    needs:", "    timeout-minutes: 45\r\n    needs:"));
  assert.equal(inspect(updated).triggers[0].event, "push");
  assert.deepEqual(inspect(updated).issues, []);
});
test("step moves and job edits keep dependencies valid and require explicit operations", () => {
  const model = inspect(sample);
  const [first, second] = model.jobs;
  assert.equal(
    edits.reorder(sample, first.steps, 0, 1),
    sample.replace("echo one", "echo tmp").replace("echo two", "echo one").replace("echo tmp", "echo two")
  );
  for (const act of ["copy", "add", "delete"]) assert.deepEqual(inspect(edits.step(sample, first, 0, act)).issues, []);
  assert.throws(() => edits.job(sample, model, first, "delete"), /dependency/);
  for (const act of ["rename", "add", "copy", "delete"])
    assert.deepEqual(inspect(edits.job(sample, model, second, act, "gamma")).issues, []);
  assert.deepEqual(
    inspect(edits.field(sample, second, "needs", "[alpha, beta]")).issues.map(i => i.code),
    ["cycle"]
  );
});
test("bad dependencies, duplicate keys, syntax, aliases, secret material and size fail validation", () => {
  for (const [content, code] of [
    [sample.replace("needs: alpha", "needs: missing"), "dependency"],
    [sample.replace("name:", "name: A\nname:"), "duplicate"],
    ["jobs: [", "syntax"],
    [sample.replace("echo one", "*absent"), "alias"],
    [sample + "\n# ghp_" + "a".repeat(36), "secret"],
    ["x".repeat(524289), "size"],
    [sample.replace("runs-on:", "timeout-minutes: -1\n    runs-on:"), "timeout"]
  ]) {
    assert.ok(
      inspect(content).issues.some(i => i.code === code),
      code
    );
    assert.throws(
      () => validate([{ path: ".github/workflows/test.yaml", base64: Buffer.from(content).toString("base64") }]),
      { i18nKey: "workflow_studio.invalid" }
    );
  }
  validate([
    { path: ".github/workflows/test.yml", base64: null },
    { path: "other.yaml", base64: "" }
  ]);
});
test("preview handles conditional jobs conservatively and never invokes shell steps", () => {
  const model = inspect(sample);
  assert.deepEqual(
    edits.simulate(model, "push", "main").map(j => j.status),
    ["expected", "unknown"]
  );
  assert.deepEqual(
    edits.simulate(model, "push", "other").map(j => j.status),
    ["skip", "skip"]
  );
  assert.deepEqual(
    edits.simulate(model, "pull_request", "main").map(j => j.status),
    ["skip", "skip"]
  );
  const ci = inspect(read("ci.yml"));
  assert.ok(ci.calls.includes("deploy.yml"));
  assert.ok(ci.calls.includes("assistant-ci.yml"));
  assert.ok(
    inspect(read("deploy.yml")).jobs[0].steps.some(step => step.scripts.includes("scripts/ci-production-gate.sh"))
  );
  assert.deepEqual(inspect(sample.replace("echo one", "node scripts/../bad.js")).jobs[0].steps[0].scripts, []);
});
test("numeric schedules respect time zones, special values stay unknown", () => {
  const now = Date.parse("2026-12-14T00:00:00Z");
  assert.equal(edits.schedule("5 7 * * 1-5", "Asia/Ho_Chi_Minh", now)[0], now + 5 * 60000);
  assert.deepEqual(
    edits.schedule("*/10 * * * *", "UTC", now),
    [10, 20, 30].map(m => now + m * 60000)
  );
  assert.deepEqual(edits.schedule("*/0 * * * *", "UTC", now), []);
  assert.deepEqual(edits.schedule("5 0 * * *", "Invalid/City", now), []);
  assert.deepEqual(edits.schedule("5 0 * * MON", "UTC", now), []);
});
test("Git snapshot, private drafts, history and concurrent local writes", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const editor = createService(root),
    owner = "a".repeat(24),
    other = "b".repeat(24),
    file = ".github/workflows/test.yaml",
    sha = "c".repeat(40);
  fs.mkdirSync(path.join(root, owner, ".github/workflows"), { recursive: true });
  fs.writeFileSync(path.join(root, owner, ".baseline.json"), JSON.stringify({ sha, hashes: {} }));
  fs.writeFileSync(path.join(root, owner, file), sample);
  assert.equal((await editor.workflowIndex(owner)).files[0].path, file);
  assert.deepEqual((await editor.workflowIndex(other)).files, []);
  const [row] = (await editor.workflowIndex(owner, { details: true })).files;
  assert.deepEqual(row.events, ["push"]);
  assert.deepEqual(row.runners, ["ubuntu-24.04"]);
  assert.equal(JSON.stringify(row).includes("echo one"), false);
  const original = await editor.read(owner, file);
  const input = { ...original, workflowBase: sha, content: sample.replace("echo one", "echo four") };
  await assert.rejects(editor.save(owner, { ...input, workflowBase: "d".repeat(40) }), { statusCode: 409 });
  await editor.save(owner, input);
  await assert.rejects(editor.save(owner, input), { statusCode: 409 });
  const history = await editor.history(owner, file);
  assert.equal((await editor.version(owner, file, history[0].id)).content, sample);
});
