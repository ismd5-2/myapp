"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { createServer } = require("../../ops/standalone-distribution/server");

for (const [label, file] of [
  ["external publication permit verifies real pinned Ed25519 signatures", "test_publication_permit.py"],
  ["Sigstore CLI and exact-build claim boundaries reject altered evidence", "test_sigstore_provenance.py"]
]) {
  test(label, () => {
    const result = spawnSync(
      "python3",
      ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", file],
      {
        cwd: path.resolve(__dirname, "../.."),
        encoding: "utf8",
        timeout: 60000,
        env: { ...process.env, GITHUB_REPOSITORY: "isbase64/myapp" }
      }
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /OK/);
  });
}

test("dedicated lab distribution serves only the existing public read-only handlers", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-distribution-test-"));
  const server = createServer(root);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const channel = await fetch(base + "/quangit-installer/latest.json");
  assert.equal(channel.status, 200);
  assert.equal((await channel.json()).status, "unavailable");
  assert.equal((await fetch(base + "/v2/")).status, 200);
  assert.equal((await fetch(base + "/install.sh", { method: "POST" })).status, 405);
  for (const route of [
    "/",
    "/login",
    "/builds.json",
    "/api/files/upload",
    "/publisher-private.pem",
    "/v2/quangit-standalone/tags/list"
  ]) {
    assert.equal((await fetch(base + route)).status, 404, route);
  }
});
