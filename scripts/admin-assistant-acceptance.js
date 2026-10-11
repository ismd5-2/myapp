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
      assert(!body.tools);
      if (resolveProvider === "pending")
        await new Promise(resolve => {
          resolveProvider = resolve;
        });
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "Observation from evidence" }] }],
          usage: { input_tokens: 50, output_tokens: 8 }
        })
      };
    };
    const first = await service.chat(req, { message: "Check status" });
    assert.equal((await service.conversation(req, first.conversationId)).messages.length, 2);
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
