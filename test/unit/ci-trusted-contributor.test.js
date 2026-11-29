const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/trusted-contributor.yml"), "utf8");
const script = workflow.split("        run: |\n")[1].replace(/^ {10}/gm, "");
const repository = "ismd5-2/myapp";
const repoId = 1414460988;
const ownerId = 362780920;
const sha = "a".repeat(40);
const prPath = "repos/" + repository + "/pulls/17";
const publicRepository = { id: repoId, full_name: repository, private: false, owner: { id: ownerId } };
const ownerPull = {
  number: 17,
  state: "open",
  draft: false,
  user: { id: ownerId, type: "User" },
  base: { ref: "main", repo: { id: repoId } },
  head: { sha, repo: { id: repoId } }
};

test("the privileged PR policy runs only as a hosted metadata job", () => {
  assert.match(workflow, /pull_request_target:\n    branches: \[main\]/);
  assert.match(workflow, /github\.event\.repository\.private == false/);
  assert.match(workflow, /permissions: \{\}/);
  assert.match(workflow, /runs-on: ubuntu-24\.04/);
  assert.doesNotMatch(workflow, /^\s*(?:- )?uses:/m);
  assert.doesNotMatch(script, /\b(?:git|eval|gh pr checkout)\b/);
});

test("the workflow acts on the current PR metadata and the exact event SHA", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trusted-contributor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = path.join(dir, "calls");
  fs.writeFileSync(
    path.join(dir, "gh"),
    '#!/bin/bash\nprintf "%s\\n" "$*" >> "$MOCK_CALLS"\n' +
      'case "$2" in\n' +
      '  repos/*/pulls/17) printf "%s\\n" "$MOCK_PR" ;;\n' +
      '  repos/*/myapp) printf "%s\\n" "$MOCK_REPO" ;;\n' +
      "esac\n",
    { mode: 0o700 }
  );

  const read = "api " + prPath;
  const close = "api --silent --method PATCH " + prPath + " -f state=closed";
  const status =
    "api --silent --method POST repos/" +
    repository +
    "/statuses/" +
    sha +
    " -f state=success -f context=quangit/trusted-contributor" +
    " -f description=Verified current repository owner and same-repository head";

  for (const [name, pull, expectedCalls, expectedExit, repo = publicRepository] of [
    ["verified owner and same repository", ownerPull, [read, status], 0],
    ["owner PR from a fork", { ...ownerPull, head: { sha, repo: { id: 99 } } }, [read, close], 0],
    ["foreign author on an internal branch", { ...ownerPull, user: { id: 99, type: "User" } }, [read, close], 0],
    ["deleted source repository", { ...ownerPull, head: { sha, repo: null } }, [read, close], 0],
    ["closed historical PR", { ...ownerPull, state: "closed" }, [read], 0],
    ["draft owner PR", { ...ownerPull, draft: true }, [read], 0],
    ["changed head", { ...ownerPull, head: { ...ownerPull.head, sha: "b".repeat(40) } }, [read], 0],
    ["retargeted PR", { ...ownerPull, base: { ...ownerPull.base, ref: "another" } }, [read], 0],
    ["unverified base identity", { ...ownerPull, base: { ref: "main", repo: { id: 99 } } }, [read], 1],
    ["missing author identity", { ...ownerPull, user: {} }, [read], 1],
    ["repository became private", ownerPull, [], 0, { ...publicRepository, private: true }],
    ["repository identity mismatch", ownerPull, [], 1, { ...publicRepository, id: 99 }]
  ]) {
    await t.test(name, () => {
      fs.writeFileSync(calls, "");
      const run = spawnSync("bash", ["-c", script], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: dir + path.delimiter + process.env.PATH,
          GITHUB_REPOSITORY: repository,
          REPOSITORY_ID: String(repoId),
          PR_NUMBER: "17",
          EVENT_HEAD: sha,
          MOCK_REPO: JSON.stringify(repo),
          MOCK_PR: JSON.stringify(pull),
          MOCK_CALLS: calls
        }
      });
      assert.ifError(run.error);
      assert.equal(run.status === 0, expectedExit === 0, run.stderr);
      assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), [
        "api repos/" + repository,
        ...expectedCalls
      ]);
    });
  }
});
