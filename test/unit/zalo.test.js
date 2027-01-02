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

test("Zalo media enforces pinned HTTPS host rules, image integrity, safe filenames and rich-text bounds", async () => {
  const media = require("../../services/zaloBot/media");
  for (const bad of [
    "https://localhost/a",
    "https://cdn.zdn.vn.example.com/x",
    "http://cdn.zdn.vn/a",
    "https://u@cdn.zdn.vn/a",
    "https://cdn.zdn.vn:444/a",
    "https://127.0.0.1/a"
  ])
    assert.throws(() => media.checkedUrl(bad, media.cdn()));
  assert.equal(media.checkedUrl("https://cdn.zdn.vn/x", media.cdn()).hostname, "cdn.zdn.vn");
  const bytes = await require("sharp")({ create: { width: 2800, height: 2, channels: 3, background: "blue" } })
    .webp()
    .toBuffer();
  const image = await media.normalize(bytes);
  assert.equal((await require("sharp")(Buffer.from(image.base64, "base64")).metadata()).width, 2560);
  assert.equal(api.packet("group", { media: image, text: "Menu" }).method, "sendPhoto");
  await assert.rejects(media.normalize(Buffer.concat([bytes, Buffer.from("extra")])));
  const csv = { format: "csv", fileName: "menu.csv", base64: Buffer.from("menu,price").toString("base64") };
  const file = api.packet("group", { media: csv, text: "Menu" });
  assert.equal(file.method, "sendFile");
  assert.ok(file.body.includes(Buffer.from('name="file_name"')));
  assert.throws(() => api.packet("group", { media: { ...csv, fileName: "wrong.zip" } }));
  assert.throws(() => api.packet("group", { media: { ...csv, fileName: "../menu.csv" } }));
  assert.throws(() => api.packet("group", { parse_mode: "markdown", text: "pa**ss**word" }));
  const data = { text: "Hi", text_styles: [{ start: 0, len: 2, st: ["b", "c_db342e"] }] };
  assert.deepEqual(api.packet("group", data).fields.text_styles, data.text_styles);
  assert.throws(() => api.packet("group", { ...data, text: "H" }));
  assert.throws(() => api.packet("group", { ...data, parse_mode: "html" }));
  assert.equal(media.limit("pdf"), 50 * 1024 * 1024);
  assert.equal(media.limit("aac"), 16 * 1024 * 1024);
  assert.equal(media.limit("webp"), 10 * 1024 * 1024);
});

test("bot summaries keep owner scope and omit messages, group aliases and credentials on both channels", async t => {
  const admin = require("../../services/zaloBot/admin");
  const owner = "1".repeat(24);
  for (const [api, models] of [
    [admin, require("../../models/Zalo")],
    [admin.telegram, require("../../models/TelegramBot")]
  ]) {
    const botId = id();
    for (const [model, data] of [
      [
        models.Target,
        [
          { bot: botId, kind: "GROUP", alias: "private" },
          { bot: botId, kind: "PRIVATE" }
        ]
      ],
      [models.Bot, [{ _id: botId, name: "Alerts", active: false, token: "private", hookHint: "private" }]],
      [models.Meter, []]
    ]) {
      t.mock.method(model, "find", filter => {
        if (model !== models.Meter) assert.equal(filter.owner, owner);
        return {
          select() {
            return this;
          },
          lean: async () => data
        };
      });
    }
    const result = await api.overview({ _id: owner, role: "admin" }, true, true);
    assert.equal(result.canManage, true);
    assert.equal(result.bots[0].groups, 1);
    assert.equal(result.bots[0].id, botId);
    assert.equal(JSON.stringify(result).includes("private"), false);
    assert.deepEqual(Object.keys(result).sort(), ["bots", "canManage"]);
  }
});
