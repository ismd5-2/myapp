"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
const start = workflow.indexOf('            case "$(git remote get-url origin)" in');
const finish = workflow.indexOf("            git fetch origin main", start);
const migration = workflow.slice(start, finish);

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
  git("remote", "add", "origin", "git@github-quangit-aws:ismd5/myapp.git");
  const target = "git@github-quangit-aws:isbase64/myapp.git";
  for (const origin of [
    "git@github-quangit-aws:ismd5/myapp.git",
    target,
    "git@github-quangit-aws:attacker/myapp.git",
    "https://github.com/isbase64/myapp.git"
  ]) {
    git("remote", "set-url", "origin", origin);
    const r = spawnSync("bash", ["-euc", migration], { cwd: dir, encoding: "utf8" });
    if (origin.endsWith(":ismd5/myapp.git") || origin === target) {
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
  assert.match(portable, /IMAGE: ghcr\.io\/isbase64\/myapp/);
  assert.equal(
    (portable.match(/docker pull --platform linux\/amd64 "ghcr\.io\/ismd5\/myapp@\$previous_digest"/g) || []).length,
    3
  );
  for (const name of [
    "ghcr-cross-digest-rollback.sh",
    "ghcr-app-worker-rollback-lab.sh",
    "ghcr-source-to-digest-cutover-lab.sh"
  ]) {
    const source = fs.readFileSync(path.join(root, "scripts/ci", name), "utf8");
    assert.ok(source.includes('old="ghcr.io/ismd5/myapp@$old_digest"'));
    assert.ok(source.includes('new="ghcr.io/isbase64/myapp@$new_digest"'));
    assert.ok(source.includes('verify "$old" "$old_sha" https://github.com/ismd5/myapp'));
    assert.ok(source.includes('verify "$new" "$new_sha" https://github.com/isbase64/myapp'));
    assert.ok(source.includes("b851379fa3f09b6f9eca0d05b477e61dd34b7aea"));
    assert.ok(source.includes("sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660"));
  }
});
