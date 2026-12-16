"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const http = require("node:http");
const preview = require("../../services/codeEditorPreview");
const provision = require("../../services/codeEditorPreviewSetup");
const provisioningConfig = require("../../services/codeEditorPreviewConfig");
const { createGateway, isSandboxAddress } = require("../../scripts/code-editor-preview-gateway.cjs");

test("host and web preview setup use the same DNS constraints", () => {
  const target = {
    adminOrigin: "https://example.org",
    managedOrigin: "https://preview.example.org",
    zoneName: "example.org"
  };
  assert.equal(provisioningConfig.validTarget(target), true);
  for (const change of [
    { managedOrigin: "https://preview.other.org" },
    { managedOrigin: "https://user@preview.example.org" },
    { managedOrigin: "http://preview.example.org" },
    { zoneName: "other.org" },
    { adminOrigin: "https://example.org/path" }
  ])
    assert.equal(provisioningConfig.validTarget({ ...target, ...change }), false);
});

test("automatic preview DNS is scoped to Production and never overwrites a conflicting record", () => {
  const prod = { NODE_ENV: "production", APP_URL: "https://quangit.pro/" };
  assert.equal(provisioningConfig.origin(prod), "https://preview.quangit.pro");
  assert.equal(provisioningConfig.origin({ ...prod, STAGING_SANDBOX: "true" }), "");
  assert.equal(provisioningConfig.origin({ ...prod, APP_URL: "https://test.quangit.pro" }), "");
  const apex = [{ type: "A", proxied: true }];
  const { record } = provision.desiredRecord(apex, []);
  assert.deepEqual(record, {
    name: "preview.quangit.pro",
    type: "CNAME",
    content: "quangit.pro",
    proxied: true,
    ttl: 1
  });
  assert.equal(provision.desiredRecord(apex, [{ ...record, id: "existing" }]).existing, true);
  assert.throws(
    () => provision.desiredRecord(apex, [{ ...record, content: "other.example" }]),
    /preview_setup_conflict/
  );
  assert.throws(() => provision.desiredRecord([...apex, { type: "AAAA", proxied: false }], []), /preview_setup_dns/);
});

test("automatic preview checks the host before DNS and waits for public resolution before provisioning", async t => {
  const operations = require("../../services/cloudflareManagerOperations");
  const zones = require("../../services/cloudflareManagerZones");
  const updates = require("../../services/systemUpdates");
  const account = "a".repeat(24);
  const session = "b".repeat(24);
  const progress = [];
  const changed = [];
  let handler;
  let resolves = false;
  let hostReady = false;
  let record;
  t.mock.method(provisioningConfig, "automatic", () => true);
  t.mock.method(require("../../services/jobQueue"), "register", (_name, run) => (handler = run));
  t.mock.method(require("../../models/CoreJob"), "updateOne", async (filter, write) => {
    assert.equal(filter.runToken, "current-worker");
    progress.push(write.$set.progress.step);
    return { matchedCount: 1 };
  });
  t.mock.method(require("../../models/User"), "findById", () => ({
    lean: async () => ({ _id: account, role: "admin" })
  }));
  t.mock.method(require("../../services/adminPermissions"), "can", () => true);
  t.mock.method(require("../../services/accountControl"), "assertAccess", () => {});
  t.mock.method(require("../../models/AuthSession"), "findOne", () => ({
    select: () => ({ lean: async () => ({ adminDevice: "c".repeat(24) }) })
  }));
  t.mock.method(require("../../models/AdminTrustedDevice"), "exists", async () => true);
  t.mock.method(zones, "get", async () => ({ name: "quangit.pro", dnsEnabled: true, dnsToken: "encrypted" }));
  t.mock.method(zones, "siblings", async (_zone, name) =>
    name === "quangit.pro" ? [{ type: "A", proxied: true }] : record ? [record] : []
  );
  t.mock.method(updates, "run", async command => {
    const action = command.split(" ").at(-1);
    changed.push(action);
    return { ready: hostReady };
  });
  t.mock.method(operations, "preview", async (_req, _zone, input) => {
    changed.push("dns-preview");
    record = input.record;
    return { id: "operation" };
  });
  t.mock.method(operations, "confirm", async () => {
    changed.push("dns-confirm");
    return { state: "saved" };
  });
  t.mock.method(require("node:dns").promises.Resolver.prototype, "resolve4", async () =>
    resolves ? ["192.0.2.1"] : []
  );
  provision.register();
  const run = () =>
    handler(
      { account, session, zoneId: "zone" },
      { id: "c".repeat(24), attempt: 1, runToken: "current-worker", assertLease() {} }
    );
  await assert.rejects(run, /preview_setup_host/);
  assert.deepEqual(changed.splice(0), ["provision-check"]);
  assert.deepEqual(progress.splice(0), ["account", "host"]);
  hostReady = true;
  await assert.rejects(run, /preview_setup_dns_pending/);
  assert.deepEqual(changed.splice(0), ["provision-check", "dns-preview", "dns-confirm"]);
  assert.deepEqual(progress.splice(0), ["account", "host", "dns", "resolution"]);
  resolves = true;
  assert.deepEqual(await run(), { origin: "https://preview.quangit.pro" });
  assert.deepEqual(changed, ["provision-check", "provision"]);
  assert.deepEqual(progress, ["account", "host", "dns", "resolution", "images", "access"]);
});

