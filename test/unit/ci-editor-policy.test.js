"use strict";
require("../helpers/repository-env");
const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  editorIdentity,
  editorAuthor,
  editorPath,
  mergedEditor,
  editorRunEvidence
} = require("../../scripts/ci-editor-policy.cjs");

// Use the verified App identity from a simulated repository variable. Hosted CI also receives
// the live App identity, which must not replace the fixture for these tests.
const inheritedIdentity = process.env.ISMD5_EDITOR_APP_IDENTITY;
test.before(() => {
  process.env.ISMD5_EDITOR_APP_IDENTITY = JSON.stringify({
    repositoryId: 78102345,
    botId: 540993,
    appId: "78",
    botLogin: "fixture[bot]",
    revision: 3
  });
});
test.after(() => {
  if (inheritedIdentity !== undefined) process.env.ISMD5_EDITOR_APP_IDENTITY = inheritedIdentity;
});

const sha = "a".repeat(40),
  base = "b".repeat(40),
  merge = "c".repeat(40),
  branch = "editor/" + "d".repeat(24);
const pr = {
  user: { id: 540993, type: "Bot", login: "fixture[bot]" },
  head: { ref: branch, sha, repo: { id: 78102345, private: true } },
  base: { ref: "main", sha: base, repo: { id: 78102345 } },
  state: "closed",
  merged: true,
  merged_at: "2026-11-27",
  merge_commit_sha: merge,
  merged_by: { id: 540993, type: "Bot", login: "fixture[bot]" },
  labels: []
};
const run = {
  id: 10,
  run_attempt: 2,
  path: ".github/workflows/ci.yml",
  head_sha: sha,
  head_branch: branch,
  event: "pull_request",
  status: "completed",
  conclusion: "success"
};
const jobs = [
  {
    id: 1,
    name: "Fast checks",
    run_id: 10,
    run_attempt: 2,
    status: "completed",
    conclusion: "success",
    steps: [
      "Run targeted PR checks",
      "Verify checked-in Test Registry",
      "Verify required exact-head feature suites"
    ].map(name => ({ name, conclusion: "success" }))
  },
  {
    id: 2,
    name: "Native contract tests",
    run_id: 10,
    run_attempt: 2,
    status: "completed",
    conclusion: "success",
    steps: []
  }
];
test("editor identity and merged provenance fixed to app ID, branch and repository", () => {
  assert.equal(editorAuthor(pr), true);
  assert.equal(mergedEditor(pr, merge), true);
  for (const p of [
    { user: { id: 1, type: "Bot" } },
    { user: { id: 540993, type: "User" } },
    { head: { ...pr.head, ref: "feature" } },
    { head: { ...pr.head, repo: { id: 2, private: true } } },
    { head: { ...pr.head, repo: { id: 78102345, private: false } } }
  ])
    assert.equal(editorAuthor({ ...pr, ...p }), false);
  for (const p of [
    { merged_by: { id: 1, type: "Bot" } },
    { merged: false },
    { merge_commit_sha: sha },
    { labels: [{ name: "full-ci-required" }] }
  ])
    assert.equal(mergedEditor({ ...pr, ...p }, merge), false);
});
test("editor admission follows the Git tree while protecting host data", () => {
  for (const p of [
    "app.js",
    "services/foo.js",
    "views/foo.ejs",
    "public/js/foo.js",
    "locales/vi.json",
    ".github/workflows/ci.yml",
    "scripts/ci-production-gate.sh",
    "docker-compose.yml",
    "Dockerfile",
    "public/js/.hidden.js",
    "android/app/build.gradle.kts",
    "public/assets/logo.png",
    ".env.example"
  ])
    assert.equal(editorPath(p), true, p);
  for (const p of [
    "services/../foo.js",
    ".env",
    ".ENV.local",
    "services/foo\\bar.js",
    "locales/runtime/a.js",
    "services/node_modules/foo.js",
    "public/uploads/a.png",
    ".git/config",
    "backups/date.zip"
  ])
    assert.equal(editorPath(p), false, p);
});
test("release control edits require the verified repository owner to merge the App pull request", () => {
  const ownerId = 540987;
  const paths = [".github/workflows/ci.yml", "deploy.sh", "Dockerfile"];
  assert.equal(mergedEditor(pr, merge, { ownerId, paths }), false);
  assert.equal(mergedEditor(pr, merge, { ownerId, paths: ["public/assets/logo.png"] }), true);
  for (const id of [ownerId, ownerId + 1])
    assert.equal(mergedEditor({ ...pr, merged_by: { id, type: "User" } }, merge, { ownerId, paths }), id === ownerId);
});
test("public editor admission binds both repositories and the configured App identity", () => {
  const repo = { id: 78102345, private: false, full_name: "sample-team/widget" };
  const publicPr = { ...pr, head: { ...pr.head, repo }, base: { ...pr.base, repo } };
  assert.equal(editorAuthor(publicPr), true);
  for (const replacement of [
    { ...repo, id: 42 },
    { ...repo, full_name: "fork/widget" },
    { ...repo, private: true }
  ])
    assert.equal(editorAuthor({ ...publicPr, base: { ...publicPr.base, repo: replacement } }), false);
  const metadata = { repositoryId: 78102345, appId: "123", botId: 1234, botLogin: "fixture-app[bot]", revision: 3 };
  const identity = editorIdentity(JSON.stringify(metadata));
  const otherApp = { ...publicPr, user: { id: 1234, login: "fixture-app[bot]", type: "Bot" } };
  assert.equal(editorAuthor(otherApp, identity), true);
  assert.equal(editorAuthor(publicPr, identity), false);
  assert.equal(editorAuthor({ ...otherApp, user: { ...otherApp.user, login: "other[bot]" } }, identity), false);
  for (const raw of [
    "{",
    "null",
    JSON.stringify({ ...metadata, repositoryId: 42 }),
    JSON.stringify({ ...metadata, botId: "1234" })
  ]) {
    assert.equal(editorIdentity(raw), null);
    assert.equal(editorAuthor(publicPr, editorIdentity(raw)), false);
  }
});
test("exact hosted CI required; only the deliberately skipped shared lab is exempt", () => {
  const lab = { ...run, id: 11, path: ".github/workflows/quangpro-lab-ci.yml", conclusion: "skipped" };
  const catalog = { total_count: 2, workflow_runs: [run, lab] };
  const jc = { total_count: 2, jobs };
  assert.equal(editorRunEvidence(pr, catalog, jc), true);
  for (const patch of [{ conclusion: "failure" }, { path: ".github/workflows/ui-ci.yml" }, { head_branch: "other" }])
    assert.equal(editorRunEvidence(pr, { ...catalog, workflow_runs: [run, { ...lab, ...patch }] }, jc), false);
  assert.equal(
    editorRunEvidence(
      pr,
      { total_count: 3, workflow_runs: [run, lab, { ...run, id: 12, conclusion: "cancelled" }] },
      jc
    ),
    false
  );
  assert.equal(editorRunEvidence(pr, catalog, { total_count: 3, jobs }), false);
  const bad = structuredClone(jobs);
  bad[0].steps[2].conclusion = "skipped";
  assert.equal(editorRunEvidence(pr, catalog, { total_count: 2, jobs: bad }), false);
  const stale = structuredClone(jobs);
  stale[0].run_attempt = 1;
  assert.equal(editorRunEvidence(pr, catalog, { total_count: 2, jobs: stale }), false);
  assert.equal(editorRunEvidence({ ...pr, labels: [{ name: "ci-standard" }] }, catalog, jc), false);
});

