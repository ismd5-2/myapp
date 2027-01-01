"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");
const facebook = require("../../services/facebook/delegation");
const { events, signed } = require("../../services/facebook/hooks");
const { sendPage } = require("../../services/facebook/delivery");
const transport = require("../../services/egress/transport");
const { directory } = require("../../services/mcp/directory");
const catalog = require("../../services/mcp/catalog");
const secret = () => randomBytes(32).toString("hex");
const env = {
  FB_MESSENGER_OWNER_ID: randomBytes(12).toString("hex"),
  FB_PAGE_ID: "111",
  FB_PAGE_ACCESS_TOKEN: secret(),
  FB_PAGE_APP_SECRET: secret(),
  FB_PAGE_VERIFY_TOKEN: secret(),
  FB_PERSONAL_ID: "123",
  FB_PERSONAL_BRIDGE_SECRET: secret()
};
const user = { role: "admin", _id: env.FB_MESSENGER_OWNER_ID };
function configure(t) {
  const previous = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env)) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  });
}
test("Messenger is opt-in, bound to one admin, account, channel and exact permissions", async t => {
  for (const name of facebook.channels) assert.equal(facebook.config(name, {}), null);
  assert.equal(facebook.config("personal", { ...env, FB_PERSONAL_BRIDGE_SECRET: env.FB_PAGE_APP_SECRET }), null);
  configure(t);
  assert.deepEqual(facebook.available(user), ["page", "personal"]);
  assert.deepEqual(facebook.available({ ...user, role: "moderator" }), []);
  assert.deepEqual(facebook.available({ ...user, _id: secret() }), []);
  const client = { tool: facebook.tool, facebookChannel: "page", owner: user._id, operationsRevision: "initial" };
  client.binding = facebook.binding(client);
  assert.equal(await catalog.authorized(user, client), true);
  assert.deepEqual(catalog.names(client), ["facebook_messages_list", "facebook_reply_preview"]);
  assert.equal(facebook.authorized(user, { ...client, facebookReply: true }), false);
  assert.equal(facebook.authorized(user, { ...client, facebookChannel: "personal" }), false);
  assert.equal(facebook.authorized(user, { ...client, operationsRevision: null }), false);
  const info = directory(user, false).entries.filter(e => e.name.startsWith("facebook_"));
  assert.equal(info.length, 41);
  const recent = managed =>
    directory(user, true, {}, [{ managed }]).entries.find(e => e.name === "facebook_recent_conversations");
  assert.equal(recent(false).allowed, false);
  assert.equal(recent(true).allowed, true);
  assert.equal(facebook.authorized(user, { ...client, facebookConversations: true }), false);
  assert.equal(facebook.binding({ ...client, facebookRecent: true }), null);
  assert.equal(facebook.binding({ ...client, facebookChannel: "personal", facebookRecent: true }), null);
  assert.ok(info.every(e => !e.allowed && !catalog.bundleTools.includes(e.name)));
  process.env.FB_PAGE_ID = "222";
  assert.equal(await catalog.authorized(user, client), false);
});
test("Meta accepts the configured Page and exact signed bytes, never echoes, receipts or foreign entries", () => {
  const cfg = facebook.config("page", env);
  const m = {
    sender: { id: "222" },
    recipient: { id: "111" },
    timestamp: Date.now(),
    message: { mid: "m1", text: "Hello" }
  };
  const data = {
    object: "page",
    entry: [
      { id: "222", messaging: [m] },
      {
        id: "111",
        messaging: [
          null,
          { ...m, recipient: { id: "222" } },
          { ...m, sender: { id: "111" } },
          { ...m, message: { ...m.message, is_echo: true } },
          { ...m, message: undefined, read: {} },
          m
        ]
      }
    ]
  };
  assert.deepEqual(events(data, cfg.account), [
    { peer: "222", mid: "m1", text: "Hello", timestamp: m.timestamp, mode: "page" }
  ]);
  const rawBody = Buffer.from(JSON.stringify(data));
  const signature = "sha256=" + createHmac("sha256", cfg.key).update(rawBody).digest("hex");
  assert.ok(signed({ rawBody, get: () => signature }, cfg));
  assert.ok(!signed({ rawBody: Buffer.concat([rawBody, Buffer.from(" ")]), get: () => signature }, cfg));
  assert.ok(!signed({ rawBody, get: () => signature }, facebook.config("personal", env)));
});
test("Only incoming references can receive replies. No credentials, links, arbitrary recipients or unapproved writes", async t => {
  configure(t);
  const client = {
    tool: facebook.tool,
    facebookChannel: "personal",
    owner: user._id,
    operationsRevision: "r",
    facebookReply: true
  };
  client.binding = facebook.binding(client);
  const registry = {};
  catalog.register(
    {
      registerTool: (name, def) => {
        registry[name] = def;
      }
    },
    user,
    client,
    () => false
  );
  assert.equal(registry.facebook_messages_ack, undefined);
  assert.equal(registry.facebook_reply_send.annotations.readOnlyHint, false);
  const schema = registry.facebook_reply_send.inputSchema;
  const args = { replyToMessageRef: "a".repeat(24), eventId: "e", text: "Bạn cần giúp gì?" };
  assert.ok(schema.safeParse(args).success);
  for (const bad of [
    { ...args, recipient: "222" },
    { ...args, text: "OTP 654321" },
    { ...args, text: "https://example.com" },
    { ...args, eventId: "" }
  ])
    assert.ok(!schema.safeParse(bad).success);
});
test("No contacts on expired replies or retries after ambiguous Graph failures", async t => {
  const config = facebook.config("page", env);
  const job = { peer: "222", text: "Hi", deadline: Date.now() + 10000 };
  const send = t.mock.method(transport, "fetchJSON", async () => {
    throw Error("timeout");
  });
  const go = data => sendPage(config, data, null, new AbortController().signal);
  assert.equal(await go({ ...job, deadline: Date.now() - 1 }), "expired");
  assert.equal(send.mock.callCount(), 0);
  assert.equal(await go(job), "unknown");
  assert.equal(send.mock.callCount(), 1);
  send.mock.mockImplementation(async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 100 } }) }));
  assert.equal(await go(job), "failed");
  send.mock.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ message_id: "mid", recipient_id: "333" })
  }));
  assert.equal(await go(job), "unknown");
});
test("Signed notifications reject OAuth callbacks, private addresses and shared secrets", () => {
  const src = { ...env, FB_MCP_EVENT_URL: "https://events.example.org/notice", FB_MCP_EVENT_SECRET: secret() };
  assert.ok(facebook.receiver("https://app.example.org/authorize", src));
  assert.equal(facebook.receiver(src.FB_MCP_EVENT_URL, src), null);
  for (const url of [
    "http://example.org/a",
    "https://127.0.0.1/a",
    "https://example.org/oauth/callback",
    "https://x.example.org/path?token=a"
  ])
    assert.equal(facebook.receiver(null, { ...src, FB_MCP_EVENT_URL: url }), null);
  assert.equal(facebook.receiver(null, { ...src, FB_MCP_EVENT_SECRET: env.FB_PERSONAL_BRIDGE_SECRET }), null);
});

