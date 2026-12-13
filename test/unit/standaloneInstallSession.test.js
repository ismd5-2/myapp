"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

test("first-install session uses y/n and browser setup while preserving HTTPS ownership", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_install_session.py"],
    {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      timeout: 60000
    }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /OK/);
});

for (const suite of ["test_install_recovery.py", "test_web_setup_acceptance.py"]) {
  test(`owned recovery and existing web setup regressions: ${suite}`, () => {
    const result = spawnSync(
      "python3",
      ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", suite],
      { cwd: path.resolve(__dirname, "../.."), encoding: "utf8", timeout: 60000 }
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /OK/);
  });
}

test("dedicated installer runtime never publishes or uses production credentials", () => {
  const workflow = fs.readFileSync(
    path.resolve(__dirname, "../../.github/workflows/standalone-install-acceptance.yml"),
    "utf8"
  );
  assert.match(workflow, /branches:\n      - ["']feat\/standalone-complete-install["']/);
  assert.match(workflow, /push: false/);
  assert.match(workflow, /load: true/);
  assert.match(workflow, /ci_first_admin_acceptance\.py/);
  assert.doesNotMatch(workflow, /secrets\.|packages:\s*write|attestations:\s*write|docker\/login-action|ssh-action/);
});

test("network acceptance permits dedicated isolated branches and rejects other contexts before Docker", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-network-guard-"));
  const marker = path.join(dir, "docker-called");
  const sha = "a".repeat(40);
  const script = path.resolve(__dirname, "../../standalone-installer/ci_network_acceptance.sh");
  try {
    fs.writeFileSync(path.join(dir, "docker"), '#!/bin/sh\nprintf reached > "$GUARD_MARKER"\nexit 73\n', {
      mode: 0o700
    });
    fs.writeFileSync(path.join(dir, "python3"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    const base = {
      PATH: dir + path.delimiter + process.env.PATH,
      GUARD_MARKER: marker,
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "example-dev/widget",
      GITHUB_REPOSITORY_ID: "78102345",
      GITHUB_SHA: sha,
      SOURCE_SHA: sha,
      APP_IMAGE: "ismd5-pr310-ci:" + sha,
      RUNNER_TEMP: dir
    };
    for (const branch of [
      "standalone-installer-core-dryrun",
      "standalone-complete-install",
      "standalone-private-release-permit",
      "standalone-setup-recovery",
      "standalone-private-evidence-transport",
      "standalone-recovery-checkpoint"
    ]) {
      const result = spawnSync("bash", [script], {
        env: { ...base, GITHUB_REF: "refs/heads/feat/" + branch },
        encoding: "utf8",
        timeout: 10000
      });
      assert.equal(result.status, 73, result.stderr);
      assert.equal(fs.readFileSync(marker, "utf8"), "reached");
      fs.unlinkSync(marker);
    }
    for (const override of [
      { GITHUB_REF: "refs/heads/main" },
      { GITHUB_REF: "refs/heads/feat/unrelated" },
      { GITHUB_REPOSITORY: "fork" },
      { GITHUB_REPOSITORY: "prior-org" },
      { GITHUB_REPOSITORY_ID: "0" },
      { GITHUB_REPOSITORY_ID: "1+2" },
      { GITHUB_ACTIONS: "false" },
      { SOURCE_SHA: "b".repeat(40) },
      { APP_IMAGE: "some-other-image:" + sha }
    ]) {
      const result = spawnSync("bash", [script], {
        env: { ...base, GITHUB_REF: "refs/heads/feat/standalone-complete-install", ...override },
        encoding: "utf8",
        timeout: 10000
      });
      assert.notEqual(result.status, 0);
      assert.equal(fs.existsSync(marker), false);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
