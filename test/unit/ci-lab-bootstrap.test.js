"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const bootstrap = require("../../scripts/ci-lab-bootstrap.cjs");
const sourceSha = "a".repeat(40);
const data = Buffer.from("synthetic artifact");
const hash = createHash("sha256").update(data).digest("hex");
const row = {
  id: "node",
  version: "22.0.0",
  sha256: hash,
  source: "https://nodejs.org/dist/v22.0.0/node-v22.0.0-linux-x64.tar.xz"
};
const pin = id => ({ id, version: "8", sha256: hash, source: "oci://docker.io/library/" + id + "@sha256:" + hash });
const lock = inputs => ({ schema: 1, repositoryId: 1414460988, sourceSha, inputs });
function temp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ldr-bootstrap-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
test("input verifier checks actual bytes, not just digest syntax", t => {
  const d = temp(t);
  fs.writeFileSync(path.join(d, "node.tar.xz"), data);
  assert.equal(bootstrap.verifyInputs(d, lock([row]), sourceSha)[0].status, "verified-local-bytes");
  fs.writeFileSync(path.join(d, "node.tar.xz"), "modified");
  assert.throws(() => bootstrap.verifyInputs(d, lock([row]), sourceSha), /digest_mismatch/);
});
test("wrong repository, wrong SHA, untrusted origin and symlink inputs rejected", t => {
  const d = temp(t);
  const f = path.join(d, "node.tar.xz");
  fs.symlinkSync("/dev/null", f);
  assert.throws(() => bootstrap.verifyInputs(d, lock([row]), sourceSha));
  assert.throws(() => bootstrap.verifyInputs(d, { ...lock([row]), repositoryId: 1 }, sourceSha), /lock_invalid/);
  assert.throws(() => bootstrap.verifyInputs(d, lock([row]), "b".repeat(40)), /lock_invalid/);
  assert.throws(
    () => bootstrap.verifyInputs(d, lock([{ ...row, source: "https://example.com/node.tar.xz" }]), sourceSha),
    /url_invalid/
  );
});
test("fixture recipe is digest pinned, ephemeral and loopback-only", () => {
  const l = lock([pin("mongo"), pin("redis")]);
  const result = bootstrap.fixtureRecipe(l, sourceSha, "full-ci", { mongo: 37017, redis: 36379 }, "qit-ldr-test123");
  assert.equal(result.services.mongo.image, "docker.io/library/mongo@sha256:" + hash);
  assert.deepEqual(result.services.mongo.ports, ["127.0.0.1:37017:27017"]);
  assert.ok(result.services.mongo.tmpfs.includes("/data/db"));
  assert.equal(result.services.redis.restart, "no");
  assert.throws(
    () => bootstrap.fixtureRecipe(l, sourceSha, "ui", { mongo: 37017, redis: 36379 }, "qit-ldr-test123"),
    /role_forbidden/
  );
  assert.throws(
    () => bootstrap.fixtureRecipe(l, sourceSha, "full-ci", { mongo: 1, redis: 36379 }, "qit-ldr-test123"),
    /ports_invalid/
  );
});
test("source verification rejects a dirty or mismatched checkout and validates all registry paths", t => {
  const d = temp(t);
  const git = (...args) =>
    execFileSync("git", ["-C", d, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/issbase64/myapp.git");
  fs.mkdirSync(path.join(d, "ops"));
  fs.mkdirSync(path.join(d, "test"));
  const files = Array.from({ length: 600 }, (_, i) => "test/" + i + ".test.js");
  for (const name of files) fs.writeFileSync(path.join(d, name), "// synthetic\n");
  fs.writeFileSync(path.join(d, "ops/ci-test-registry.json"), JSON.stringify({ schema: 1, files }));
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "synthetic");
  const expected = {
    repositoryId: 1414460988,
    repository: "issbase64/myapp",
    sha: git("rev-parse", "HEAD"),
    tree: git("rev-parse", "HEAD^{tree}"),
    registryBlob: git("rev-parse", "HEAD:ops/ci-test-registry.json")
  };
  assert.equal(bootstrap.verifySource(d, expected).registryCount, 600);
  assert.throws(() => bootstrap.verifySource(d, { ...expected, tree: "b".repeat(40) }), /tree_mismatch/);
  fs.writeFileSync(path.join(d, ".git/info/exclude"), "ignored.txt\n");
  fs.writeFileSync(path.join(d, "ignored.txt"), "dirty");
  assert.throws(() => bootstrap.verifySource(d, expected), /checkout_dirty/);
  fs.unlinkSync(path.join(d, "ignored.txt"));
  fs.writeFileSync(path.join(d, "untracked"), "dirty");
  assert.throws(() => bootstrap.verifySource(d, expected), /checkout_dirty/);
});
