"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validRedirect } = require("../../services/mcp/management");
const { metadata } = require("../../services/mcp/oauth");
const { isClient, origin } = require("../../services/mcp/policy");
const catalog = require("../../services/mcp/catalog");
const monitor = require("../../services/apiMonitor");
const documents = require("../../services/databaseDocuments");
const explorer = require("../../services/databaseExplorer");
const models = require("../../models/Mcp");
const roles = admin => ({ role: "user", permissions: { admin } });

test("MCP only accepts exact redirect URIs and public client identifiers", () => {
  for (const url of ["https://app.example.invalid/callback", "http://127.0.0.1:8899/oauth", "http://[::1]:8080/cb"])
    assert.ok(validRedirect(url));
  for (const url of [
    "http://app.example.invalid/",
    "http://localhost:8100/",
    "http://127.0.0.1/cb",
    "https://app.example.invalid/cb?token=1",
    "https://app.example.invalid/cb#x",
    "https://example.invalid:443/callback",
    "https://user@example.invalid/cb",
    "https://*.example.invalid/",
    "https://example.invalid/a/../b",
    "file:///tmp/cb",
    "//host/path",
    "javascript:void(0)"
  ])
    assert.equal(validRedirect(url), false, url);
  assert.ok(isClient("mcpc_" + "x".repeat(43)));
  for (const id of [null, 123, ["mcpc_" + "x".repeat(43)], "qit_" + "x".repeat(43), "mcpc_" + "/".repeat(43)])
    assert.equal(isClient(id), false);
});
test("MCP checks the canonical site and advertises only pre-registered S256 clients", () => {
  const before = globalThis.configs;
  try {
    globalThis.configs = Object.freeze({ site_url: "http://app.example.invalid" });
    assert.throws(() => origin());
    globalThis.configs = Object.freeze({ site_url: "https://app.example.invalid" });
    const issuer = metadata(origin(), false);
    assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(issuer.token_endpoint_auth_methods_supported, ["none"]);
    assert.equal(issuer.registration_endpoint, undefined);
    assert.deepEqual(issuer.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(metadata(origin(), true).authorization_servers, ["https://app.example.invalid"]);
  } finally {
    globalThis.configs = before;
  }
});
test("MCP grants require a source permission and expose no generic tools", () => {
  assert.deepEqual(Object.keys(catalog.scopes).sort(), ["notifyvn_send", "system_health", "task_status"]);
  for (const tool of Object.keys(catalog.scopes)) {
    for (const grants of [[], ["mcp.read", "system.read"], ["tasks.read"], ["mcp.write"]])
      assert.equal(catalog.permitted(roles(grants), tool), false);
    assert.equal(catalog.permitted(roles(["mcp.write", "system.read"]), tool), tool !== "notifyvn_send");
    assert.equal(catalog.permitted(roles(["mcp.write", "notifications.write"]), tool), tool === "notifyvn_send");
  }
  assert.equal(catalog.permitted(roles(["mcp.write", "tasks.read"]), "system_health"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "task_cancel"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "constructor"), false);
});
test("MCP health fails closed for old and invalid observations without disclosing operational metadata", async t => {
  const service = require("../../services/health");
  const user = roles(["mcp.write", "system.read"]),
    registration = { tool: "system_health" };
  const when = new Date().toISOString();
  const read = delta => catalog.read(user, registration, {}, () => Date.parse(when) + delta);
  const mocked = t.mock.method(service, "ready", () => ({
    ready: true,
    timestamp: when,
    checks: { private: "internal" },
    release: { sha: "private" }
  }));
  assert.deepEqual(await read(0), { ready: true, stale: false, observedAt: when });
  for (const delta of [-1000, 30001])
    assert.deepEqual(await read(delta), { ready: false, stale: true, observedAt: when });
  mocked.mock.mockImplementation(() => ({ ready: true, timestamp: "invalid" }));
  assert.equal(await read(0), null);
});
test("MCP authorization records cannot be queried, edited or exported via the generic document service", () => {
  for (const model of Object.values(models)) {
    const collection = model.collection.name;
    assert.equal(explorer.privateCollection(collection), true);
    for (const write of [false, true])
      assert.throws(
        () => documents.safeCollection(collection, write),
        e => e.statusCode === 403
      );
  }
  assert.equal(explorer.privateCollection("other"), false);
  assert.ok(monitor.protectedRoute("/api/admin/core/mcp/clients/:id/revoke"));
});

test("NotifyVN requires an owner-bound send grant and never echoes text", async t => {
  const service = require("../../services/notifyVn");
  const speaker = roles(["mcp.write", "notifications.write"]);
  speaker._id = "1".repeat(24);
  const client = { _id: "app", owner: speaker._id, tool: "notifyvn_send" };
  assert.equal(await catalog.authorized(speaker, { ...client, owner: "elsewhere" }), false);
  let fn;
  let admit = false;
  const create = t.mock.method(require("../../services/notification"), "create", async data => ({
    id: "2".repeat(24),
    title: data.title,
    message: data.message
  }));
  catalog.register(
    {
      registerTool(name, config, call) {
        assert.equal(name, "notifyvn_send");
        assert.equal(config.annotations.readOnlyHint, false);
        fn = call;
      }
    },
    speaker,
    client,
    async () => admit
  );
  const input = { eventId: "abc-123", title: "Build", message: "PRIVATE_NOTICE" };
  assert.equal((await fn(input)).isError, true);
  for (const bad of [
    { userId: "another" },
    { message: " " },
    { message: "otp 12345" },
    { title: "Mật khẩu" },
    { title: "a".repeat(81) },
    { message: "b".repeat(351) },
    { message: "<script>" },
    { eventId: "" },
    { url: "https://example.invalid" }
  ])
    await assert.rejects(service.send(speaker._id, "API", "client", { ...input, ...bad }), { statusCode: 400 });
  assert.equal(create.mock.callCount(), 0);
  admit = true;
  const result = await fn(input);
  assert.deepEqual(result.structuredContent, { id: "2".repeat(24) });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_NOTICE/);
  const [first] = create.mock.calls[0].arguments;
  assert.equal(first.userId, speaker._id);
  assert.equal(first.skipEmail && first.skipPush, true);
  await fn(input);
  assert.equal(create.mock.calls[1].arguments[0].dedupeKey, first.dedupeKey);
});