test(
  "HTTPS verification retries a connection error and checks private gateway headers",
  {
    skip: Boolean(spawnSync("php", ["-v"]).error)
  },
  () => {
    const script = String.raw`
    require $argv[1];
    $calls = 0;
    function aoTry($run) { try { return ['data' => $run()]; } catch (Throwable $error) { return []; } }
    function aoCommand($args, $timeout) {
      global $calls;
      $calls++;
      if ($calls === 1) throw new RuntimeException('temporary_connect_failure');
      return "HTTP/2 403 \r\nX-ISMD5-Preview: gateway\r\nCache-Control: private, no-store";
    }
    editorPreviewVerifyHttps([]);
    echo $calls;
  `;
    assert.equal(
      execFileSync("php", ["-r", script, path.resolve(__dirname, "../../scripts/code-editor-preview-setup.php")], {
        encoding: "utf8"
      }),
      "2"
    );
  }
);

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
  const backend = preview.backendRevision(result.files);
  assert.equal(preview.backendRevision(result.files.slice(1)), backend);
  assert.equal(preview.backendRevision(result.files.slice(2)), "base");
  assert.notEqual(preview.backendRevision([{ ...files[1], base64: "YQ==" }]), backend);
  assert.deepEqual(
    result.pending,
    files.slice(4).map(file => file.path)
  );
  const updated = preview.snapshot({ ...baseline, files: files.slice(0, -1) }, baseline.baseSha);
  assert.equal(updated.revision, result.revision);
  assert.notEqual(updated.releaseRevision, result.releaseRevision);
  assert.equal(preview.can({ role: "user" }), false);
});

test(
  "editor-built preview requires the running source digest and Git parent",
  {
    skip: Boolean(spawnSync("php", ["-v"]).error)
  },
  t => {
    const dir = mkdtempSync(path.join(tmpdir(), "preview-source-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Preview test", "-c", "user.email=preview@example.test", ...args],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
      ).trim();
    mkdirSync(path.join(dir, "ops"));
    writeFileSync(
      path.join(dir, "ops/code-editor-preview-target.json"),
      JSON.stringify({
        adminOrigin: "https://example.org",
        managedOrigin: "https://preview.example.org",
        zoneName: "example.org"
      })
    );
    git("init", "--quiet");
    git("commit", "--quiet", "--allow-empty", "-m", "Preview base");
    const baseSha = git("rev-parse", "HEAD");
    const runtimeSha = git("commit-tree", "HEAD^{tree}", "-p", baseSha, "-m", "Editor release");
    const wrongParent = git("commit-tree", "HEAD^{tree}", "-p", runtimeSha, "-m", "Unrelated editor release");
    const sourceDigest = "d".repeat(64);
    const config = path.join(dir, "config.json");
    writeFileSync(config, JSON.stringify({ repository: dir }));
    const script = `
    define("APP_DIR", $argv[1]); define("AO_CONFIG_FILE", $argv[2]);
    require $argv[3];
    function updateRuntimeSha(bool $includeSource = false): string { global $argv; return $argv[4]; }
    try { echo json_encode(editorPreviewSource(json_decode($argv[5], true)), JSON_THROW_ON_ERROR); }
    catch (Throwable $error) { fwrite(STDERR, $error->getMessage()); exit(1); }
  `;
    const inspect = (runtime, digest, observed = runtime) =>
      JSON.parse(
        execFileSync(
          "php",
          [
            "-r",
            script,
            dir,
            config,
            path.resolve(__dirname, "../../scripts/code-editor-preview.php"),
            JSON.stringify({ source: "editor", releaseSha: observed, gitBaseSha: baseSha, sourceDigest }),
            JSON.stringify({ baseSha, runtimeSha: runtime, runtimeDigest: digest })
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
        )
      );
    assert.deepEqual(inspect(runtimeSha, sourceDigest), {
      sha: baseSha,
      previewRuntimeSha: runtimeSha,
      previewRuntimeDigest: sourceDigest
    });
    assert.throws(() => inspect(runtimeSha, "a".repeat(64)), /publish_stale/);
    assert.throws(() => inspect(runtimeSha, sourceDigest, baseSha), /publish_stale/);
    assert.throws(() => inspect(wrongParent, sourceDigest), /publish_stale/);
  }
);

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
  assert.equal(
    (await request(prefix + "session", { origin: adminOrigin }, "ticket=" + ticket + "&size=other")).status,
    400
  );
  const first = await post(adminOrigin);
  assert.match(first.headers["content-security-policy"], /frame-ancestors 'none'/);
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
