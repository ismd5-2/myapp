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

function splitPullRequests(t) {
  const repo = fixture(t);
  const { commit, git } = repo;
  const common = commit({ "a.js": "", "b.js": "" });
  const first = commit({ "a.js": 'require("./b");' });
  git("switch", "-qc", "second", common);
  const second = commit({ "b.js": 'require("./a");' });
  git("switch", "-q", "main");
  git("merge", "--no-ff", "-qm", "test merge", second);
  const candidate = git("rev-parse", "HEAD");
  git("switch", "-qc", "squashed", first);
  git("merge", "--squash", "-q", second);
  git("commit", "-qm", "squashed");
  return { ...repo, common, first, second, candidate, squashed: git("rev-parse", "HEAD") };
}

test("two green PR heads can create a cycle in the test merge and squash trees", t => {
  const { dir, git, common, first, second, candidate, squashed, commit } = splitPullRequests(t);
  const cycle = { line: 1, path: ["b.js", "a.js", "b.js"] };
  assert.deepEqual(check(dir, common, first).cycles, []);
  assert.deepEqual(check(dir, common, second).cycles, []);
  assert.deepEqual(check(dir, first, second).cycles, []);
  assert.deepEqual(check(dir, first, candidate, second).cycles, [cycle]);
  assert.equal(git("rev-parse", candidate + "^{tree}"), git("rev-parse", squashed + "^{tree}"));
  assert.deepEqual(check(dir, first, squashed).cycles, [cycle]);
  assert.throws(() => check(dir, common, candidate, second), /does not match the expected base and PR head/);
  assert.throws(() => check(dir, first, candidate, first), /does not match the expected base and PR head/);
  assert.throws(() => check(dir, first, squashed, second), /does not match the expected base and PR head/);
  const next = commit({ "notes.md": "documentation only" });
  assert.deepEqual(check(dir, squashed, next).cycles, []);
});

test("Fast CI fails on the GitHub test merge tree when both PR heads passed separately", t => {
  const { dir, first, second, candidate } = splitPullRequests(t);
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts);
  for (const name of ["ci-fast.js", "ci-test-files.js", "ci-module-cycles.js"])
    fs.copyFileSync(path.join(__dirname, "../../scripts", name), path.join(scripts, name));
  const result = spawnSync(process.execPath, ["scripts/ci-fast.js"], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      NODE_PATH: path.dirname(path.dirname(require.resolve("typescript/package.json"))),
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "pull_request",
      CI_BASE_SHA: first,
      CI_HEAD_SHA: second,
      CI_MERGE_SHA: candidate
    }
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /New module cycle::Line 1 in b\.js -> a\.js -> b\.js/);
});

