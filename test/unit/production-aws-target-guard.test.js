"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const guard = path.join(root, "scripts/ci/production-aws-target-guard.py");
const approved = {
  SERVER_HOST: "54.251.95.15",
  SERVER_PORT: "22",
  SERVER_USER: "ubuntu",
  ISMD5_EXPECTED_DEPLOY_HOSTNAME: "ip-172-31-31-107",
  ISMD5_PRODUCTION_APP_DIR: "/www/wwwroot/quangit.pro",
  ISMD5_AWS_SSH_FINGERPRINT: "SHA256:itWAECcMBc95I0nI8EmY0GpZ/E+9WkzDsoDnuKUdTEo"
};

test("only the approved AWS target passes; stale VPS and incomplete settings fail before SSH", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-aws-target-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  function run(value) {
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    return spawnSync("python3", [guard, "--fixture", file], { encoding: "utf8", timeout: 5000 });
  }
  const ok = run(approved);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /no SSH login, no Docker operation/);
  for (const [key, value] of [
    ["SERVER_HOST", "103.173.226.136"],
    ["SERVER_USER", "unverified-user"],
    ["SERVER_USER", "root"],
    ["SERVER_PORT", "2222"],
    ["SERVER_PORT", 22],
    ["ISMD5_EXPECTED_DEPLOY_HOSTNAME", "interdata"],
    ["ISMD5_PRODUCTION_APP_DIR", "/tmp/unreviewed"],
    ["ISMD5_AWS_SSH_FINGERPRINT", "SHA256:untrusted"]
  ]) {
    const denied = run({ ...approved, [key]: value });
    assert.equal(denied.status, 2, key);
    assert.match(denied.stderr, /BLOCKED:/);
    assert(!denied.stderr.includes(String(value)), key + " must not disclose a secret setting");
  }
  const missing = { ...approved };
  delete missing.SERVER_HOST;
  assert.equal(run(missing).status, 2);
});

test("environment rejection does not disclose secret values", () => {
  const secret = "private-wrong-host-do-not-print";
  const r = spawnSync("python3", [guard, "--from-env"], {
    encoding: "utf8",
    timeout: 5000,
    env: { ...process.env, ...approved, SERVER_HOST: secret }
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /SERVER_HOST/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(secret));
});

test("deployment verifies AWS and its public SSH pin before connecting, with one Ubuntu test image", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  assert(workflow.indexOf("production-aws-target-guard.py") < workflow.indexOf("uses: appleboy/ssh-action"));
  assert.match(workflow, /fingerprint: \$\{\{ env\.ISMD5_AWS_SSH_FINGERPRINT \}\}/);
  assert.doesNotMatch(workflow, /hostname.*interdata/);
  assert.match(workflow, /ISMD5_EXPECTED_DEPLOY_HOSTNAME: ip-172-31-31-107/);
  assert.ok(workflow.includes("stage-github-read-token.py --cleanup"));
  const sshEnvironment = workflow.match(/envs: ([^\n]+)/)[1];
  assert.ok(sshEnvironment.includes("ISMD5_CI_CREDENTIAL_PATH"));
  assert.equal(sshEnvironment.includes("ISMD5_UPDATE_GITHUB_TOKEN"), false);

  const remoteScript = workflow.match(/          script: \|\n((?: {12}[^\n]*\n|\n)+)/)?.[1];
  assert(remoteScript);
  const syntax = spawnSync("bash", ["-n"], {
    encoding: "utf8",
    input: remoteScript.replace(/^            /gm, ""),
    timeout: 5000
  });
  assert.equal(syntax.status, 0, syntax.stderr);
  const deploy = fs.readFileSync(path.join(root, "deploy.sh"), "utf8");
  assert.match(deploy, /if \[ "\$OLD_COMMIT" = "\$NEW_COMMIT" \]; then\n\s+verify_production_target/);
  for (const file of ["ci.yml", "assistant-ci.yml"]) {
    const source = fs.readFileSync(path.join(root, ".github/workflows", file), "utf8");
    const jobSections = source.split("\njobs:\n")[1].split(/^  (?=[\w-]+:\n)/m);
    const isolated = jobSections.filter(job => file === "ci.yml" && job.startsWith("feature-admission:\n"));
    assert.equal(isolated.length, file === "ci.yml" ? 1 : 0);
    for (const job of isolated) {
      assert.match(job, /^    runs-on: \[self-hosted, Linux, X64, ismd5-admission-isolated\]$/m);
      assert.match(job, /github\.event_name == 'pull_request' && !github\.event\.pull_request\.draft/);
      assert.match(job, /needs\.native-contract\.outputs\.admission_backend == 'isolated'/);
    }
    const hostedJobs = jobSections.filter(job => !isolated.includes(job));
    const images = hostedJobs.flatMap(job => [...job.matchAll(/^    runs-on: ([^\n]+)/gm)].map(m => m[1].trim()));
    assert(images.length > 0, file);
    assert(
      images.every(image => image === "ubuntu-24.04"),
      file
    );
  }
});

