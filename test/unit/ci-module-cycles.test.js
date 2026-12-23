"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { check, imports, source } = require("../../scripts/ci-module-cycles");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "module-graph-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "local@example.invalid");
  git("config", "user.name", "Fixture");
  function commit(changes) {
    for (const [name, code] of Object.entries(changes)) {
      const full = path.join(dir, name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (code === null) fs.rmSync(full);
      else fs.writeFileSync(full, code);
    }
    git("add", ".");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  }
  return { dir, git, commit };
}

test("the CLI blocks a new CommonJS cycle with a path and line, without evaluating source", t => {
  const { dir, commit } = fixture(t);
  const base = commit({
    "services/a.js": 'throw Error("must not run"); const b = require("./b");',
    "services/b/index.js": 'module.exports = require("../../models/c.js");',
    "models/c.js": "module.exports = 1;"
  });
  const head = commit({ "models/c.js": '\nconst {run} = require("../services/a");' });
  fs.writeFileSync(path.join(dir, "models/c.js"), "");
  const run = (a, b) =>
    spawnSync(process.execPath, [require.resolve("../../scripts/ci-module-cycles"), a, b], {
      cwd: dir,
      encoding: "utf8"
    });
  const bad = run(base, head);
  assert.equal(bad.status, 1, bad.stderr);
  assert.ok(
    bad.stdout.includes("Line 2 in models/c.js -> services/a.js -> services/b/index.js -> models/c.js"),
    bad.stdout
  );
  assert.equal(run(head, base).status, 0);
});

test("existing cycles, moves and line shifts do not block a PR", t => {
  const { dir, commit } = fixture(t);
  const base = commit({ "a.js": 'require("./b");', "b.js": 'require("./a");' });
  const moved = commit({ "b.js": null, "other.js": 'require("./a");', "a.js": '\nrequire("./other");' });
  assert.deepEqual(check(dir, base, moved).cycles, []);
  const fixed = commit({ "other.js": 'function later(){return require("./a")}' });
  assert.deepEqual(check(dir, moved, fixed).cycles, []);
});

test("use merge-base for diverged refs and only flag new edges in a cycle", t => {
  const { dir, commit, git } = fixture(t);
  const common = commit({ "a.mjs": 'import "./b.mjs";', "b.mjs": "", "x.js": "" });
  const base = commit({ "b.mjs": 'export * from "./a.mjs";' });
  git("switch", "-qc", "topic", common);
  const head = commit({ "b.mjs": 'export * from "./a.mjs";', "x.js": 'require("./a.mjs");' });
  assert.deepEqual(check(dir, base, head).cycles, [{ line: 1, path: ["b.mjs", "a.mjs", "b.mjs"] }]);
});

test("ignore types, deferred loads, unrelated loaders, comments and text", () => {
  assert.deepEqual(
    imports(
      "api.ts",
      [
        'import type { A } from "./a";',
        'export type { B } from "./b";',
        'import { type C } from "./c";',
        'const later = () => require("./lazy");',
        'if (enabled) require("./optional");',
        'const msg = "require(123)"; // require("./ignored")',
        'import("./async");'
      ].join("\n")
    ),
    []
  );
  assert.deepEqual(imports("custom.js", 'const require = getLoader(); const x = require("./a");'), []);
  assert.deepEqual(
    imports("api.ts", 'import { type C, useC } from "./c";').map(x => x.spec),
    ["./c"]
  );
});

test("type-only edges cannot close an executable TypeScript cycle", t => {
  const { dir, commit } = fixture(t);
  const base = commit({ "services/x.ts": 'import { y } from "./y";', "services/y.ts": "export const y = 1;" });
  const type = commit({ "services/y.ts": 'export type { X } from "./x";' });
  assert.equal(check(dir, base, type).cycles.length, 0);
  const runtime = commit({ "services/y.ts": 'export { x } from "./x";' });
  assert.equal(check(dir, type, runtime).cycles.length, 1);
});

test("only regular production and tooling sources are candidates", t => {
  for (const x of [
    "public/plugins/x.js",
    "android/a.js",
    "test/unit/a.test.js",
    "scripts/example.test.js",
    "examples/addons/x/assets/p2-security-vendor.js",
    "public/js/vendor/a.js",
    "services/decl.d.ts"
  ])
    assert.equal(source(x), false, x);
  const { dir, commit } = fixture(t);
  const base = commit({ "a.js": 'require("./link");', "b.js": 'require("./a");' });
  fs.symlinkSync("b.js", path.join(dir, "link.js"));
  const head = commit({});
  assert.equal(check(dir, base, head).count, 2);
  assert.throws(() => check(dir, "--help", head), /full Git SHAs/);
});

test("Fast CI blocks the new edge even when the third-party report is unavailable", t => {
  const { dir, commit } = fixture(t);
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts);
  for (const name of ["ci-fast.js", "ci-test-files.js", "ci-module-cycles.js"])
    fs.copyFileSync(path.join(__dirname, "../../scripts", name), path.join(scripts, name));
  fs.writeFileSync(path.join(scripts, "ci-deslop.py"), "raise SystemExit(2)\n");
  const base = commit({ "services/one.js": 'const two = require("./two");', "services/two.js": "" });
  const head = commit({ "services/two.js": 'require("./one");' });
  const result = spawnSync(process.execPath, ["scripts/ci-fast.js"], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      NODE_PATH: path.dirname(path.dirname(require.resolve("typescript/package.json"))),
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "pull_request",
      CI_BASE_SHA: base,
      CI_HEAD_SHA: head
    }
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stdout,
    /New module cycle::Line 1 in services\/two\.js -> services\/one\.js -> services\/two\.js/
  );
  assert.doesNotMatch(result.stdout, /deslop report incomplete/);
});

test("a previously missing target becomes a cycle when the PR adds that module", t => {
  const { dir, commit } = fixture(t);
  const base = commit({ "app.js": 'const b = require("./services/b");' });
  const head = commit({ "services/b.js": 'const app = require("../app");' });
  assert.equal(check(dir, base, head).cycles.length, 2);
});