test("required-suite CLI admits only exact App editor source PRs in strict mode", t => {
  const fs = require("node:fs"),
    os = require("node:os"),
    path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "editor-ci-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = `#!${process.execPath}
const mode=process.env.FIXTURE, route=process.argv.at(-1), repo=mode==="public_source"?"sample-team/widget":"sample-lab/widget", root="repos/"+repo;
const p=${JSON.stringify(pr)};
p.state="open";p.draft=false;p.user.login="fixture[bot]";p.head.repo.full_name=repo;p.changed_files=1;
if(mode==="wrong_bot")p.user.id=1;
if(mode==="wrong_branch")p.head.ref="feature";
if(mode==="public")p.head.repo.private=false;
if(mode==="public_source"){p.head.repo.private=false;p.base.repo={id:78102345,private:false,full_name:repo};}
if(mode==="truncated")p.changed_files=2;
let data;
if(route===root)data={id:78102345,private:mode!=="public_source",full_name:repo,visibility:mode==="public_source"?"public":"private",default_branch:"main",fork:false,archived:false,owner:{id:540987,login:repo.split("/")[0],type:"User"}};
else if(route===root+"/pulls/7")data=p;
else if(route===root+"/pulls/7/files?per_page=100")data=[[{filename:mode==="workflow"?".github/workflows/ci.yml":mode==="runtime"?".env":"README.md",...(mode==="rename"?{previous_filename:"locales/runtime/vi.json"}:{})}]];
else if(route.startsWith(root+"/actions/runs?"))data=[{total_count:0,workflow_runs:[]}];
else {console.error("Unexpected fixture route");process.exit(1);}
console.log(JSON.stringify(data));
`;
  fs.writeFileSync(path.join(dir, "gh"), fake, { mode: 0o700 });
  for (const mode of [
    "success",
    "public_source",
    "wrong_bot",
    "wrong_branch",
    "public",
    "truncated",
    "workflow",
    "runtime",
    "rename",
    "legacy"
  ]) {
    const r = spawnSync(process.execPath, [path.join(__dirname, "../../scripts/ci-required-suites.cjs")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + path.delimiter + process.env.PATH,
        FIXTURE: mode,
        REPO: mode === "public_source" ? "sample-team/widget" : "sample-lab/widget",
        UPDATE_GITHUB_REPOSITORY: mode === "public_source" ? "sample-team/widget" : "sample-lab/widget",
        PR_NUMBER: "7",
        CI_EXPECTED_HEAD: sha,
        CI_STRICT_EVIDENCE: mode === "legacy" ? "false" : "true"
      }
    });
    assert.equal(r.status, ["success", "public_source", "workflow"].includes(mode) ? 0 : 2, mode + ": " + r.stderr);
    assert.doesNotMatch(r.stderr, /Unexpected fixture route/);
  }
});