test(
  "managed bridge checks a real private Python pipe with a simulated provider and no network",
  { timeout: 15000 },
  async t => {
    const cp = require("node:child_process");
    const original = cp.spawn;
    const runner = require("../../services/facebook/runner");
    const cfg = { account: "555", key: secret(), session: { peers: ["1234"], cookie: secret() } };
    const script = `
import asyncio,sys,types,os,time
from pathlib import Path
sys.path.insert(0,str(Path(sys.argv[1]).parent))
async def home(account, setCookies):
    assert setCookies and not any(setCookies in v for v in list(os.environ.values())+sys.argv)
    if account == "556": return None,"network"
    if account == "557": return None,"not_allowed"
    return {"FacebookID":"555"}, None
class Fake:
    connection_state="connected"
    connection_status={}
    def __init__(self,session):pass
    async def connect_mqtt(self):await asyncio.Future()
    async def get_message(self,timeout):
        await asyncio.sleep(0)
        return {"body":"Test","messageID":"hi","userID":"1234","replyToID":"1234","type":"user","timestamp":millis()}
async def execute(job,session,listener,monitor,peers,now):
    assert job["args"]["test"]=="A"*100000
    return "B"*120000
sys.modules["actions"]=types.SimpleNamespace(execute=execute)
def incoming(event,mode,peers):
    return dict(peer="1234",mid="hi",mode=mode,timestamp=millis(),text="Test")
def millis():return int(time.time()*1000)
sys.modules["bridge"]=types.SimpleNamespace(millis=millis,identify=home,listeningEvent=Fake,incoming=incoming)
import managed
asyncio.run(managed.main())
`;
    t.mock.method(cp, "spawn", (binary, args, options) => {
      assert.equal(binary, "python3");
      assert.ok(args.includes("-I"));
      assert.deepEqual(Object.keys(options.env).sort(), ["LANG", "PATH"]);
      assert.deepEqual(options.stdio, ["ignore", "ignore", "ignore", "pipe"]);
      assert.ok(!JSON.stringify(args).includes(cfg.session.cookie));
      return original(binary, [...args.slice(0, -1), "-c", script, args.at(-1)], options);
    });
    for (const lang of ["vi", "en"]) {
      const labels = require("../../locales")(lang).mcp;
      for (const issue of require("../../services/facebook/config").connectionIssues)
        assert.ok(labels["fbIssue_" + issue], issue);
    }
    for (const probe of [true, false]) {
      const unexpected = () => assert.fail("a failed connection must never claim a job");
      const failed = runner.launch({ ...cfg, account: "556" }, secret(), probe, unexpected);
      assert.equal(await failed.done, "network");
      const invalid = runner.launch({ ...cfg, account: "557" }, secret(), probe, unexpected);
      await assert.rejects(invalid.done, { name: "ZodError" });
      const actions = [];
      const child = runner.launch(cfg, secret(), probe, packet => {
        actions.push(packet.action);
        if (packet.action === "receive") child.stop();
      });
      await child.done;
      assert.deepEqual(actions, probe ? ["claim"] : ["claim", "receive"]);
    }
    const ticket = randomBytes(18).toString("base64url");
    let completed = false;
    const live = runner.launch(cfg, secret(), false, packet => {
      if (packet.action === "claim")
        return { operation: { ticket, name: "health", args: { test: "A".repeat(100000) } } };
      if (packet.action === "operationResult") {
        assert.equal(packet.ticket, ticket);
        assert.equal(packet.ok, true);
        assert.equal(packet.output, "B".repeat(120000));
        completed = true;
        live.stop();
      }
    });
    await live.done;
    assert.ok(completed);
  }
);

