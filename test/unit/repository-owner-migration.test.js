"use strict";
require("../helpers/repository-env");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
const start = workflow.indexOf("            TARGET_ORIGIN=");
const finish = workflow.indexOf("            git fetch origin main", start);
const migration = workflow.slice(start, finish);

test("AWS preflight supplies canonical repo to an installed verifier and preserves gate failures", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owner-ci-context-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const stubs = {
    hostname: "#!/bin/bash\nprintf '%s\\n' ip-172-31-31-107\n",
    git: `#!/bin/bash
case "$1" in
  fetch) exit 0 ;;
  rev-parse) printf '%s\\n' "$MIGRATION_TEST_SHA" ;;
  archive) tar -cf - --files-from /dev/null ;;
  *) exit 66 ;;
esac
`,
    php: `#!/bin/bash
set -eu
test "$1" = /www/server/app-update/verify-release-ci.php
test "$2" = "$MIGRATION_TEST_SHA"
test "$UPDATE_GITHUB_REPOSITORY" = previous-team/widget
test "$(cat "$UPDATE_GITHUB_TOKEN_FILE")" = fixture-token-kept-private
printf '%s\\n' verifier >> "$MIGRATION_TEST_LOG"
test "${"${MIGRATION_TEST_CI_FAIL:-0}"}" = 0
`,
    python3: `#!/bin/bash
set -eu
test "$UPDATE_GITHUB_REPOSITORY" = previous-team/widget
test "$4" = --preflight
printf '%s\\n' controller >> "$MIGRATION_TEST_LOG"
`
  };
  for (const [name, body] of Object.entries(stubs)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  const tokenFile = path.join(dir, "fixture-token");
  fs.writeFileSync(tokenFile, "fixture-token-kept-private", { mode: 0o600 });
  const source = fs.readFileSync(path.join(root, "deploy.sh"), "utf8");
  const script = path.join(dir, "deploy.sh");
  fs.writeFileSync(script, source.replace('APP_DIR="/www/wwwroot/quangit.pro"', "APP_DIR=" + JSON.stringify(dir)));
  const log = path.join(dir, "calls");
  const sha = "a".repeat(40);
  for (const fail of ["0", "1"]) {
    fs.writeFileSync(log, "");
    const result = spawnSync("bash", [script, "--target", sha, "--preflight"], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        UPDATE_GITHUB_REPOSITORY: "previous-team/widget",
        UPDATE_GITHUB_TOKEN_FILE: tokenFile,
        MIGRATION_TEST_SHA: sha,
        MIGRATION_TEST_LOG: log,
        MIGRATION_TEST_CI_FAIL: fail
      },
      encoding: "utf8"
    });
    assert.equal(result.status, fail === "0" ? 0 : 1, result.stderr);
    assert.equal(fs.readFileSync(log, "utf8"), fail === "0" ? "verifier\ncontroller\n" : "verifier\n");
    assert.equal(fs.readFileSync(tokenFile, "utf8"), "fixture-token-kept-private");
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-token-kept-private/);
  }
});

test("reviewed deployment migrates only the exact legacy SSH origin and preserves the key alias", t => {
  assert.ok(start > 0 && finish > start);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owner-transfer-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  function git(...args) {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  }
  git("init", "-q");
  git("remote", "add", "origin", "git@github-quangit-aws:previous-team/widget.git");
  const target = "git@github-quangit-aws:previous-user/widget.git";
  const script = migration.replace("/www/backup/app-updates/production/provision.json", "./provision.fixture.json");
  fs.writeFileSync(
    path.join(dir, "provision.fixture.json"),
    JSON.stringify({ activeRepositoryId: 78102345, previousRepository: "previous-team/widget" })
  );
  for (const origin of [
    "git@github-quangit-aws:previous-team/widget.git",
    "git@github-quangit-aws:example-dev/widget.git",
    "git@github-quangit-aws:other/widget.git",
    "git@github-quangit-aws:previous-team/other.git",
    target,
    "git@github-quangit-aws:attacker/widget.git",
    "https://github.com/previous-team/widget.git"
  ]) {
    git("remote", "set-url", "origin", origin);
    const r = spawnSync("bash", ["-euc", script], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, UPDATE_GITHUB_REPOSITORY: "previous-user/widget" }
    });
    // Require the exact protected source record even on the trusted host.
    if (origin === target || origin === "git@github-quangit-aws:previous-team/widget.git") {
      assert.equal(r.status, 0, r.stderr);
      assert.equal(git("remote", "get-url", "origin"), target);
    } else {
      assert.notEqual(r.status, 0);
      assert.equal(git("remote", "get-url", "origin"), origin);
    }
  }
});

