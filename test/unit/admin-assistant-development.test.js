const test = require("node:test");
const assert = require("node:assert/strict");
const service = require("../../services/adminAssistantDevelopment");
const Brief = require("../../models/AdminAssistantBrief");
const Settings = require("../../models/AdminAssistantSettings");
process.env.TOTP_ENCRYPTION_KEY =
  process.env.TOTP_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const crypto = require("../../services/secretCrypto");
const audit = require("../../services/audit");
const health = require("../../services/health");
const realtime = require("../../services/realtime");
const input = { title: "Issue title", description: "Steps", kind: "bug" };
test("brief rejects arbitrary URLs, shell fields and unbounded input", () => {
  assert.equal(service.validate(input).issueUrl, "");
  const longest = "https://github.com/" + "a".repeat(39) + "/" + "b".repeat(100) + "/issues/1234567890";
  assert.equal(service.validate({ ...input, issueUrl: longest }).issueUrl, longest);
  assert.equal(Brief.schema.path("source.issueUrl").options.maxlength, longest.length);
  assert.equal(
    service.validate({ ...input, issueUrl: "https://github.com/past-team/widget/issues/241" }).title,
    input.title
  );
  assert.equal(
    service.validate({ ...input, issueUrl: "https://github.com/past-team/widget/issues/1" }).title,
    input.title
  );
  assert.equal(
    service.validate({ ...input, issueUrl: "https://github.com/past-author/widget/issues/1" }).title,
    input.title
  );
  for (const value of [
    null,
    [],
    { ...input, command: "deploy" },
    { ...input, kind: "shell" },
    { ...input, title: "" },
    { ...input, description: "x".repeat(8001) },
    { ...input, issueUrl: "http://127.0.0.1/private" },
    { ...input, issueUrl: "https://github.com/owner/../issues/7" },
    { ...input, issueUrl: "https://github.com/owner/" + "b".repeat(101) + "/issues/1" },
    { ...input, issueUrl: "https://github.com/other/widget/issues/241/extra" },
    { ...input, issueUrl: "https://github.com/past-team/widget/issues/241?token=private" },
    { ...input, issueUrl: "https://github.com/past-team/widget/issues/1?token=private" },
    { ...input, title: 123 }
  ])
    assert.throws(
      () => service.validate(value),
      e => e.statusCode === 400
    );
});
test("brief works without key/provider and pins pending release handoff", async t => {
  const owner = "a".repeat(24),
    sha = "b".repeat(40);
  let captured;
  t.mock.method(Settings, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  t.mock.method(Brief, "countDocuments", async () => 0);
  t.mock.method(Brief, "create", async data => {
    captured = data;
    return { _id: "c".repeat(24), toObject: () => ({ ...data, _id: "c".repeat(24), mode: "manual_template" }) };
  });
  t.mock.method(health, "live", () => ({ release: { coreVersion: "1.53.0", releaseSha: sha } }));
  t.mock.method(health, "ready", () => ({ ready: true, checks: { mongodb: "up" } }));
  t.mock.method(audit, "record", async () => ({}));
  const emit = t.mock.method(realtime, "emitLocalUser", () => {});
  t.mock.method(global, "fetch", () => {
    throw Error("network must not be called");
  });
  const result = await service.create({ user: { _id: owner, role: "admin" } }, input);
  assert.equal(result.owner, undefined);
  assert.equal(captured.owner, owner);
  assert.equal(result.baseline.release.releaseSha, sha);
  assert.equal(result.baseline.checksCompleted, false);
  assert.equal(result.baseline.sourceVerification, "administrator_supplied");
  assert.equal(result.mode, "manual_template");
  assert(result.workflow.indexOf("rollback") < result.workflow.indexOf("deploy"));
  assert.equal(emit.mock.calls[0].arguments[0], owner);
});
test("brief redacts configured encrypted key and pasted credentials", async t => {
  const key = "unique-private-api-credential";
  t.mock.method(Settings, "findById", () => ({
    select: () => ({ lean: async () => ({ apiKey: crypto.encrypt(key) }) })
  }));
  t.mock.method(Brief, "countDocuments", async () => 0);
  t.mock.method(Brief, "create", async data => ({ _id: "c".repeat(24), toObject: () => data }));
  t.mock.method(audit, "record", async () => ({}));
  t.mock.method(realtime, "emitLocalUser", () => {});
  const result = await service.create(
    { user: { _id: "a".repeat(24), role: "admin" } },
    { ...input, description: key + " Authorization: Bearer private123 person@example.com" }
  );
  assert.doesNotMatch(JSON.stringify(result), /unique-private|private123|person@example.com/);
});
test("owner and expiry filters gate detail/history and reject foreign identifiers", async t => {
  const req = { user: { _id: "owner-A", role: "admin" } };
  let filter;
  t.mock.method(Brief, "findOne", value => {
    filter = value;
    return { select: () => ({ lean: async () => null }) };
  });
  await assert.rejects(service.find(req, "c".repeat(24)), e => e.statusCode === 404);
  assert.equal(filter.owner, "owner-A");
  assert(filter.expiresAt.$gt instanceof Date);
  await assert.rejects(service.find(req, "../foreign"), e => e.statusCode === 404);
  t.mock.method(Brief, "find", value => {
    filter = value;
    return { select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
  });
  await service.history(req);
  assert.equal(filter.owner, "owner-A");
  assert(filter.expiresAt.$gt instanceof Date);
});
test("strict role, active-limit and failed-audit gates protect brief creation", async t => {
  const req = { user: { _id: "a".repeat(24), role: "admin" } };
  for (const user of [undefined, { role: "moderator" }, { role: "user" }])
    await assert.rejects(service.create({ user }, input), e => e.statusCode === 403);
  const count = t.mock.method(Brief, "countDocuments", async () => 100);
  await assert.rejects(service.create(req, input), e => e.i18nKey === "admin_ai.brief_limit");
  count.mock.mockImplementation(async () => 0);
  t.mock.method(Settings, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  t.mock.method(Brief, "create", async data => ({ ...data, _id: "c".repeat(24) }));
  t.mock.method(audit, "record", async () => null);
  const deletion = t.mock.method(Brief, "deleteOne", async () => ({}));
  await assert.rejects(service.create(req, input), e => e.i18nKey === "admin_ai.audit_unavailable");
  assert.equal(deletion.mock.calls[0].arguments[0].owner, req.user._id);
});
test("brief routes reject moderators and validate before writing", async t => {
  const express = require("express");
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { role: req.get("x-fixture-role"), _id: "a".repeat(24) };
    res.apiSuccess = value => res.json(value);
    next();
  });
  app.use(require("../../routers/adminAssistant"));
  app.use((e, _req, res, _next) => res.status(e.statusCode || 500).json({ code: e.i18nKey }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const send = role =>
    fetch("http://127.0.0.1:" + server.address().port + "/briefs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-fixture-role": role },
      body: JSON.stringify({ ...input, command: "sh" })
    });
  assert.equal((await send("moderator")).status, 403);
  assert.equal((await send("admin")).status, 400);
});

test("progress validates bounded evidence, exact SHA and allowed statuses", () => {
  const body = { revision: 0, step: "test", status: "in_progress", note: "test command and result" };
  assert.equal(service.validateProgress(body).note, body.note);
  for (const invalid of [
    null,
    [],
    { ...body, command: "sh" },
    { ...body, revision: -1 },
    { ...body, revision: 0.5 },
    { ...body, step: "shell" },
    { ...body, status: "passed" },
    { ...body, note: "" },
    { ...body, note: "x".repeat(4001) },
    { ...body, releaseSha: "main" },
    { ...body, status: "reported_complete" }
  ])
    assert.throws(
      () => service.validateProgress(invalid),
      e => e.statusCode === 400
    );
  assert.equal(
    service.validateProgress({ ...body, status: "reported_complete", releaseSha: "a".repeat(40) }).releaseSha.length,
    40
  );
});
test("progress is owner scoped, append-only, CAS guarded and audited before update", async t => {
  const req = { user: { _id: "a".repeat(24), role: "admin" } },
    id = "c".repeat(24);
  const body = {
    revision: 0,
    step: "test",
    status: "reported_complete",
    note: "Authorization: Bearer private123",
    releaseSha: "b".repeat(40)
  };
  t.mock.method(Brief, "findOne", () => ({ select: () => ({ lean: async () => ({ _id: id, progress: [] }) }) }));
  t.mock.method(Settings, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  const order = [];
  t.mock.method(audit, "record", async () => {
    order.push("audit");
    return {};
  });
  let filter, update;
  const mutation = t.mock.method(Brief, "findOneAndUpdate", (f, u) => {
    order.push("update");
    filter = f;
    update = u;
    return { select: () => ({ lean: async () => ({ _id: id, revision: 1, progress: [u.$push.progress] }) }) };
  });
  const emit = t.mock.method(realtime, "emitLocalUser", () => {});
  t.mock.method(global, "fetch", () => {
    throw Error("no network");
  });
  const saved = await service.recordProgress(req, id, body);
  assert.deepEqual(order, ["audit", "update"]);
  assert.equal(filter.owner, req.user._id);
  assert(filter.expiresAt.$gt instanceof Date);
  assert.deepEqual(filter.$or, [{ revision: 0 }, { revision: { $exists: false } }]);
  assert.equal(update.$inc.revision, 1);
  assert.deepEqual(Object.keys(update), ["$push", "$inc"]);
  assert.equal(saved.progress[0].verification, "administrator_supplied");
  assert.doesNotMatch(saved.progress[0].note, /private123/);
  assert.equal(emit.mock.calls[0].arguments[0], req.user._id);
  await assert.rejects(service.recordProgress(req, id, { ...body, revision: 1 }), e => e.statusCode === 409);
  assert.equal(mutation.mock.calls.length, 1);
});
test("audit failure and lost CAS prevent recording progress", async t => {
  const req = { user: { _id: "a".repeat(24), role: "admin" } },
    id = "c".repeat(24);
  const body = { revision: 0, step: "review", status: "blocked", note: "needs source" };
  t.mock.method(Brief, "findOne", () => ({
    select: () => ({ lean: async () => ({ _id: id, revision: 0, progress: [] }) })
  }));
  t.mock.method(Settings, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  const log = t.mock.method(audit, "record", async () => null);
  const mutate = t.mock.method(Brief, "findOneAndUpdate", () => ({ select: () => ({ lean: async () => null }) }));
  await assert.rejects(service.recordProgress(req, id, body), e => e.i18nKey === "admin_ai.audit_unavailable");
  assert.equal(mutate.mock.calls.length, 0);
  log.mock.mockImplementation(async () => ({}));
  await assert.rejects(service.recordProgress(req, id, body), e => e.i18nKey === "admin_ai.progress_conflict");
  await assert.rejects(service.recordProgress({ user: { role: "moderator" } }, id, body), e => e.statusCode === 403);
});