test("fbchat catalog has bilingual labels and rejects undeclared inputs or disallowed modes", () => {
  const { catalog, validate } = require("../../services/facebook/catalog");
  const { privateCollection } = require("../../services/databaseExplorer");
  for (const name of ["facebookoperations", "facebooksetups", "facebookmessages", "facebookconsents", "facebooknonces"])
    assert.ok(privateCollection(name));
  const plain = { peers: ["456", "789"] };
  assert.equal(new Set(catalog.map(op => op.name)).size, 65);
  for (const lang of ["vi", "en"]) {
    const labels = require("../../locales")(lang).mcp;
    for (const op of catalog) {
      assert.ok(labels["fbGroup_" + op.group]);
      assert.ok(labels["fbOp_" + op.name]);
      for (const f of op.fields) assert.ok(labels["fbField_" + f.name]);
    }
  }
  const send = { peer: "456", text: "Hello" };
  assert.deepEqual(validate("send", send, true, plain), send);
  const everyone = { peers: [], allPeers: true };
  assert.deepEqual(validate("send", send, true, everyone, "999"), send);
  assert.throws(() => validate("send", send, true, everyone, "456"), /fbBadOperation/);
  assert.throws(() => validate("send", send, true, { peers: [] }, "999"), /fbBadOperation/);
  assert.throws(() => validate("send", send, true, { peers: [], allPeers: "yes" }, "999"), /fbBadOperation/);
  assert.deepEqual(validate("conversations", {}, false, everyone), {});
  for (const args of [
    ["send", send, false],
    ["send", { ...send, proxy: "ignored" }, true],
    ["send", { ...send, peer: "7890" }, true],
    ["send", { ...send, peer: "45.6" }, true],
    ["createGroup", { members: ["456", "456"], text: "Hello" }, true],
    ["createGroup", { members: ["456", "123"], text: "Hello" }, true],
    ["secureSend", send, true],
    ["upload", { file: { name: "../test", mime: "image/jpeg", data: "YWJj" } }, true],
    ["upload", { file: "/tmp/foo" }, true],
    ["profile", { user: "123", session: "test" }, false],
    ["__proto__", {}, false],
    ["deletePost", { post: "123", origin: "my_post" }, false]
  ])
    assert.throws(() => validate(...args, plain), /fbBadOperation/);
  const e2ee = { ...plain, e2ee: true };
  assert.throws(() => validate("secureSend", { ...send, reply: "mid.a" }, true, e2ee), /fbBadOperation/);
  assert.deepEqual(validate("secureSend", send, true, e2ee), send);
});

