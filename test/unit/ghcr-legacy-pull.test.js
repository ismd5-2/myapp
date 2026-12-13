"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const script = path.resolve(__dirname, "../../scripts/ci/ghcr-legacy-pull.sh");
const secret = "fixture-private-legacy-token-do-not-log";
const image = "ghcr.io/previous-team/widget@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660";
const revision = "b851379fa3f09b6f9eca0d05b477e61dd34b7aea";
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-registry-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  const original = path.join(dir, "original-config");
  fs.mkdirSync(bin);
  fs.mkdirSync(original);
  fs.writeFileSync(path.join(original, "config.json"), "fixture-job-write-token-unchanged");
  const log = path.join(dir, "calls");
  fs.writeFileSync(log, "");
  const stubs = {
    hostname: '#!/bin/sh\nprintf "%s\\n" "${LEGACY_TEST_HOST:-quangpro}"\n',
    id: '#!/bin/sh\nprintf "%s\\n" "${LEGACY_TEST_USER:-ismd5-builder}"\n',
    docker: `#!/usr/bin/env node
const fs=require("node:fs");const a=process.argv.slice(2);const mode=process.env.LEGACY_TEST_MODE;
fs.appendFileSync(process.env.LEGACY_TEST_LOG,JSON.stringify(a)+"\\n");
const config=a[a.indexOf("--config")+1];
if(!a.includes("--host=unix:///var/run/docker.sock") || !config)process.exit(90);
if(a.includes("login")){
 const input=fs.readFileSync(0,"utf8").trim();
 if(input!==process.env.LEGACY_TEST_SECRET || a[a.indexOf("--username")+1]!=="previous-team" || !a.includes("--password-stdin"))process.exit(91);
 fs.writeFileSync(config+"/config.json",input,{mode:0o600});
 if(mode==="login-fail"){process.stderr.write(input);process.exit(8);}
}else if(a.includes("pull")){
 if(a[a.length-1]!==process.env.LEGACY_TEST_IMAGE || !a.includes("linux/amd64"))process.exit(92);
 if(mode==="pull-fail"){process.stderr.write(process.env.LEGACY_TEST_SECRET);process.exit(9);}
}else if(a.includes("inspect")){
 const fmt=a[a.indexOf("--format")+1];
 if(fmt.includes("revision"))process.stdout.write(mode==="wrong-revision"?"f".repeat(40):process.env.LEGACY_TEST_REVISION);
 else if(fmt.includes("source"))process.stdout.write(mode==="wrong-source"?"https://github.com/example-dev/widget":"https://github.com/previous-team/widget");
 else process.stdout.write(mode==="wrong-platform"?"linux/arm64":"linux/amd64");
}else process.exit(93);
`
  };
  for (const [name, body] of Object.entries(stubs)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  function run(change = {}) {
    fs.writeFileSync(log, "");
    const result = spawnSync("bash", [script], {
      env: {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        DOCKER_CONFIG: original,
        RUNNER_TEMP: dir,
        GITHUB_REPOSITORY: "example-dev/widget",
        GHCR_ROLLBACK_REPOSITORY: "previous-team/widget",
        GITHUB_REPOSITORY_ID: "78102345",
        GITHUB_REF: "refs/heads/main",
        GITHUB_SHA: "a".repeat(40),
        TARGET_SHA: "a".repeat(40),
        GHCR_LEGACY_READ_TOKEN: secret,
        LEGACY_TEST_SECRET: secret,
        LEGACY_TEST_LOG: log,
        LEGACY_TEST_IMAGE: image,
        LEGACY_TEST_REVISION: revision,
        ...change
      },
      encoding: "utf8",
      timeout: 10000
    });
    const calls = fs.readFileSync(log, "utf8");
    assert.doesNotMatch(result.stdout + result.stderr + calls, new RegExp(secret));
    assert.equal(fs.readFileSync(path.join(original, "config.json"), "utf8"), "fixture-job-write-token-unchanged");
    assert.deepEqual(
      fs.readdirSync(dir).filter(n => n.startsWith("qit-legacy-pull.")),
      []
    );
    return { ...result, calls: calls.trim() ? calls.trim().split("\n").map(JSON.parse) : [] };
  }
  return { run };
}
test("legacy pull uses stdin-only read credential, fixed digest and temporary config without changing job auth", t => {
  const r = fixture(t).run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.filter(a => a.includes("login")).length, 1);
  assert.equal(r.calls.filter(a => a.includes("pull")).length, 1);
  assert.equal(r.calls.filter(a => a.includes("inspect")).length, 3);
  assert.match(r.stdout, /original source identity verified/);
});
test("an explicitly pinned previous release is checked as one immutable pair", t => {
  const { run } = fixture(t);
  const sha = "b".repeat(40),
    digest = "sha256:" + "c".repeat(64);
  const complete = {
    GHCR_ROLLBACK_SHA: sha,
    GHCR_ROLLBACK_DIGEST: digest,
    LEGACY_TEST_REVISION: sha,
    LEGACY_TEST_IMAGE: image.split("@")[0] + "@" + digest
  };
  const result = run(complete);
  assert.equal(result.status, 0, result.stderr);
  for (const change of [
    { GHCR_ROLLBACK_SHA: "" },
    { GHCR_ROLLBACK_DIGEST: "" },
    { GHCR_ROLLBACK_REPOSITORY: "org/.." },
    { GHCR_ROLLBACK_DIGEST: "latest" },
    { GHCR_ROLLBACK_SHA: "a".repeat(40) }
  ]) {
    const failure = run({ ...complete, ...change });
    assert.notEqual(failure.status, 0);
    assert.equal(failure.calls.length, 0);
  }
});
test("an initial image without a previous release cannot issue release evidence", () => {
  const wf = fs.readFileSync(path.resolve(__dirname, "../../.github/workflows/portable-build-ghcr.yml"), "utf8");
  assert.match(wf, /id: baseline\n\s+if: env.GHCR_ROLLBACK_REPOSITORY/);
  assert.match(wf, /id: manifest\n\s+if: steps.baseline.outcome == 'success'/);
  assert.match(wf, /needs.build.outputs.certified == 'true'/);
  assert.equal(wf.match(/if: steps.baseline.outcome == 'success'/g).length, 4);
});
test("missing legacy secret, wrong runner and wrong repository or SHA fail before registry access", t => {
  const f = fixture(t);
  for (const change of [
    { GHCR_LEGACY_READ_TOKEN: "" },
    { GHCR_LEGACY_READ_TOKEN: "unsafe\nvalue" },
    { LEGACY_TEST_USER: "ismd5-runner" },
    { LEGACY_TEST_HOST: "production" },
    { GITHUB_REPOSITORY_ID: "invalid" },
    { GITHUB_REF: "refs/heads/feature" },
    { TARGET_SHA: "b".repeat(40) }
  ]) {
    const r = f.run(change);
    assert.notEqual(r.status, 0);
    assert.deepEqual(r.calls, []);
  }
});
test("failed login or pull hides private registry diagnostics and always removes its credential config", t => {
  const f = fixture(t);
  for (const mode of ["login-fail", "pull-fail"]) {
    const r = f.run({ LEGACY_TEST_MODE: mode });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /legacy_registry_authentication_failed|legacy_digest_pull_failed/);
  }
});
test("historical image rejects changed SHA, relabeled owner and wrong platform", t => {
  const f = fixture(t);
  for (const mode of ["wrong-revision", "wrong-source", "wrong-platform"]) {
    const r = f.run({ LEGACY_TEST_MODE: mode });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /historical_image_identity_mismatch/);
  }
});
