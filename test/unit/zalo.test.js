"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { id, hash, wrap, unwrap, message } = require("../../services/zaloBot/common");
const api = require("../../services/zaloBot/provider");
const links = require("../../services/zaloBot/links");
const tools = require("../../services/zaloBot/delegation");
const catalog = require("../../services/mcp/catalog");
const transport = require("../../services/egress/transport");
const templates = require("../../services/zaloBot/templates");
const commands = require("../../services/zaloBot/commands");
const { quiet } = require("../../services/zaloBot/worker");
const { Bot } = require("../../models/Zalo");
const bot = {
  token: wrap("12345:fixture_only"),
  hook: wrap("testhook"),
  _id: id(),
  account: hash("12345"),
  revision: id()
};
test("Zalo registration is independent of old MCP grants and read bundles", () => {
  const admin = { role: "admin" };
  assert.equal(catalog.permitted(admin, tools.tool), true);
  for (const name of tools.names) {
    assert.equal(catalog.bundleTools.includes(name), false);
    assert.equal(catalog.names({ tool: "notifyvn_send" }).includes(name), false);
    if (name !== tools.tool) assert.equal(catalog.permitted(admin, name), false);
  }
  assert.equal(tools.selection.safeParse([{ groupRef: "1234", automatic: true }]).success, false);
  assert.equal(tools.selection.safeParse([{ groupRef: id(), automatic: true, chat_id: "123" }]).success, false);
});
test("Free text rejects links, tokens, controls, bulk mention and unsupported Unicode", () => {
  for (const text of [
    " ",
    "x".repeat(2001),
    "OTP 123456",
    "12345:fixture_only",
    "https://example.com",
    "www.example.com",
    "@all",
    "x\u202e",
    "e\u0301",
    "a\0b",
    "p\u200dassword"
  ])
    assert.equal(message.safeParse(text).success, false);
  assert.ok(message.safeParse("Lịch bảo trì\nĐã xác nhận ✅").success);
  const cipher = wrap({ text: "internal" });
  assert.ok(!cipher.includes("internal"));
  assert.deepEqual(unwrap(cipher), { text: "internal" });
});
test("Provider distinguishes a blocked egress, lost response and a revoked grant", async t => {
  t.mock.method(transport, "agent", async (scope, tls) => {
    assert.equal(scope, "zalo");
    assert.equal(tls, true);
  });
  const fetch = t.mock.method(transport, "fetchJSON", async () => {
    throw new Error("lost");
  });
  const target = { chat: wrap("chat") };
  const send = guard => api.send(bot, target, { text: "Test" }, guard);
  assert.deepEqual(await send(async () => false), { error: "revoked" });
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await send(async () => true), { error: "unknown" });
  fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ ok: true, result: {} }) }));
  assert.deepEqual(await send(async () => true), { error: "unknown" });
  fetch.mock.mockImplementation(async () => ({ ok: false, json: async () => ({ ok: false, error_code: 429 }) }));
  assert.deepEqual(await send(async () => true), { error: "429" });
  transport.agent.mock.mockImplementation(async () => {
    throw new Error("down");
  });
  assert.deepEqual(await send(async () => true), { error: "network" });
});
test("Zalo API 404 on an unregistered webhook allows registration only after checking the bot identity", async t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  const origin = "https://example.invalid";
  globalThis.configs = { site_url: origin };
  const profile = { ...bot, origin };
  const calls = [],
    writes = [];
  const missing = { ok: false, error_code: 404, description: "Not Found" };
  let info = missing,
    status = 200,
    account = "12345";
  t.mock.method(transport, "agent", async () => undefined);
  t.mock.method(transport, "fetchJSON", async (url, options) => {
    const method = url.pathname.split("/").pop();
    calls.push(method);
    const payload = JSON.parse(options.body.toString());
    if (method === "setWebhook") {
      assert.equal(payload.url, origin + "/api/integrations/zalo/webhook/" + bot._id);
      assert.equal(payload.secret_token, "testhook");
    }
    const body = {
      getWebhookInfo: info,
      getMe: { ok: true, result: { id: account, can_join_groups: true } },
      setWebhook: { ok: true, result: { verification: { ok: true } } }
    }[method];
    return { ok: status === 200, status, json: async () => body };
  });
  t.mock.method(Bot, "updateOne", async (filter, data) => {
    writes.push(data.$set);
    return { matchedCount: 1 };
  });
  await assert.rejects(
    () => links.activate(profile, false, true),
    e => e.i18nKey === "zalo.webhookMissing"
  );
  assert.deepEqual(calls.splice(0), ["getWebhookInfo"]);
  account = "98765";
  await assert.rejects(
    () => links.activate(profile),
    e => e.i18nKey === "zalo.badToken"
  );
  assert.deepEqual(calls.splice(0), ["getWebhookInfo", "getMe"]);
  account = "12345";
  for (const [code, reply, key] of [
    [404, missing, "apiResponse"],
    [200, { ...missing, description: "Unknown method" }, "apiResponse"],
    [200, { ...missing, result: { url: "https://other.invalid" } }, "apiResponse"],
    [200, { ok: true, result: {} }, "apiResponse"],
    [200, { ok: false, error_code: 401 }, "badToken"],
    [200, { ok: false, error_code: 429 }, "rateLimited"]
  ]) {
    status = code;
    info = reply;
    await assert.rejects(
      () => links.activate(profile, true),
      e => e.i18nKey === "zalo." + key
    );
    assert.deepEqual(calls.splice(0), ["getWebhookInfo"]);
  }
  assert.equal(writes.length, 0);
  status = 200;
  info = missing;
  assert.deepEqual(await links.activate(profile), { verified: true, diagnostic: "ok" });
  assert.deepEqual(calls, ["getWebhookInfo", "getMe", "setWebhook"]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].active, true);
  assert.equal(writes[0].verified, true);
});
test("A transport error before reading the Zalo webhook blocks all writes", async t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  const origin = "https://example.invalid";
  globalThis.configs = { site_url: origin };
  t.mock.method(transport, "agent", async () => undefined);
  const fetch = t.mock.method(transport, "fetchJSON", async () => {
    throw new Error("timeout");
  });
  const update = t.mock.method(Bot, "updateOne", async () => ({ matchedCount: 1 }));
  await assert.rejects(
    () => links.activate({ ...bot, origin }),
    e => e.i18nKey === "zalo.network"
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(update.mock.callCount(), 0);
});
test("Webhook takeover is explicit and saving an unverified webhook never enables delivery", async t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  const origin = "https://example.invalid";
  globalThis.configs = { site_url: origin };
  const profile = { ...bot, origin };
  const ops = [];
  t.mock.method(api, "call", async (_token, name) => {
    ops.push(name);
    return {
      result: {
        getMe: { id: "12345", can_join_groups: false },
        getWebhookInfo: { url: "https://previous.invalid/hook" },
        setWebhook: { verification: { ok: false, outcome: "webhook.tls" } }
      }[name]
    };
  });
  t.mock.method(Bot, "updateOne", async (_filter, update) => {
    assert.equal(update.$set.active, false);
    assert.equal(update.$set.mcp, false);
    return { matchedCount: 1 };
  });
  await assert.rejects(
    () => links.activate(profile),
    e => e.i18nKey === "zalo.conflict"
  );
  assert.deepEqual(ops, ["getWebhookInfo"]);
  const result = await links.activate(profile, true);
  assert.equal(result.verified, false);
  assert.equal(result.diagnostic, "webhook.tls");
});
test("Only validated multipart files or a sticker ID can leave the admin sender", () => {
  const pdf = { format: "pdf", base64: Buffer.from("%PDF-1.7\n%%EOF").toString("base64") };
  const file = api.packet("chat", { media: pdf });
  assert.equal(file.method, "sendFile");
  assert.match(file.body.toString(), /name="file"; filename="attachment.pdf"/);
  assert.throws(() => api.media({ ...pdf, format: "xlsx" }));
  assert.throws(() => api.media({ ...pdf, base64: Buffer.alloc(524289).toString("base64") }));
  assert.throws(() => api.media({ ...pdf, url: "https://example.com" }));
  assert.equal(api.packet("chat", { sticker: "1234" }).method, "sendSticker");
});
test("Automatic messages use terminal evidence, no raw task title or secrets, and a shared receipt", () => {
  const actor = { role: "admin", _id: "123" };
  const task = {
    _id: "1",
    sourceNamespace: "github-actions",
    kind: "github.workflow.run",
    isTerminal: true,
    status: "success",
    title: "private",
    metadata: { workflow: ".github/workflows/deploy.yml", repositoryId: 1, runId: 15, runAttempt: 2 }
  };
  const result = templates.project(actor, task, "vi");
  assert.equal(result.topic, "deploy");
  assert.match(result.text, /#15/);
  assert.doesNotMatch(result.text, /private/);
  assert.equal(result.shared, templates.project(actor, task, "en").shared);
  for (const field of [{ status: "running" }, { stale: true }, { deletedAt: new Date() }, { isTerminal: false }])
    assert.throws(() => templates.project(actor, { ...task, ...field }, "vi"));
  assert.throws(() => templates.project({ role: "user" }, task, "en"));
});
test("Commands are private projections and quiet hours can span midnight in Vietnam", () => {
  const enabled = { actions: ["status", "ci", "deploy"], ask: true };
  assert.equal(commands.intent("/ask Tình trạng triển khai?", enabled), "deploy");
  assert.equal(commands.intent("/ask deploy", {}), undefined);
  assert.equal(commands.allowed({ role: "user" }, enabled, "deploy"), false);
  assert.equal(commands.allowed({ role: "admin" }, enabled, "delete"), false);
  const quietHours = { quietStart: 22, quietEnd: 7 };
  assert.equal(quiet(quietHours, Date.parse("2026-12-01T16:00:00Z")), true);
  assert.equal(quiet(quietHours, Date.parse("2026-12-02T01:00:00Z")), false);
});