test("NotifyVN FCM validates matching Android credentials and sends content-free signals to fixed Google endpoints", async t => {
  const { generateKeyPairSync, verify } = require("node:crypto");
  const fcm = require("../../services/firebaseMessaging");
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = {
    type: "service_account",
    project_id: "notify-demo",
    token_uri: "https://invalid.test",
    client_email: "test@notify-demo.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" })
  };
  const android = {
    project_info: { project_id: "notify-demo", project_number: "123456789" },
    client: [
      {
        client_info: {
          android_client_info: { package_name: "com.ismd5.notifyvn" },
          mobilesdk_app_id: "1:123456789:android:ab12"
        },
        api_key: [{ current_key: "AIza" + "x".repeat(35) }]
      }
    ]
  };
  assert.throws(() => fcm.credentials(android, { ...account, project_id: "unexpected" }));
  assert.throws(() => fcm.credentials({ ...android, client: [] }, account));
  assert.throws(() => fcm.credentials(android, { ...account, private_key: "not a key" }));
  const config = fcm.credentials(android, account);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) return Response.json({ access_token: "test", expires_in: 3600 });
    if (calls.length === 2) return Response.json({});
    if (calls.length === 3) return Response.json({ name: "demo" });
    return Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 });
  });
  assert.equal(await fcm.send(config, "unit"), "accepted");
  assert.equal(await fcm.send(config, "unit", "opaque"), "accepted");
  assert.equal(await fcm.send(config, "unit", "stale"), "unregistered");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  const [h, p, s] = calls[0].opts.body.get("assertion").split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(h + "." + p), publicKey, Buffer.from(s, "base64url")));
  assert.equal(JSON.parse(Buffer.from(p, "base64url")).scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(calls[1].url, "https://fcm.googleapis.com/v1/projects/notify-demo/messages:send");
  assert.equal(JSON.parse(calls[1].opts.body).validate_only, true);
  const body = JSON.parse(calls[2].opts.body);
  assert.equal(body.validate_only, false);
  assert.equal(body.message.token, "opaque");
  assert.equal(body.message.notification, undefined);
  assert.deepEqual(body.message.data, { kind: "notifyvn_sync" });
  assert.ok(calls.every(c => c.opts.redirect === "error"));
});
