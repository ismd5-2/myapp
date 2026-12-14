"use strict";
require("../helpers/repository-env");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHmac } = require("node:crypto");
const test = require("node:test");
const path = require("node:path");
const repos = require("../../services/githubRepository");
const { validate } = require("../../services/githubAppConfig");
const { repositoryContext, authorizedAuthor, matchesIdentity } = require("../../scripts/ci-repository.cjs");
const { displayName } = require("../../services/brand");

const active = {
  repositoryId: 554433,
  repository: "ExampleGroup/Project",
  ownerId: 4455,
  ownerType: "Organization",
  installationId: "33",
  defaultBranch: "main",
  verifiedAt: 1,
  visibility: "private"
};
const legacy = { UPDATE_GITHUB_REPOSITORY_ID: "765432", UPDATE_GITHUB_REPOSITORY: "legacy/widget" };

test("the first App installation discovers one eligible repository or requires an explicit selection", () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(UPDATE_)?GITHUB_REPOSITORY/.test(key)) delete env[key];
  const result = spawnSync("php", [path.resolve(__dirname, "../fixtures/github-app-discovery.php")], {
    env,
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /discovery OK/);
  const input = { action: "test", revision: 2, operationId: "1".repeat(32), repositoryId: active.repositoryId };
  assert.deepEqual(validate(input), input);
  for (const change of [
    { action: "apply" },
    { repositoryId: 0 },
    { repositoryId: "1" },
    { repositoryId: Number.MAX_SAFE_INTEGER + 1 }
  ])
    assert.throws(() => validate({ ...input, ...change }));
});

test("verified App identity wins over legacy settings and tracks a selected source by immutable ID", async () => {
  assert.equal(await repos.current({}), null);
  assert.equal((await repos.current(legacy)).repositoryId, 765432);
  assert.equal(
    (await repos.current(legacy, async () => ({ configured: false, draft: active }))).repository,
    "legacy/widget"
  );
  for (const ownerType of ["User", "Organization"])
    for (const visibility of ["public", "private"]) {
      const app = { configured: true, active: { ...active, visibility, ownerType } };
      const current = await repos.current(legacy, async () => app);
      assert.equal(current.repository, active.repository);
      assert.equal(current.owner, "ExampleGroup");
      assert.equal(current.name, "Project");
      assert.equal(current.ownerType, ownerType);
      assert.equal(current.visibility, visibility);
      const selected = {
        ...active,
        available: true,
        repositoryId: 998877,
        repository: "NewOwner/NewRepo",
        sourceRevision: 10
      };
      const next = repos.fromApp({ ...app, observerDesired: selected });
      assert.equal(next.repositoryId, selected.repositoryId);
      assert.equal(next.sourceRevision, 10);
      assert.equal(next.defaultBranch, "main");
    }
});

test("an unavailable, revoked, pending or malformed App does not reactivate a previous source", async () => {
  assert.equal(
    await repos.current(legacy, async () => {
      throw Error("connection unavailable");
    }),
    null
  );
  for (const state of [
    {},
    { configured: false, action: "restore" },
    { configured: true, active, pending: {} },
    { configured: false, observerDesired: { available: false, reason: "observer_state_unavailable" } },
    { configured: true, active, observerDesired: { available: false, reason: "current_source_mismatch" } },
    ...[
      { repository: "x/.." },
      { repository: "https://example.org/x/y" },
      { ownerType: "Bot" },
      { visibility: "internal" },
      { verifiedAt: null },
      { ownerId: 0 },
      { installationId: "-1" },
      { repositoryId: [] },
      { repositoryId: Number.MAX_SAFE_INTEGER + 1 }
    ].map(bad => ({ configured: true, active: { ...active, ...bad } }))
  ]) {
    assert.equal(await repos.current(legacy, async () => state), null);
  }
});

test("GitHub Actions uses the context from this run for a user or organization and checks the author", () => {
  const partial = repositoryContext({ ...legacy, GITHUB_REPOSITORY: active.repository });
  assert.equal(partial.repositoryId, null);
  assert.equal(repositoryContext({ ...legacy, GITHUB_REPOSITORY_ID: "554433" }).repository, null);
  assert.equal(
    repositoryContext({ ...legacy, UPDATE_GITHUB_REPOSITORY_OWNER_ID: "4455", GITHUB_REPOSITORY: active.repository })
      .ownerId,
    null
  );
  const context = repositoryContext({
    ...legacy,
    GITHUB_REPOSITORY: active.repository,
    GITHUB_REPOSITORY_ID: "554433",
    GITHUB_REPOSITORY_OWNER_ID: "4455"
  });
  const owner = { id: 4455, login: "ExampleGroup", type: "Organization" };
  const user = { id: 9988, login: "contributor", type: "User" };
  for (const isPrivate of [false, true]) {
    const row = {
      id: 554433,
      full_name: active.repository,
      private: isPrivate,
      visibility: isPrivate ? "private" : "public",
      default_branch: "main",
      fork: false,
      archived: false,
      disabled: false,
      owner
    };
    assert.equal(matchesIdentity(row, active.repository, context), true);
    for (const change of [
      { id: 2 },
      { owner: { ...owner, id: 1 } },
      { fork: true },
      { visibility: "internal" },
      { archived: true }
    ])
      assert.equal(matchesIdentity({ ...row, ...change }, active.repository, context), false);
  }
  assert.equal(authorizedAuthor({ user, author_association: "MEMBER" }, owner), true);
  assert.equal(authorizedAuthor({ user, author_association: "NONE" }, owner), false);
  assert.equal(authorizedAuthor({ user, author_association: "MEMBER" }, { ...owner, type: "User" }), false);
  assert.equal(authorizedAuthor({ user }, { ...user }), true);
});

