const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const service = require("../services/adminAssistantDevelopment");
const Brief = require("../models/AdminAssistantBrief");
async function main() {
  const uri = process.env.ADMIN_AI_TEST_MONGO;
  if (!uri || !/^admin_ai_test/.test(new URL(uri).pathname.slice(1)))
    throw Error("isolated admin_ai_test database required");
  await mongoose.connect(uri);
  const originalFetch = global.fetch;
  global.fetch = () => {
    throw Error("no external network/provider allowed");
  };
  try {
    await Brief.init();
    const owner = new mongoose.Types.ObjectId(),
      other = new mongoose.Types.ObjectId();
    const req = { user: { _id: owner, role: "admin" } };
    const result = await service.create(req, {
      title: "<img src=x onerror=alert(1)>",
      kind: "bug",
      issueUrl: "https://github.com/ismd5/myapp/issues/241",
      description: "Steps Authorization: Bearer secret123 person@example.com",
      expected: "Success",
      actual: "Failure"
    });
    assert.equal(result.mode, "manual_template");
    assert.equal(result.baseline.checksCompleted, false);
    assert.doesNotMatch(JSON.stringify(result), /secret123|person@example.com/);
    assert.equal((await service.history(req)).length, 1);
    const saved = await service.find(req, result._id);
    assert.equal(saved.owner, undefined);
    const stored = await Brief.findById(result._id).lean();
    assert.equal(String(stored.owner), String(owner));
    assert(stored.expiresAt > new Date(Date.now() + 29 * 86400000));
    assert.equal((await service.history({ user: { _id: other, role: "admin" } })).length, 0);
    await assert.rejects(service.find({ user: { _id: other, role: "admin" } }, result._id), e => e.statusCode === 404);
    await Brief.updateOne({ _id: result._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(service.find(req, result._id), e => e.statusCode === 404);
    assert.equal((await service.history(req)).length, 0);
    console.log("PASS: key-free Mongo create/read, redaction, owner isolation, TTL expiry, pending evidence");
  } finally {
    global.fetch = originalFetch;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
