"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const diagnostic = require("../../scripts/ci-diagnostics");
const script = path.resolve(__dirname, "../../scripts/ci-diagnostics.js");

test("CI diagnostics retain named early and nested TAP failures with assertions and source locations", () => {
  const parser = diagnostic.capture({ env: {} });
  const failed =
    [
      "    # Subtest: rejects invalid session",
      "    not ok 4 - rejects invalid session",
      "      ---",
      "      location: '" + path.resolve(__dirname, "login.test.js") + ":184:1'",
      "      error: |-",
      "        Expected HTTP 401; received HTTP 500",
      "      actual: 500",
      "      expected: 401",
      "      ...",
      "not ok 1 - authentication",
      "  ---",
      "  failureType: 'subtestsFailed'",
      "  error: '1 subtest failed'",
      "  ..."
    ].join("\n") + "\n";
  parser.feed(Buffer.from(failed).subarray(0, 23));
  parser.feed(Buffer.from(failed).subarray(23));
  for (let i = 0; i < 2000; i++) parser.feed("ok " + i + " - unrelated success\n");
  parser.feed("# fail 4\n");
  const result = parser.finish();
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].title, "rejects invalid session");
  assert.match(result.failures[0].text, /Expected HTTP 401; received HTTP 500/);
  assert.match(result.failures[0].text, /actual: 500/);
  let output = "";
  diagnostic.report(result, { label: "Unit checks", env: {}, output: { write: text => (output += text) } });
  assert.match(output, /,file=test\/unit\/login.test.js,line=184/);
  assert.match(output, /rejects invalid session/);
});

test("CI annotations redact credentials, escaped secrets and multiline private keys and bound diagnostic output", () => {
  const parser = diagnostic.capture({ env: { DATABASE_PASSWORD: "fixture-private-value" } });
  parser.feed(
    "not ok 1 - request failed\n  ---\n  error: fixture-private-value\n" +
      "  expected: https://user:password@example.invalid/path\n" +
      "  actual: Bearer fixture-bearer-value\n  password: 'fixture value with spaces'\n" +
      "-----BEGIN PRIVATE KEY-----\nfixture-pem-body\n-----END PRIVATE KEY-----\n  ...\n"
  );
  for (let index = 2; index <= 40; index++)
    parser.feed("not ok " + index + " - fixture\n  error: " + "x".repeat(20000) + "\n  ...\n");
  const result = parser.finish();
  assert.equal(result.failures.length, 8);
  const all = JSON.stringify(result);
  assert.doesNotMatch(
    all,
    /fixture-private-value|user:password|fixture-bearer-value|fixture value|with spaces|fixture-pem-body/
  );
  assert.ok(all.length < 40000);
  let output = "";
  diagnostic.report(result, {
    label: "A,B%\n::notice::injected",
    env: {},
    output: { write: text => (output += text) }
  });
  assert.equal(output.split("\n").filter(Boolean).length, 8);
  assert.match(output, /A%2CB%25%0A%3A%3Anotice/);
});

test("CI diagnostics identify non-TAP setup failures and summary rendering keeps log text inert", t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ci-diagnostic-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const parser = diagnostic.capture({ env: {} });
  parser.feed(
    "==> Install dependencies\nnpm error code EACCES\nnpm error Cannot write cache\n<script>alert(1)</script>\n"
  );
  const result = parser.finish();
  assert.equal(result.failures.length, 0);
  assert.match(result.fallback, /Cannot write cache/);
  const summary = path.join(folder, "summary.md");
  diagnostic.report(result, {
    label: "Dependency installation",
    code: 13,
    env: { GITHUB_STEP_SUMMARY: summary },
    output: { write() {} }
  });
  const text = fs.readFileSync(summary, "utf8");
  assert.match(text, /Exit code: 13/);
  assert.match(text, /Install dependencies/);
  assert.doesNotMatch(text, /<script>/);
  assert.match(text, /&lt;script&gt;/);
});

test("CI command wrapper preserves successful and failed exit codes and missing executable errors", () => {
  const run = (source, extra = []) =>
    spawnSync(process.execPath, [script, "--label", "Fixture", "--", process.execPath, "-e", source, ...extra], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_STEP_SUMMARY: "" },
      timeout: 5000
    });
  const success = run('console.log("ok 1 - passed")');
  assert.equal(success.status, 0);
  assert.doesNotMatch(success.stdout, /::error/);
  const failure = run(
    'console.log("not ok 1 - rejects stale commit\\n  error: Expected current SHA\\n  ..."); process.exitCode = 7'
  );
  assert.equal(failure.status, 7);
  assert.match(failure.stdout, /::error title=Fixture/);
  assert.match(failure.stdout, /Expected current SHA/);
  const missing = spawnSync(
    process.execPath,
    [script, "--label", "Missing tool", "--", "quangit-missing-fixture-executable"],
    {
      encoding: "utf8",
      env: { ...process.env, GITHUB_STEP_SUMMARY: "" },
      timeout: 5000
    }
  );
  assert.equal(missing.status, 127);
  assert.match(missing.stdout, /ENOENT/);
});

test(
  "CI wrapper forwards cancellation and cannot turn a handled SIGTERM into success",
  { skip: process.platform === "win32" },
  async t => {
    const source =
      'process.on("SIGTERM", () => { console.log("child-stopped"); process.exit(0); }); console.log("child-ready"); setInterval(() => {}, 1000);';
    const child = spawn(process.execPath, [script, "--label", "Cancellation", "--", process.execPath, "-e", source], {
      env: { ...process.env, GITHUB_STEP_SUMMARY: "" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    t.after(() => clearTimeout(timer));
    let output = "";
    let sent = false;
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (!sent && output.includes("child-ready")) {
        sent = true;
        child.kill("SIGTERM");
      }
    });
    const code = await new Promise(resolve => child.once("exit", resolve));
    assert.equal(code, 143);
    assert.match(output, /child-stopped/);
  }
);