test("Go bridge verifies executable bytes, partial overrides and replacement on disk", t => {
  const fs = require("node:fs");
  const { join } = require("node:path");
  const { bridgeBinary } = require("../../services/facebook/bridgeBinary");
  const tmp = fs.mkdtempSync(join(require("node:os").tmpdir(), "messenger-"));
  const file = join(tmp, "fixture");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const env = {
    FBCHAT_E2EE_BIN: file,
    FBCHAT_E2EE_SHA256: require("node:crypto").createHash("sha256").update("fake").digest("hex")
  };
  assert.equal(bridgeBinary(env), null);
  fs.writeFileSync(file, "fake", { mode: 0o600 });
  assert.equal(bridgeBinary(env), null);
  fs.chmodSync(file, 0o700);
  assert.deepEqual(bridgeBinary(env), env);
  assert.equal(bridgeBinary({ FBCHAT_E2EE_BIN: file }), null);
  assert.equal(bridgeBinary({ ...env, FBCHAT_E2EE_SHA256: "0".repeat(64) }), null);
  fs.writeFileSync(file, "modified");
  assert.equal(bridgeBinary(env), null);
});

test("Page media permissions are independent, explicitly bound and absent from personal Messenger", t => {
  configure(t);
  const client = {
    tool: facebook.tool,
    owner: user._id,
    operationsRevision: "revision",
    facebookChannel: "page",
    facebookReply: true,
    facebookAttachments: true,
    facebookPhotos: true
  };
  client.binding = facebook.binding(client);
  assert.ok(facebook.authorized(user, client));
  for (const key of ["facebookAttachments", "facebookPhotos"]) {
    assert.ok(!facebook.authorized(user, { ...client, [key]: false }));
  }
  assert.equal(facebook.binding({ ...client, facebookChannel: "personal" }), null);
  assert.equal(facebook.binding({ ...client, facebookReply: false }), null);
  assert.ok(!facebook.granted({ ...client, facebookChannel: "personal" }).includes("facebook_attachment_read"));
  const registry = {};
  facebook.register(
    {
      registerTool: (name, definition) => {
        registry[name] = definition;
      }
    },
    user,
    client
  );
  assert.equal(registry.facebook_attachment_read.annotations.readOnlyHint, true);
  assert.equal(registry.facebook_photo_upload.annotations.readOnlyHint, false);
  const args = { replyToMessageRef: "a".repeat(24), eventId: "send", assetRef: "b".repeat(24) };
  const schema = registry.facebook_reply_send.inputSchema;
  assert.ok(schema.safeParse(args).success);
  for (const extra of [
    { text: "unexpected caption" },
    { assetRef: undefined },
    { recipient: "222" },
    { photo: { base64: "AAAA" } }
  ]) {
    assert.ok(!schema.safeParse({ ...args, ...extra }).success);
  }
});
test("Page extraction accepts only bounded Meta CDN locators on signed inbound attachments", () => {
  const media = require("../../services/facebook/media");
  const image = { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/photo.jpg?token=abc" } };
  const accepted = media.extract([
    image,
    { type: "file", payload: { url: "https://cdn.fbsbx.com/v/document.pdf?download=1" } },
    { type: "audio", payload: { url: "https://cdn.fbsbx.com/v/voice.mp4" } }
  ]);
  assert.deepEqual(
    accepted.map(item => item.type),
    ["image", "file", "audio"]
  );
  assert.equal(accepted[1].format, "pdf");
  assert.equal(media.extract(Array(12).fill(image)).length, 10);
  for (const url of [
    "https://scontent.fbcdn.net.example.org/a",
    "https://fbcdn.net@127.0.0.1/a",
    "http://cdn.fbsbx.com/img",
    "https://scontent.xx.fbcdn.net:444/a",
    "https://cdn.fbsbx.com/a#fragment"
  ]) {
    assert.deepEqual(media.extract([{ type: "image", payload: { url } }]), []);
  }
  assert.deepEqual(
    media.extract([
      null,
      { type: "video", payload: image.payload },
      { type: "file", payload: { url: "https://cdn.fbsbx.com/script.exe" } }
    ]),
    []
  );
});
test("Page images are normalized before multipart delivery, without leaking metadata, URLs or caption", async t => {
  const media = require("../../services/facebook/media");
  const sharp = require("sharp");
  const source = await sharp({ create: { width: 2, height: 3, channels: 3, background: "red" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const camera = Buffer.concat([source, Buffer.from("secret trailer")]).toString("base64");
  await assert.rejects(media.normalize({ base64: camera }));
  const photo = await media.normalize({ base64: camera }, true);
  const meta = await sharp(Buffer.from(photo.base64, "base64")).metadata();
  assert.equal(meta.width, 3);
  assert.equal(meta.height, 2);
  assert.equal(meta.exif, undefined);
  const mock = t.mock.method(transport, "fetchJSON", async () => ({
    ok: true,
    json: async () => ({ recipient_id: "222", message_id: "mid" })
  }));
  const cfg = facebook.config("page", env);
  const state = await sendPage(
    cfg,
    { peer: "222", photo, deadline: Date.now() + 5000 },
    null,
    new AbortController().signal
  );
  assert.equal(state, "sent");
  const { body, headers } = mock.mock.calls[0].arguments[1];
  assert.match(headers["content-type"], /^multipart\/form-data; boundary=/);
  assert.equal(headers["content-length"], body.length);
  assert.ok(body.includes(Buffer.from(photo.base64, "base64")));
  assert.ok(body.includes('{"id":"222"}'));
  assert.ok(body.includes('name="filedata"'));
  assert.ok(!body.includes("secret trailer"));
  assert.ok(!body.includes(cfg.token));
});

test("Personal image operations normalize still images without converting generic files", async () => {
  const { adminFile } = require("../../services/facebook/media");
  const sharp = require("sharp");
  const image = await sharp({ create: { width: 7, height: 3, channels: 3, background: "red" } })
    .webp()
    .toBuffer();
  const file = { name: "misleading.txt", mime: "text/plain", data: image.toString("base64") };
  for (const name of ["upload", "goImage", "secureImage"]) {
    const normalized = await adminFile(name, file);
    assert.equal(normalized.mime, "image/jpeg");
    assert.equal(normalized.name, "photo.jpg");
    assert.equal((await sharp(Buffer.from(normalized.data, "base64")).metadata()).format, "jpeg");
  }
  const text = { ...file, data: Buffer.from("example").toString("base64") };
  assert.deepEqual(await adminFile("upload", text), text);
  assert.deepEqual(await adminFile("goFile", file), file);
  await assert.rejects(adminFile("secureImage", text));
  await assert.rejects(adminFile("upload", { ...text, name: "file.png" }));
});

test("Sign-in challenges are single use, bound to the admin, device, slot and revision", async t => {
  require("../helpers/facebook-signin")(t);
  const { login, check } = require("../../services/facebook/signIn");
  const args = {
    owner: secret(),
    session: secret(),
    device: secret(),
    revision: secret(),
    action: "renew",
    slot: "personal",
    account: "12345",
    options: {}
  };
  const start = username => login({ ...args, values: { username, password: secret() } });
  const { challenge } = await start("12345@example.invalid");
  assert.match(challenge, /^[\w-]{24}$/);
  await assert.rejects(start("12345"), { i18nKey: "mcp.fbLoginBusy" });
  const answer = (values = {}, extra = {}) =>
    login({ ...args, ...extra, values: { challenge, code: "012345", method: "otp", ...values } });
  for (const key of ["owner", "device", "session", "revision", "slot", "action"])
    await assert.rejects(answer({}, { [key]: secret() }), { i18nKey: "mcp.fbChallengeExpired" });
  await assert.rejects(answer({ code: "12345" }), { i18nKey: "mcp.fbLoginInvalid" });
  await assert.rejects(answer({ label: "injected" }), { i18nKey: "mcp.fbLoginInvalid" });
  const result = await answer();
  assert.deepEqual(result.values, { account: "12345", session: "c_user=12345; xs=synthetic-session-12345" });
  await assert.rejects(answer(), { i18nKey: "mcp.fbChallengeExpired" });
  const cancel = await start("12345@example.invalid");
  assert.deepEqual(await login({ ...args, values: { ...cancel, method: "cancel" } }), { cancelled: true });
  await assert.rejects(answer(cancel), { i18nKey: "mcp.fbChallengeExpired" });
  await assert.rejects(start("reject"), { i18nKey: "mcp.fbLoginRejected" });
  await assert.rejects(start("67890"), { i18nKey: "mcp.fbIssue_identity" });
  assert.deepEqual(await start("+12345"), result);
  assert.deepEqual(
    await answer({ ...(await start("12345@example.invalid")), code: "A".repeat(32), method: "totp" }),
    result
  );
  assert.equal(await check("12345", result.values.session), null);
  assert.equal(await check("12345", "c_user=12345; xs=rejected"), "auth");
});

test("A missing login helper or a forged frame fails closed without disclosing input", async t => {
  const cp = require("node:child_process");
  const real = cp.spawn;
  const { login } = require("../../services/facebook/signIn");
  const values = { username: "example", password: secret() };
  for (const script of ["raise SystemExit(1)", "import os; os.write(3, b'0'*64 + b' {}' + bytes([10]))"]) {
    const child = t.mock.method(cp, "spawn", (binary, args, options) => real(binary, ["-I", "-c", script], options));
    await assert.rejects(login({ owner: secret(), values, options: {} }), { i18nKey: "mcp.fbIssue_worker" });
    child.mock.restore();
  }
});