test("AWS pin matches the independently verified ECDSA P-256 public host key", () => {
  const file = path.join(root, "ops/production/aws-host-ecdsa.pub");
  assert.match(fs.readFileSync(file, "utf8"), /^ecdsa-sha2-nistp256 /);
  const actual = execFileSync("ssh-keygen", ["-lf", file, "-E", "sha256"], { encoding: "utf8", timeout: 5000 });
  assert.equal(actual.trim().split(/\s+/)[1], approved.ISMD5_AWS_SSH_FINGERPRINT);
  assert.match(actual, /^256 .+\(ECDSA\)\s*$/);
});

test("Ubuntu sudo wrapper preserves validated parameters without evaluating their content", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aws-sudo-params-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, "sudo"),
    '#!/bin/bash\n[ "$1" = -n ] || exit 91\nshift\nexec env -i PATH=/usr/bin:/bin "$@"\n',
    {
      mode: 0o755
    }
  );
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const remote = workflow.match(/          script: \|\n((?: {12}[^\n]*\n|\n)+)/)[1].replace(/^            /gm, "");
  const guardAt = remote.indexOf('[ "$ISMD5_EXPECTED_DEPLOY_HOSTNAME"');
  const closeAt = remote.lastIndexOf("\n} </dev/null\nDEPLOY_ROOT");
  assert(guardAt > 0 && closeAt > guardAt);
  assert.match(remote, /sudo -n bash -s --/);
  const probe =
    remote.slice(0, guardAt) +
    "cat >/dev/null\n" +
    'printf "%s\\n" "$ISMD5_CI_VERIFIED_SHA" "$ISMD5_EXPECTED_DEPLOY_HOSTNAME" "$ISMD5_PRODUCTION_APP_DIR" "$ISMD5_DEPLOY_WORKFLOW" "$ISMD5_PRODUCTION_RUN_ID" "$ISMD5_PRODUCTION_RUN_ATTEMPT" "$UPDATE_GITHUB_REPOSITORY" "$ISMD5_CI_PUBLIC_SOURCE"' +
    remote.slice(closeAt);
  const marker = path.join(dir, "must-not-exist");
  const appDir = '/tmp/a space $(touch "' + marker + '")';
  const sha = "a".repeat(40),
    host = "ip-172-31-31-107";
  for (const [repo, publicSource, credential, allowed] of [
    ["previous-user/widget", "false", "", true],
    ["sample-team/widget", "true", "", true],
    ["previous-user/widget", "true", "", true],
    ["invalid source", "true", "", false],
    ["sample-team/widget", "true", "/tmp/staged-credential", false],
    ["sample-team/widget", "yes", "", false]
  ]) {
    const result = spawnSync("bash", ["-s"], {
      input: probe,
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        PATH: dir + path.delimiter + process.env.PATH,
        ISMD5_CI_VERIFIED_SHA: sha,
        ISMD5_EXPECTED_DEPLOY_HOSTNAME: host,
        ISMD5_PRODUCTION_APP_DIR: appDir,
        ISMD5_PRODUCTION_RUN_ID: "12345",
        ISMD5_PRODUCTION_RUN_ATTEMPT: "2",
        ISMD5_PRODUCTION_REPOSITORY: repo,
        ISMD5_CI_PUBLIC_SOURCE: publicSource,
        ISMD5_CI_CREDENTIAL_PATH: credential
      }
    });
    assert.equal(result.status, allowed ? 0 : 1, result.stderr);
    assert.deepEqual(
      result.stdout.trim().split("\n"),
      allowed ? [sha, host, appDir, "1", "12345", "2", repo, publicSource] : [""]
    );
  }
  assert.equal(fs.existsSync(marker), false);
});
