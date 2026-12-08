"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const preview = require("../../services/codeEditorPreview");
const { createGateway, isSandboxAddress } = require("../../scripts/code-editor-preview-gateway.cjs");

test("private preview includes runtime paths and marks infrastructure changes as pending", () => {
  const files = [
    { path: "public/custom.js", beforeHash: "a".repeat(64), base64: null },
    { path: "services/service.cjs", beforeHash: null, base64: "eA==" },
    { path: "views/page.ejs", beforeHash: null, base64: "eA==" },
    { path: "admin-assets/css/theme.css", beforeHash: null, base64: "YQ==" },
    { path: "views/.private/template.ejs", beforeHash: null, base64: "eA==" },
    { path: "package-lock.json", beforeHash: null, base64: "eA==" },
    { path: "scripts/update-agent.php", beforeHash: null, base64: "eA==" }
  ];
  const baseline = { baseSha: "c".repeat(40), files };
  const result = preview.snapshot(baseline, baseline.baseSha);
  assert.deepEqual(result.files, files.slice(0, 4));
  assert.deepEqual(
    result.pending,
    files.slice(4).map(file => file.path)
  );
  const updated = preview.snapshot({ ...baseline, files: files.slice(0, -1) }, baseline.baseSha);
  assert.equal(updated.revision, result.revision);
  assert.notEqual(updated.releaseRevision, result.releaseRevision);
  assert.equal(preview.can({ role: "user" }), false);
});

test("preview gateway requires a one-use handoff and revalidates the session", async t => {
  const adminOrigin = "https://admin.example.com";
  const previewOrigin = "https://preview.example.com";
  const ticket = "a".repeat(64);
  const grant = "b".repeat(64);
  const expires = Date.now() + 60000;
  let accepted = false;
  let revoked = false;
  const server = createGateway({
    adminOrigin,
    previewOrigin,
    async control(kind, token) {
      if (kind === "ticket" && !accepted && token === ticket) {
        accepted = true;
        return { origin: previewOrigin, expires, grant };
      }
      if (kind === "grant" && token === grant && !revoked)
        return { origin: previewOrigin, expires, address: "172.24.0.2", status: "ready" };
      return null;
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const prefix = "/__editor-preview/";
  const request = (path, headers = {}, body) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method: body ? "POST" : "GET",
          headers: { host: "preview.example.com", ...headers }
        },
        res => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", value => {
            text += value;
          });
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
        }
      );
      req.on("error", reject);
      req.end(body);
    });

  const post = origin => request(prefix + "session", { origin }, "ticket=" + ticket);
  assert.equal((await request(prefix + "view")).status, 403);
  assert.equal((await post("https://other.example.com")).status, 403);
  const first = await post(adminOrigin);
  assert.equal(first.status, 200);
  assert.match(first.headers["set-cookie"][0], /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(first.headers["cache-control"], "private, no-store");
  assert.ok(!first.text.includes(grant));
  assert.equal((await post(adminOrigin)).status, 403);
  const cookie = first.headers["set-cookie"][0].split(";")[0];
  assert.equal((await request(prefix + "view", { cookie })).status, 200);
  revoked = true;
  assert.equal((await request(prefix + "view", { cookie })).status, 403);
  assert.ok(!isSandboxAddress("127.0.0.1"));
  assert.ok(!isSandboxAddress("169.254.169.254"));
  assert.ok(!isSandboxAddress("8.8.8.8"));
});
