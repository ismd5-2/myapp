const test = require("node:test");
const assert = require("node:assert/strict");
const manager = require("../../services/nginxManager");
const permissions = require("../../services/permissionEngine");
const live = require("../../services/nginxLive");
const { phpAvailable, skipMessage } = require("../helpers/php");
test("bounded host protocol rejects injection, stale cursors and unsafe operations", () => {
  const result = require("node:child_process").spawnSync("python3", ["test/unit/nginx-host.test.py"], {
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
test("Nginx grants remain separate from general system access", () => {
  const reader = { role: "user", permissions: { admin: ["system.read", "nginx.read", "nginx.logs.read"] } };
  assert.equal(permissions.can(reader, "nginx.logs.read"), true);
  for (const grant of [
    "nginx.install",
    "nginx.service.write",
    "nginx.config.write",
    "nginx.config.read",
    "nginx.logs.export"
  ])
    assert.equal(permissions.can(reader, grant), false, grant);
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/nginx/hosts/primary/logs", method: "POST" }), null);
});
test("site schemas reject unknown directives, paths and invalid values before reaching root", () => {
  const site = { key: "test", domain: "test.invalid", upstream: "app", port: 8080, timeout: 60, maxBodyMiB: 16 };
  assert.deepEqual(manager.siteInput(site), site);
  for (const patch of [
    { key: "../bad" },
    { domain: "x;load_module /tmp/x;" },
    { port: "80" },
    { timeout: 0 },
    { raw: "user root;" }
  ])
    assert.throws(
      () => manager.siteInput({ ...site, ...patch }),
      error => error.statusCode === 400
    );
});
test("HTTPS enrollment accepts independent DNS names and rejects URLs and wildcard names", () => {
  assert.deepEqual(manager.httpsInput("https-issue", { domain: " MÉO.example.org. ", upstream: "app" }), {
    domain: "xn--mo-bja.example.org",
    upstream: "app"
  });
  assert.deepEqual(manager.httpsInput("https-renew", { domain: "www.example.org" }), { domain: "www.example.org" });
  for (const domain of ["*.example.org", "192.0.2.1", "https://example.org", "example.org/path", "a..example.org"])
    assert.throws(() => manager.httpsInput("https-issue", { domain, upstream: "app" }), /https_invalid_domain/);
  assert.throws(() => manager.httpsInput("https-renew", { domain: "example.org", force: true }), /validation/);
});
test("log requests accept bounded literal search and file cursors, never paths or regular expressions", () => {
  const source = "a".repeat(24);
  assert.equal(manager.logInput({ instance: "system", source, query: ".*" }).query, ".*");
  for (const patch of [
    { source: "/etc/passwd" },
    { instance: "../../" },
    { query: "a".repeat(201) },
    { cursor: { file: "a", offset: 1 } },
    { cursor: { file: "1:2", offset: -1 } }
  ])
    assert.throws(
      () => manager.logInput({ instance: "system", source, ...patch }),
      error => error.statusCode === 400
    );
});
test("live streams require current device proof, session, expiry and log grants", () => {
  const socket = {
    connected: true,
    data: {
      userId: "a",
      adminAccessVerified: true,
      sessionInvalid: false,
      expiresAt: Date.now() + 60000,
      user: { role: "admin" }
    }
  };
  assert.equal(Boolean(live.allowed(socket)), true);
  for (const patch of [
    { adminAccessVerified: false },
    { sessionInvalid: true },
    { expiresAt: 1 },
    { user: { role: "user", permissions: { admin: ["nginx.read"] } } }
  ])
    assert.equal(Boolean(live.allowed({ ...socket, data: { ...socket.data, ...patch } })), false);
});

test("primary SSH admits fixed Nginx commands and sanitized host failures", () => {
  const updates = require("../../services/systemUpdates");
  for (const action of ["snapshot", "config", "https", "sources", "logs", "preview", "execute", "receipt"])
    assert.equal(updates.allowed("admin-operations nginx-" + action), true);
  for (const command of [
    "admin-operations nginx-shell",
    "admin-operations nginx-provision",
    "admin-operations nginx-logs;id",
    "admin-operations nginx-logs /etc/passwd"
  ])
    assert.equal(updates.allowed(command), false);
  const error = updates.hostFailure("admin-operations nginx-preview", "recovery_package_missing");
  assert.equal(error.statusCode, 409);
  assert.equal(error.message, "nginx_manager.recovery_required");
});

test(
  "PHP host bridge preserves an empty JSON object and nested arrays for Python",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fs = require("node:fs"),
      os = require("node:os"),
      path = require("node:path");
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "nginx-php-transport-"));
    try {
      fs.copyFileSync(
        path.join(__dirname, "../../scripts/admin-operations-agent.php"),
        path.join(directory, "admin-operations-agent.php")
      );
      fs.writeFileSync(
        path.join(directory, "nginx-manager-host.py"),
        [
          "import sys,json,base64",
          "value=json.loads(base64.b64decode(sys.argv[2]))",
          "print(json.dumps({'version':1,'bodyKind':type(value).__name__,'ports':value.get('ports'),'cursor':value.get('cursor')} if isinstance(value,dict) else {'error':'invalid_input'}))",
          ""
        ].join("\n")
      );
      fs.writeFileSync(
        path.join(directory, "run.php"),
        [
          "<?php",
          'require __DIR__ . "/admin-operations-agent.php";',
          'foreach ([[], ["ports"=>[80,8080], "cursor"=>["file"=>"1:2","offset"=>0]]] as $input) { echo json_encode(aoNginx("nginx-snapshot",$input)), PHP_EOL; }',
          ""
        ].join("\n")
      );
      const result = require("node:child_process").spawnSync("php", [path.join(directory, "run.php")], {
        encoding: "utf8",
        timeout: 20000
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const rows = result.stdout
        .trim()
        .split("\n")
        .map(x => JSON.parse(x));
      assert.deepEqual(rows[0], { version: 1, bodyKind: "dict", ports: null, cursor: null });
      assert.deepEqual(rows[1], {
        version: 1,
        bodyKind: "dict",
        ports: [80, 8080],
        cursor: { file: "1:2", offset: 0 }
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
);

test("existing configuration accepts bounded discovered IDs and rejects paths, controls and oversized UTF-8", () => {
  const value = { file: "a".repeat(24), revision: "b".repeat(64), content: "worker_processes auto;\n" };
  assert.deepEqual(manager.configInput(value), value);
  for (const patch of [
    { file: "/etc/nginx/nginx.conf" },
    { revision: "old" },
    { path: "/etc/passwd" },
    { content: "x\0" },
    { content: "\x1b[1m" },
    { content: "界".repeat(22000) }
  ]) {
    assert.throws(
      () => manager.configInput({ ...value, ...patch }),
      error => error.statusCode === 400
    );
  }
});
