/** Isolated Mongo + stub provider acceptance. Never point at production Mongo. */
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const service = require("../services/adminAssistant");
const Settings = require("../models/AdminAssistantSettings");
const Conversation = require("../models/AdminAssistantConversation");
const SystemLog = require("../models/SystemLog");
const systemHealth = require("../services/systemHealth");
const secretCrypto = require("../services/secretCrypto");
async function main() {
  if (!process.env.ADMIN_AI_TEST_MONGO || !process.env.ADMIN_AI_TEST_MONGO.includes("admin_ai_test"))
    throw Error("An isolated admin_ai_test Mongo database is required");
  await mongoose.connect(process.env.ADMIN_AI_TEST_MONGO);
  const originalFetch = global.fetch,
    originalSnapshot = systemHealth.snapshot;
  const owner = new mongoose.Types.ObjectId(),
    other = new mongoose.Types.ObjectId();
  const req = { user: { _id: owner, role: "admin" } };
  try {
    await Promise.all([Settings.init(), Conversation.init()]);
    await Settings.create({
      _id: "openai",
      enabled: true,
      model: "fixture",
      apiKey: secretCrypto.encrypt("test-provider-secret")
    });
    const raw = await Settings.findById("openai").select("+apiKey").lean();
    assert(raw.apiKey.startsWith("v1."));
    assert(!JSON.stringify(await service.settings(req)).includes(raw.apiKey));
    await SystemLog.create({
      level: "error",
      message: "Authorization: Bearer secret123 test-provider-secret",
      path: "/tts?token=private"
    });
    systemHealth.snapshot = async () => ({
      checkedAt: new Date().toISOString(),
      status: "up",
      cpu: { usagePercent: 50 }
    });
    let calls = 0,
      resolveProvider;
    global.fetch = async (_url, options) => {
      calls++;
      const body = JSON.parse(options.body);
      assert(!options.body.includes("secret123"));
      assert(!options.body.includes("test-provider-secret"));
      assert.equal(body.store, false);
      assert.equal(body.tools[0].name, "propose_admin_action");
      if (resolveProvider === "pending")
        await new Promise(resolve => {
          resolveProvider = resolve;
        });
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            { type: "message", content: [{ type: "output_text", text: "Observation from evidence" }] },
            {
              type: "function_call",
              name: "propose_admin_action",
              arguments: JSON.stringify({ action: "cache_reconnect", reason: "User requested a check" })
            }
          ],
          usage: { input_tokens: 50, output_tokens: 8 }
        })
      };
    };
    const first = await service.chat(req, { message: "Check status" });
    assert.equal((await service.conversation(req, first.conversationId)).messages.length, 2);
    assert.equal(
      (await service.conversation(req, first.conversationId)).messages[1].proposals[0].action,
      "cache_reconnect"
    );
    await assert.rejects(
      service.conversation({ user: { _id: other, role: "admin" } }, first.conversationId),
      e => e.statusCode === 404
    );
    await assert.rejects(
      service.chat({ user: { _id: other, role: "admin" } }, { message: "check", conversationId: first.conversationId }),
      e => e.statusCode === 404
    );
    resolveProvider = "pending";
    const pending = service.chat(req, { message: "Second", conversationId: first.conversationId });
    while (typeof resolveProvider !== "function") await new Promise(resolve => setTimeout(resolve, 10));
    await assert.rejects(
      service.chat(req, { message: "Concurrent", conversationId: first.conversationId }),
      e => e.statusCode === 409
    );
    resolveProvider();
    await pending;
    assert.equal(calls, 2);
    global.fetch = async () => {
      throw Error("network failure with private data");
    };
    await assert.rejects(
      service.chat(req, { message: "Fail", conversationId: first.conversationId }),
      e => e.i18nKey === "admin_ai.provider_unavailable"
    );
    assert.equal((await service.conversation(req, first.conversationId)).messages.length, 4);
    const released = await Conversation.findById(first.conversationId).select("+lease.token").lean();
    assert(!released.lease?.token);
    assert.equal((await service.history({ user: { _id: other, role: "admin" } })).length, 0);

    const actions = require("../services/adminAssistantActions");
    const Action = require("../models/AdminAssistantAction");
    const repair = require("../services/repairTools");
    const audit = require("../services/audit");
    await Action.init();
    const savedRun = repair.run,
      savedPreview = repair.preview,
      savedAudit = audit.record;
    let effects = 0,
      releaseRun;
    repair.preview = async () => ({ candidateCount: 0, caches: ["fixture"] });
    repair.run = async () => {
      effects++;
      if (releaseRun === "pending")
        await new Promise(resolve => {
          releaseRun = resolve;
        });
      return { checked: true };
    };
    try {
      await assert.rejects(
        actions.prepare({ user: { _id: owner, role: "moderator" } }, { action: "cache_rebuild" }),
        e => e.statusCode === 403
      );
      await assert.rejects(actions.prepare(req, { action: "deploy" }), e => e.statusCode === 400);
      const prepared = await actions.prepare(req, { action: "cache_rebuild" });
      assert.equal(effects, 0);
      await assert.rejects(actions.execute(req, prepared._id, {}), e => e.statusCode === 400);
      await assert.rejects(
        actions.execute({ user: { _id: other, role: "admin" } }, prepared._id, { confirmed: true }),
        e => e.statusCode === 404
      );
      const done = await actions.execute(req, prepared._id, { confirmed: true });
      assert.equal(done.status, "succeeded");
      await actions.execute(req, prepared._id, { confirmed: true });
      assert.equal(effects, 1);
      const expired = await actions.prepare(req, { action: "cache_reconnect" });
      await Action.updateOne({ _id: expired._id }, { $set: { expiresAt: new Date(0) } });
      await assert.rejects(
        actions.execute(req, expired._id, { confirmed: true }),
        e => e.i18nKey === "admin_ai.preview_expired"
      );
      const unavailable = await actions.prepare(req, { action: "cache_rebuild" });
      audit.record = async () => null;
      assert.equal((await actions.execute(req, unavailable._id, { confirmed: true })).status, "failed");
      assert.equal(effects, 1);
      audit.record = savedAudit;
      const busy = await actions.prepare(req, { action: "cache_rebuild" });
      releaseRun = "pending";
      const running = actions.execute(req, busy._id, { confirmed: true });
      while (typeof releaseRun !== "function") await new Promise(resolve => setTimeout(resolve, 10));
      await assert.rejects(actions.execute(req, busy._id, { confirmed: true }), e => e.statusCode === 409);
      releaseRun();
      await running;
      assert.equal(effects, 2);
      const crash = await actions.prepare(req, { action: "cache_reconnect" });
      await Action.updateOne(
        { _id: crash._id },
        { $set: { status: "running", startedAt: new Date(Date.now() - 180000) } }
      );
      await actions.history(req);
      assert.equal((await actions.execute(req, crash._id, { confirmed: true })).status, "unknown");
      assert.equal(effects, 2);
      const uncertain = await actions.prepare(req, { action: "cache_reconnect" });
      repair.run = async () => {
        effects++;
        throw Error("secret failure");
      };
      assert.equal((await actions.execute(req, uncertain._id, { confirmed: true })).status, "unknown");
      await actions.execute(req, uncertain._id, { confirmed: true });
      assert.equal(effects, 3);
      assert(!(await actions.history({ user: { _id: other, role: "admin" } })).length);
      console.log(
        "PASS: preview-only, admin/owner, confirmation, expiry, fail-closed audit, single execution, concurrency, interrupted/unknown no replay"
      );
    } finally {
      repair.run = savedRun;
      repair.preview = savedPreview;
      audit.record = savedAudit;
    }

    console.log(
      "PASS: encrypted settings, owner isolation, read-only evidence, chat persistence, concurrency and failure lease release"
    );
  } finally {
    global.fetch = originalFetch;
    systemHealth.snapshot = originalSnapshot;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