test("signed deliveries after an App change cannot mix repository, installation, owner or visibility", async t => {
  const webhook = require("../../services/githubWebhook");
  const key = "webhook-test",
    saved = [];
  t.mock.method(require("../../services/config"), "get", () => key);
  t.mock.method(repos, "current", async () => repos.fromApp({ configured: true, active }));
  t.mock.method(require("../../models/GithubWebhookDelivery"), "create", async row => saved.push(row));
  async function receive(change, installation = 33) {
    const body = {
      repository: { id: 554433, owner: { id: 4455 }, private: true, full_name: "ExampleGroup/Renamed", ...change },
      installation: { id: installation }
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const headers = {
      "x-hub-signature-256": "sha256=" + createHmac("sha256", key).update(rawBody).digest("hex"),
      "x-github-event": "push",
      "x-github-delivery": "10101010-1234-5678-1045-032145540432"
    };
    return (await webhook.receive({ body, rawBody, get: name => headers[name] })).status;
  }
  for (const change of [{ id: 554432 }, { owner: { id: 4456 } }, { private: false }])
    assert.equal(await receive(change), 403);
  assert.equal(await receive({}, 45), 403);
  assert.equal(await receive({}), 202);
  assert.deepEqual(
    saved.map(r => r.repositoryId),
    [554433]
  );
});

test("existing product defaults migrate independently of case, custom display names stay intact", () => {
  assert.equal(displayName(), "ISMD5");
  assert.equal(displayName(" qUaNgIt "), "ISMD5");
  assert.equal(displayName("My Workspace"), "My Workspace");
  assert.equal(displayName("ISMD5"), "ISMD5");
});

test("GHCR checks the workflow repository, revision owner and the current permission of a delegated actor", () => {
  const repo = "ExampleGroup/Project";
  const run = {
    repository: { id: 554433, full_name: repo },
    head_repository: { id: 554433 },
    actor: { login: "dev", id: 77 }
  };
  const check = (run, permission = "write", userId = 77) => {
    const result = spawnSync(
      "bash",
      [
        "-c",
        [
          'source "$1"',
          'gh() { [[ "$*" == "api repos/ExampleGroup/Project/collaborators/dev/permission" ]] && printf "%s" "$PERMISSION"; }',
          'ghcr_authorized_run "$2" "$3"'
        ].join("\n"),
        "bash",
        path.resolve(__dirname, "../../scripts/ci/ghcr-run-context.sh"),
        repo,
        JSON.stringify(run)
      ],
      {
        env: {
          PATH: process.env.PATH,
          GITHUB_REPOSITORY_ID: "554433",
          PERMISSION: JSON.stringify({ user: { id: userId }, permission })
        }
      }
    );
    return result.status;
  };
  assert.equal(check(run), 0);
  assert.equal(check(run, "admin"), 0);
  assert.notEqual(check(run, "read"), 0);
  assert.notEqual(check(run, "admin", 78), 0);
  for (const change of [
    { head_repository: { id: 5 } },
    { repository: { ...run.repository, full_name: "ExampleGroup/Other" } },
    { actor: { login: "other", id: 77 } },
    { actor: { login: "dev" } }
  ])
    assert.notEqual(check({ ...run, ...change }), 0);
});
test("PR evidence rechecks organization membership and head identity after reading runs for both visibilities", t => {
  const { main } = require("../../scripts/ci-required-suites.cjs");
  const env = { ...process.env };
  t.after(() => {
    process.env = env;
  });
  process.env.REPO = env.UPDATE_GITHUB_REPOSITORY;
  process.env.PR_NUMBER = "12";
  for (const isPrivate of [true, false]) {
    const identity = {
      id: 78102345,
      full_name: process.env.REPO,
      default_branch: "main",
      private: isPrivate,
      visibility: isPrivate ? "private" : "public",
      fork: false,
      archived: false,
      owner: { type: "Organization", id: 540987, login: "sample-team" }
    };
    const pr = {
      state: "open",
      draft: false,
      changed_files: 1,
      author_association: "MEMBER",
      user: { type: "User", id: 55, login: "developer" },
      head: { sha: "b".repeat(40), repo: identity, ref: "feature" },
      base: { sha: "a".repeat(40), repo: identity, ref: "main" }
    };
    function run(change = {}) {
      let reads = 0;
      return main({
        strict: true,
        apiOverride: route => {
          if (route === "") return identity;
          if (route === "pulls/12") return reads++ ? { ...pr, ...change } : pr;
          if (route.includes("/files?")) return [[{ filename: "docs/ONLY.md" }]];
          if (route.startsWith("actions/runs?")) return [{ total_count: 0, workflow_runs: [] }];
          throw Error("Unexpected route: " + route);
        }
      });
    }
    assert.equal(run(), 0);
    assert.equal(run({ author_association: "NONE" }), 2);
    assert.equal(run({ user: { ...pr.user, id: 56 } }), 2);
    assert.equal(run({ head: { ...pr.head, repo: { ...identity, id: 32 } } }), 2);
  }
});
