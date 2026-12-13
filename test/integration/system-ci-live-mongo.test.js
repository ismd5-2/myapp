const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const createApp = require("../../app");
const live = require("../../services/systemCiLive");
const Model = require("../../models/SystemCiLive");
const identity = require("../../services/releaseIdentity");
const updater = require("../../services/systemUpdates");
test("CI OIDC callback rejects unrelated runs, persists bounded tails and fences replay/reordering in Mongo", async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:(?:27017|37186)\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_live_callback", directConnection: true });
  await mongoose.connection.dropDatabase();
  await Model.init();
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const fetchOriginal = global.fetch,
    oldIdentity = identity.current,
    oldRefresh = updater.refreshAndPublish;
  const sha = "a".repeat(40);
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "fixture" };
  let updates = 0;
  identity.current = () => ({ releaseSha: sha });
  updater.refreshAndPublish = async () => {
    updates++;
  };
  global.fetch = async (url, ...args) =>
    url === "https://token.actions.githubusercontent.com/.well-known/jwks"
      ? { ok: true, text: async () => JSON.stringify({ keys: [jwk] }) }
      : fetchOriginal(url, ...args);
  const token = jwt.sign(
    {
      repository: "sample-org/widget",
      repository_id: "78102345",
      workflow_ref: "sample-org/widget/.github/workflows/full-ci.yml@refs/heads/main",
      ref: "refs/heads/main",
      event_name: "workflow_dispatch",
      sha,
      run_id: "123",
      run_attempt: "1"
    },
    privateKey,
    {
      algorithm: "RS256",
      keyid: "fixture",
      issuer: "https://token.actions.githubusercontent.com",
      audience: live.AUDIENCE,
      expiresIn: 300
    }
  );
  const post = (body, bearer = token) =>
    fetchOriginal(base + "/api/system/ci-progress", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer },
      body: JSON.stringify({ sha, phase: "checks", sequence: 1, text: "ok 1", ...body })
    });
  try {
    assert.equal((await post({}, "bad")).status, 401);
    const invalidClaims = [
      {
        repository: "unrelated-owner/widget",
        repository_id: "78102346",
        workflow_ref: "unrelated-owner/widget/.github/workflows/full-ci.yml@refs/heads/main"
      },
      { workflow_ref: "sample-org/widget/.github/workflows/ci.yml@refs/heads/main" }
    ];
    for (const override of invalidClaims) {
      const { iat, exp, ...payload } = jwt.decode(token);
      const invalidToken = jwt.sign({ ...payload, ...override }, privateKey, {
        algorithm: "RS256",
        keyid: "fixture",
        expiresIn: 300
      });
      assert.equal((await post({}, invalidToken)).status, 401);
    }

    assert.equal((await post({ sha: "b".repeat(40) })).status, 409);
    assert.equal((await post({ sequence: 2, text: "ok 2\n  error: password=fixture-secret" })).status, 200);
    const responses = await Promise.all([
      post({ sequence: 1, text: "stale" }),
      post({ sequence: 2, text: "duplicate" })
    ]);
    assert(responses.every(r => r.status === 200));
    const data = await live.snapshot({ sha, runId: 123, attempt: 1 });
    assert.match(data.checks, /ok 2/);
    assert.doesNotMatch(data.checks, /stale|duplicate|fixture-secret/);
    assert.equal(updates, 1);
    assert.equal(await live.snapshot({ sha, runId: 124, attempt: 1 }), null);
    assert.equal(await live.snapshot({ sha, runId: 123, attempt: 2 }), null);
    await Model.updateOne({ runId: "123" }, { $set: { expiresAt: new Date(0) } });
    assert.equal(await live.snapshot({ sha, runId: 123, attempt: 1 }), null);
    assert(Model.schema.indexes().some(([, options]) => options.expireAfterSeconds === 0));
  } finally {
    global.fetch = fetchOriginal;
    identity.current = oldIdentity;
    updater.refreshAndPublish = oldRefresh;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