test("new image publication leaves the certified historical rollback namespace intact", () => {
  const portable = fs.readFileSync(path.join(root, ".github/workflows/portable-build-ghcr.yml"), "utf8");
  assert.match(portable, /IMAGE=ghcr\.io\/%s/);
  assert.match(portable, /vars\.GHCR_ROLLBACK_REPOSITORY/);
  const certificate = fs.readFileSync(path.join(root, "scripts/ci/ghcr-rollback-source.sh"), "utf8");
  assert.match(certificate, /GHCR_ROLLBACK_REPOSITORY:-\$\{GITHUB_REPOSITORY/);
  assert.ok(
    portable.indexOf("Verify historical rollback image access") <
      portable.indexOf("Build and push immutable release image and portable cache")
  );
  assert.equal(
    (portable.match(/docker image inspect "ghcr\.io\/\$\{rollback_repository,,\}@\$previous_digest"/g) || []).length,
    3
  );
  for (const name of [
    "ghcr-cross-digest-rollback.sh",
    "ghcr-app-worker-rollback-lab.sh",
    "ghcr-source-to-digest-cutover-lab.sh"
  ]) {
    const source = fs.readFileSync(path.join(root, "scripts/ci", name), "utf8");
    assert.ok(source.includes('old="ghcr.io/${rollback_repository,,}@$old_digest"'));
    assert.ok(source.includes('new="ghcr.io/${GITHUB_REPOSITORY,,}@$new_digest"'));
    assert.ok(source.includes('verify "$old" "$old_sha" "https://github.com/$rollback_repository"'));
    assert.ok(
      source.includes('verify "$new" "$new_sha" "https://github.com/${GITHUB_REPOSITORY:?GitHub repository required}"')
    );
    assert.match(source, /ghcr-rollback-source\.sh/);
    assert.match(source, /old_sha" == "\$previous_sha"/);
    assert.match(source, /old_digest" == "\$previous_digest"/);
    assert.ok(certificate.includes("b851379fa3f09b6f9eca0d05b477e61dd34b7aea"));
    assert.ok(certificate.includes("sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660"));
  }
});

test("AWS rollout bridges an older verifier with a temporary App token", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owner-app-ci-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const bin = path.join(dir, "bin");
  const runtime = path.join(dir, "runtime");
  const vault = path.join(runtime, "production-vault");
  fs.mkdirSync(bin);
  fs.mkdirSync(vault, { recursive: true });
  fs.writeFileSync(path.join(vault, "github-app.json"), "{}");
  fs.writeFileSync(path.join(runtime, "verify-release-ci.php"), "<?php // installed legacy verifier");
  const stubs = {
    hostname: "#!/bin/bash\nprintf '%s\\n' ip-172-31-31-107\n",
    git: `#!/bin/bash
case "$1" in
  fetch) exit 0 ;;
  rev-parse) printf '%s\\n' "$MIGRATION_TEST_SHA" ;;
  archive) tar -cf - --files-from /dev/null ;;
  *) exit 66 ;;
esac
`,
    php: `#!/bin/bash
set -eu
if [ "$1" = -r ]; then
  [ "$4" = old-user/widget ]
  [ "$(umask)" = 0077 ]
  printf '%s\\n' mint >> "$MIGRATION_TEST_LOG"
  [ "$MIGRATION_TEST_APP_FAIL" = 0 ] || exit 1
  printf '%s' app-fixture-token > "$5"
  printf '%s' "$5" > "$MIGRATION_TEST_TEMP_PATH"
else
  [ "$2" = "$MIGRATION_TEST_SHA" ]
  [ "$(cat "$UPDATE_GITHUB_TOKEN_FILE")" = app-fixture-token ]
  printf '%s\\n' verifier >> "$MIGRATION_TEST_LOG"
fi
`,
    python3: `#!/bin/bash
set -eu
[ "$(cat "$UPDATE_GITHUB_TOKEN_FILE")" = app-fixture-token ]
printf '%s\\n' controller >> "$MIGRATION_TEST_LOG"
`
  };
  for (const [name, body] of Object.entries(stubs)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  const source = fs.readFileSync(path.join(root, "deploy.sh"), "utf8");
  const script = path.join(dir, "deploy.sh");
  fs.writeFileSync(
    script,
    source
      .replace('APP_DIR="/www/wwwroot/quangit.pro"', "APP_DIR=" + JSON.stringify(dir))
      .replaceAll("/www/server/app-update", runtime)
  );
  const log = path.join(dir, "calls");
  const temporary = path.join(dir, "temporary-token-path");
  const token = path.join(runtime, "github-token");
  fs.writeFileSync(token, "legacy-fixture-token", { mode: 0o600 });
  const sha = "a".repeat(40);
  for (const fail of ["0", "1"]) {
    fs.writeFileSync(log, "");
    const result = spawnSync("bash", [script, "--target", sha, "--preflight"], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        UPDATE_GITHUB_REPOSITORY: "old-user/widget",
        ISMD5_DEPLOY_WORKFLOW: "1",
        UPDATE_GITHUB_TOKEN_FILE: token,
        MIGRATION_TEST_SHA: sha,
        MIGRATION_TEST_LOG: log,
        MIGRATION_TEST_TEMP_PATH: temporary,
        MIGRATION_TEST_APP_FAIL: fail
      },
      encoding: "utf8"
    });
    assert.equal(result.status, fail === "0" ? 0 : 1, result.stderr);
    assert.equal(fs.readFileSync(log, "utf8"), fail === "0" ? "mint\nverifier\ncontroller\n" : "mint\n");
    assert.equal(fs.readFileSync(token, "utf8"), "legacy-fixture-token");
    assert.equal(fs.existsSync(fs.readFileSync(temporary, "utf8")), false);
    assert.doesNotMatch(result.stdout + result.stderr, /app-fixture-token|legacy-fixture-token/);
  }
});
