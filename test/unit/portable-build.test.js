"use strict";
const { isSourceExcluded } = require("../helpers/release-scope");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("portable builder bootstrap has valid Bash syntax and no static registration secrets", () => {
  const file = "scripts/ci/portable-builder-bootstrap.sh";
  const result = spawnSync("bash", ["-n", path.join(root, file)], {
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr);
  const script = read(file);
  assert.match(script, /sha256sum -c/);
  assert.match(script, /getent group docker/);
  assert.match(script, /RUNNER_LABELS=ismd5-builder,ismd5-portable/);
  assert.match(script, /--register/);
  assert.match(script, /read -rs token/);
  assert.match(script, /test -f/);
  assert.doesNotMatch(script, /docker system prune|rm -rf \/var\/lib\/docker/);
  assert.doesNotMatch(script, /SERVER_SSH_KEY|SERVER_HOST|production\.env/);
});

test("image build requires a trusted exact-main release and dedicated role runner", () => {
  const s = read(".github/workflows/portable-build-ghcr.yml");
  assert.match(s, /workflow_dispatch:/);
  assert.doesNotMatch(s, /^\s{2}(pull_request|push):/m);
  assert.match(s, /inputs\.sha == github\.sha/);
  assert.match(s, /github\.ref == 'refs\/heads\/main'/);
  assert.match(s, /bash scripts\/ci-production-gate\.sh/);
  const build = s.split("\n  build:")[1].split("\n  retain-evidence:")[0];
  assert.match(build, /runs-on: ubuntu-24\.04/);
  assert.doesNotMatch(build, /self-hosted/);
  assert.match(build, /test "\$RUNNER_ENVIRONMENT" = github-hosted/);
  assert.match(build, /ghcr_hosted_builder/);
  assert.match(build, /git\/ref\/heads\/main/);
  assert.match(s, /packages: write/);
  assert.match(s, /persist-credentials: false/g);
  assert.match(s, /memory=3g/);
  assert.match(s, /max-parallelism = 2/);
  assert.doesNotMatch(s, /gh workflow run deploy\.yml|sudo |SERVER_SSH_KEY/);
});

test("image and cache are stored on independent GHCR refs with SHA and digest", () => {
  const s = read(".github/workflows/portable-build-ghcr.yml");
  assert.match(s, /IMAGE=ghcr\.io\/%s\\nCACHE_REF=ghcr\.io\/%s:buildcache-main/);
  assert.match(s, /"\$\{GITHUB_REPOSITORY,,\}" "\$\{GITHUB_REPOSITORY,,\}"/);
  assert.match(s, /tags: \$\{\{ env.IMAGE \}\}:sha-\$\{\{ inputs\.sha \}\}/);
  assert.match(s, /cache-from: type=registry,ref=\$\{\{ env.CACHE_REF \}\}/);
  assert.match(s, /cache-to: type=registry,ref=\$\{\{ env.CACHE_REF \}\},mode=max/);
  assert.match(s, /org\.opencontainers\.image\.source=https:\/\/github\.com\/\$\{\{ github\.repository \}\}/);
  assert.match(s, /RELEASE_SHA=\$\{\{ inputs\.sha \}\}/);
  assert.match(s, /\^sha256:\[0-9a-f\]\{64\}\$/);
  assert.match(s, /imagetools inspect/);
  assert.match(s, /GITHUB_TOKEN/);
});

test("phase-one portable build never changes the existing production deploy", () => {
  const s = read(".github/workflows/portable-build-ghcr.yml");
  const deploy = read(".github/workflows/deploy.yml");
  assert.match(s, /no dispatch of deploy\.yml/);
  assert.match(deploy, /Deploy verified commit/);
  assert.match(deploy, /git show.*deploy\.sh/);
  assert.ok(read("docs/PORTABLE_BUILD_CI.md").includes("Chưa thay"));
});

test("portable bootstrap cannot cause a production app rebuild", () => {
  const workflow = read(".github/workflows/deploy.yml");
  assert.equal(isSourceExcluded("scripts/ci/portable-builder-bootstrap.sh"), true);
  assert.equal(isSourceExcluded(".github/workflows/portable-build-ghcr.yml"), true);
  assert.equal(isSourceExcluded("docs/PORTABLE_BUILD_CI.md"), true);
  assert.equal(isSourceExcluded("test/unit/portable-build.test.js"), true);
  for (const file of ["app.js", "scripts/deploy.sh", "scripts/ci/production-publish.sh", "package-lock.json"]) {
    assert.equal(isSourceExcluded(file), false, file + " is application-relevant");
  }
});

test("main CI dispatches one GHCR publisher, independently of production deploy", () => {
  const ci = read(".github/workflows/ci.yml");
  const publish = read(".github/workflows/portable-build-ghcr.yml");
  assert.equal((ci.match(/gh workflow run portable-build-ghcr\.yml/g) || []).length, 1);
  assert.match(ci, /Dispatch portable GHCR build on trusted main/);
  assert.match(ci, /-f sha="\$GITHUB_SHA"/);
  assert.match(ci, /github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'/);
  assert.match(publish, /bash scripts\/ci-production-gate\.sh/);
  assert.match(publish, /ghcr_hosted_builder/);
  assert.doesNotMatch(publish, /gh workflow run deploy\.yml/);
  const routing = ci.split("  release-routing:")[1];
  assert.match(routing, /ci-pr-lab-evidence\.cjs/);
  assert.match(routing, /if printf '%s' "\$evidence" \| jq -e '\.reusable == true'/);
  assert.match(routing, /gh workflow run deploy\.yml/);
  assert.match(read(".github/workflows/quangpro-lab-ci.yml"), /gh workflow run deploy\.yml/);
});

test("published image is pulled by immutable digest and its revision verified", () => {
  const s = read(".github/workflows/portable-build-ghcr.yml");
  assert.match(s, /Verify private digest pull and clean-builder remote cache reuse/);
  assert.match(s, /docker pull --platform linux\/amd64 "\$IMAGE@\$IMAGE_DIGEST"/);
  assert.match(s, /org\.opencontainers\.image\.revision/);
  assert.match(s, /test "\$actual_revision" = "\$TARGET_SHA"/);
  assert.match(s, /--network none --read-only/);
  assert.match(s, /--cap-drop ALL --security-opt no-new-privileges/);
  assert.match(s, /--entrypoint node/);
  assert.doesNotMatch(s, /SERVER_SSH_KEY|PROD_MONGO_URI|docker run --privileged/);
});

test("new isolated BuildKit verifies real GHCR registry cache reuse", () => {
  const s = read(".github/workflows/portable-build-ghcr.yml");
  assert.match(s, /proof_builder="ismd5-cache-proof-/);
  assert.match(s, /--driver docker-container/);
  assert.match(s, /--cache-from "type=registry,ref=\$CACHE_REF"/);
  assert.match(s, /--output type=cacheonly/);
  assert.match(s, /grep -q 'importing cache manifest from'/);
  assert.match(s, /CACHED/);
  assert.match(s, /"\$count" -ge 3/);
  assert.match(s, /docker buildx rm --force "\$proof_builder"/);
  assert.match(s, /docker image rm "\$IMAGE@\$IMAGE_DIGEST"/);
  assert.doesNotMatch(s, /docker system prune|docker image prune|docker volume rm/);
});

test("publisher role is limited to the GitHub hosted build of the exact main checkout", t => {
  const os = require("node:os");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "hosted-role-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const sha = "d".repeat(40);
  for (const [name, line] of [
    ["id", "echo runner"],
    ["git", "echo " + sha]
  ]) {
    fs.writeFileSync(path.join(folder, name), "#!/bin/sh\n" + line + "\n", { mode: 0o700 });
  }
  const env = {
    PATH: folder + ":" + process.env.PATH,
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    RUNNER_OS: "Linux",
    RUNNER_ARCH: "X64",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_JOB: "build",
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "fixture/app",
    GITHUB_WORKFLOW_REF: "fixture/app/.github/workflows/portable-build-ghcr.yml@refs/heads/main",
    GITHUB_SHA: sha,
    TARGET_SHA: sha
  };
  const check = extra =>
    spawnSync(
      "bash",
      ["-c", 'source "$1"; ghcr_hosted_builder', "test", path.join(root, "scripts/ci/ghcr-hosted-builder.sh")],
      { env: { ...env, ...extra } }
    ).status;
  assert.equal(check({}), 0);
  for (const change of [
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_WORKFLOW_REF: "other" },
    { GITHUB_REF: "refs/heads/dev" },
    { GITHUB_JOB: "test" },
    { TARGET_SHA: "e".repeat(40) },
    { GITHUB_SHA: "e".repeat(40), TARGET_SHA: "e".repeat(40) }
  ])
    assert.notEqual(check(change), 0);
});
