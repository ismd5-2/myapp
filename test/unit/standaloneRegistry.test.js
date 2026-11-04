"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { installerRegistryResponse } = require("../../ops/build-center/installer-registry");

test("anonymous registry serves only registered immutable content and cannot expose private files", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qit-registry-http-"));
  const body = Buffer.from("image-layer-fixture");
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  const commit = "a".repeat(40);
  const folder = path.join(root, "releases", commit, "oci/blobs/sha256");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, digest), body);
  fs.writeFileSync(
    path.join(root, "registry.json"),
    JSON.stringify({ schemaVersion: 1, blobs: { [`sha256:${digest}`]: { commit, size: body.length } }, manifests: {} })
  );
  const server = http.createServer((req, res) => {
    if (installerRegistryResponse(req, res, new URL(req.url, "http://localhost").pathname, root)) return;
    res.writeHead(401);
    res.end("Login required");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const request = route => fetch(`http://127.0.0.1:${server.address().port}${route}`);
  let response = await request("/v2/");
  assert.equal(response.status, 200);
  await response.text();
  response = await request(`/v2/quangit-standalone/blobs/sha256:${digest}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("docker-content-digest"), "sha256:" + digest);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);
  for (const route of [
    "/v2/quangit-standalone/tags/list",
    "/v2/quangit-standalone/blobs/sha256:" + "b".repeat(64),
    "/v2/quangit-standalone/manifests/sha256:" + digest
  ]) {
    response = await request(route);
    assert.equal(response.status, 404);
    await response.text();
  }
  response = await request("/builds.json");
  assert.equal(response.status, 401);
  await response.text();
  fs.unlinkSync(path.join(folder, digest));
  fs.symlinkSync("/etc/passwd", path.join(folder, digest));
  response = await request(`/v2/quangit-standalone/blobs/sha256:${digest}`);
  assert.equal(response.status, 404);
  await response.text();
  response = await fetch(`http://127.0.0.1:${server.address().port}/v2/quangit-standalone/blobs/sha256:${digest}`, {
    method: "PUT",
    body: "never upload"
  });
  assert.equal(response.status, 405);
  await response.text();
});

test("OCI graph validation and credential-isolated mirror regression", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_oci_mirror.py"],
    { cwd: path.resolve(__dirname, "../.."), encoding: "utf8", timeout: 60000 }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /OK/);
});
