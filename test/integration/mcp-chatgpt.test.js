"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const uri = "mongodb://127.0.0.1:27017/app_ci";
test(
  "Self-hosted agent: one-use OAuth, owner isolation, live MCP grants, lease fencing and immediate stop",
  {
    skip: process.env.MONGO_URI !== uri && "requires disposable app_ci MongoDB",
    timeout: 60000
  },
  async t => {
    const dbName = "app_ci_chatgpt_" + randomBytes(8).toString("hex");
    await mongoose.connect(uri, { dbName });
    t.after(async () => {
      try {
        if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    });
    const id = () => new mongoose.Types.ObjectId();
    const user = { _id: id(), role: "admin" },
      device = id(),
      session = id();
    const ctrl = require("../../services/mcp/chatgpt/controller");
    const store = require("../../services/mcp/chatgpt/store");
    const plan = require("../../services/mcp/chatgpt/openai");
    const bridge = require("../../services/mcp/chatgpt/bridge");
    const access = require("../../services/mcp/policy");
    const clients = require("../../services/mcp/management");
    const { Client, Policy } = require("../../models/Mcp");
    const p = await Policy.create({
      _id: access.key,
      enabled: true,
      operations: true,
      revision: access.nonce(),
      operationsRevision: access.nonce(),
      emergencyEpoch: access.nonce()
    });
    const receipts = [];
    t.mock.method(access, "origin", () => "https://owner.example.test");
    t.mock.method(require("../../services/loginMethodsSettings"), "origin", access.origin);
    t.mock.method(access, "receipt", async (r, a, c, d, reason, info) => receipts.push({ a, d, reason, info }));
    t.mock.method(access, "adminActor", async req => req.user);
    t.mock.method(access, "backgroundActor", async (owner, key) =>
      String(owner) === String(user._id) && String(device) === String(key) ? user : null
    );
    t.mock.method(access, "principal", async c =>
      String(user._id) === String(c.owner) ? { user, until: Date.now() + 3600000 } : null
    );
    t.mock.method(access, "changed", () => {});
    const call = (operation, body = {}, owner = user) =>
      ctrl.run({ params: { operation }, body, user: owner, authSessionId: session, adminActionContext: { device } });
    t.mock.method(plan, "finish", async (pending, params, s) => {
      const client = plan.validateReturn(pending, params, s);
      return {
        id: access.nonce(),
        client,
        subject: "sub-a",
        access: "fake-access",
        refresh: "fake-refresh",
        expires: Date.now() + 3600000
      };
    });
    t.mock.method(plan, "models", async () => [{ id: "one", label: "Allowed" }]);
    const start = await call("begin", { revision: 0, selfHosted: true });
    const state = new URL(start.url).searchParams.get("state");
    const grant = { state, code: "code", client_id: "issued", revision: 1 };
    assert.equal((await call("finish", grant)).count, 1);
    await assert.rejects(call("finish", grant));
    assert.equal((await call("finish", { ...grant, revision: 2 })).error, "expired");
    const view = await call("view");
    assert.equal(view.revision, 3);
    assert.equal(view.accounts.length, 1);
    assert.equal(view.enabled, false);
    assert.equal(view.settings.mode, "read");
    assert.doesNotMatch(JSON.stringify(view), /fake-refresh|fake-access|verifier|issued|sub-a/);
    assert.equal((await call("view", {}, { _id: id(), role: "admin" })).accounts.length, 0);
    const client = await clients.register({
      user,
      body: { name: "Local notices", tool: "notifyvn_send", durationHours: 24, redirectUri: bridge.callback() }
    });
    const link = { id: client.id, version: client.durationRevision, background: true, consent: true, revision: 3 };
    assert.deepEqual(await call("connect", link), {});
    const connected = await call("view");
    assert.equal(connected.links[0].id, client.id);
    assert.equal(connected.revision, 4);
    const raw = await store.Account.findById(user._id).select("+secret").lean();
    assert.doesNotMatch(raw.secret, /fake-access|fake-refresh/);
    const secret = store.load(raw);
    assert.equal(secret.links.length, 1);
    const local = secret.links[0];
    assert.notEqual(local.version, link.version);
    assert.equal(local.version, access.hash((await Client.findById(client.id).lean()).generation));
    assert(!JSON.stringify(connected).includes(local.token.access_token));
    const ctx = { guard: async () => user, owner: user._id, signal: new AbortController().signal };
    assert.equal((await bridge.session(ctx, local)).client._id, client.id);
    await Client.updateOne({ _id: client.id }, { $set: { paused: true } });
    await assert.rejects(bridge.session(ctx, local), /binding/);
    assert.deepEqual(
      await call("configure", {
        revision: 4,
        settings: { ...view.settings, model: "one", watch: true, consent: true }
      }),
      {}
    );
    assert.deepEqual(await call("resume", { revision: 5, background: true }), {});
    assert((await call("view")).enabled);
    await assert.rejects(
      store.transact(user._id, 6, async active => {
        await active.guard();
        await assert.rejects(call("forget", { revision: 6, id: access.nonce() }));
        await call("pause");
        await assert.rejects(active.guard(), /stopped/);
      })
    );
    assert.equal((await call("view")).enabled, false);
    p.emergencyEpoch = access.nonce();
    await p.save();
    assert.equal((await call("view")).ready, false);
    assert.equal((await call("resume", { revision: 7, background: true })).error, "stopped");
    assert.doesNotMatch(JSON.stringify(receipts), /fake-refresh|fake-access|verifier|issued|sub-a/);
  }
);