test("Auto Merge stops for a cycle, a stale merge ref, or a base advance after scanning", t => {
  const { dir, git, common, first, second, candidate, commit } = splitPullRequests(t);
  git("switch", "-qc", "clean-topic", common);
  const cleanHead = commit({ "notes.md": "documentation only" });
  git("switch", "-qc", "clean-merge", first);
  git("merge", "--no-ff", "-qm", "clean test merge", cleanHead);
  const cleanCandidate = git("rev-parse", "HEAD");
  const trusted = fixture(t);
  trusted.git("remote", "add", "origin", dir);
  fs.mkdirSync(path.join(trusted.dir, "scripts"));
  fs.copyFileSync(
    require.resolve("../../scripts/ci-module-cycles"),
    path.join(trusted.dir, "scripts/ci-module-cycles.js")
  );
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/auto-merge.yml"), "utf8");
  const start = workflow.indexOf("          # Check GitHub's merge tree");
  const end = workflow.indexOf('          gh pr merge "$PR_NUMBER"');
  assert.ok(start >= 0 && end > start);
  const run = (merge, prHead, finalBase = first) => {
    git("update-ref", "refs/pull/123/merge", merge);
    return spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail
        gh() {
          case "$2" in
            repos/example/test/branches/main)
              if [[ -f final-pr ]]; then echo "$FINAL_BASE"; else echo "$INITIAL_BASE"; fi ;;
            repos/example/test/pulls/123) touch final-pr; echo '{}' ;;
            *) return 99 ;;
          esac
        }
        npm() { [[ ! -v GH_TOKEN && "$*" == "ci --ignore-scripts --prefer-offline --no-audit" ]]; }
        rm -f final-pr
        ${workflow.slice(start, end)}
        [[ "$GH_TOKEN" == fixture ]]
        echo would-merge`
      ],
      {
        cwd: trusted.dir,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          NODE_PATH: path.dirname(path.dirname(require.resolve("typescript/package.json"))),
          REPO: "example/test",
          GH_TOKEN: "fixture",
          PR_NUMBER: "123",
          HEAD_SHA: prHead,
          INITIAL_BASE: first,
          FINAL_BASE: finalBase,
          FENCE_FILTER: ".",
          FRESH_PR: "{}"
        }
      }
    );
  };
  const cyclic = run(candidate, second);
  assert.equal(cyclic.status, 1, cyclic.stderr);
  assert.match(cyclic.stdout, /b\.js -> a\.js -> b\.js/);
  assert.doesNotMatch(cyclic.stdout, /would-merge/);
  const stale = run(candidate, cleanHead);
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /does not match the expected base and PR head/);
  assert.doesNotMatch(stale.stdout, /would-merge/);
  const advanced = run(cleanCandidate, cleanHead, cleanCandidate);
  assert.equal(advanced.status, 0, advanced.stderr);
  assert.match(advanced.stdout, /main changed after checking the merge candidate/);
  assert.doesNotMatch(advanced.stdout, /would-merge/);
  const clean = run(cleanCandidate, cleanHead);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /would-merge/);
});

test("Auto Merge only dispatches main CI for a squash with the checked parent and tree", t => {
  const { dir, git, common, first, candidate, squashed } = splitPullRequests(t);
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/auto-merge.yml"), "utf8");
  const start = workflow.indexOf("          # --match-head-commit");
  const end = workflow.indexOf("          EXISTING=", start);
  assert.ok(start > workflow.indexOf('          gh pr merge "$PR_NUMBER"') && end > start);
  const run = (parent, tree) =>
    spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail
        gh() {
          [[ "$*" == "api repos/example/test/git/commits/$MERGED_SHA" ]] || return 99
          [[ -n "$RESPONSE" ]] || return 1
          echo "$RESPONSE"
        }
        ${workflow.slice(start, end)}
        echo would-dispatch`
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          REPO: "example/test",
          BASE_SHA: first,
          CANDIDATE_SHA: candidate,
          MERGED_SHA: squashed,
          RESPONSE: parent ? JSON.stringify({ parents: [{ sha: parent }], tree: { sha: tree } }) : ""
        }
      }
    );
  const tree = git("rev-parse", squashed + "^{tree}");
  const valid = run(git("rev-parse", squashed + "^"), tree);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /would-dispatch/);
  for (const invalid of [run(common, tree), run(first, git("rev-parse", first + "^{tree}")), run()]) {
    assert.equal(invalid.status, 1, invalid.stderr);
    assert.match(invalid.stdout, /Cannot verify the squash/);
    assert.doesNotMatch(invalid.stdout, /would-dispatch/);
  }
});

test("main CI checks the actual squashed commit on push and workflow dispatch", t => {
  const { dir, common, first, squashed } = splitPullRequests(t);
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts);
  fs.copyFileSync(require.resolve("../../scripts/ci-module-cycles"), path.join(scripts, "ci-module-cycles.js"));
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  const start = workflow.indexOf(
    "          set -euo pipefail",
    workflow.indexOf("- name: Check module cycles on main")
  );
  const end = workflow.indexOf("      - name: Verify merged commit quickly");
  assert.ok(start >= 0 && end > start);
  const run = (sha, before) =>
    spawnSync("bash", ["-c", workflow.slice(start, end)], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        NODE_PATH: path.dirname(path.dirname(require.resolve("typescript/package.json"))),
        GITHUB_SHA: sha,
        PUSH_BEFORE: before
      }
    });
  assert.equal(run(first, common).status, 0);
  for (const before of [common, first, ""]) {
    const result = run(squashed, before);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /b\.js -> a\.js -> b\.js/);
  }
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
