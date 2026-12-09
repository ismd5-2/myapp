const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const uri = process.env.TEST_MONGO_URI;
test(
  "Cloudflare manager persists scoped previews, drift and recovery on MongoDB",
  {
    skip: !uri ? "TEST_MONGO_URI is required" : false
  },
  async t => {
    const zones = require("../../models/CloudflareManagerZone");
    const ops = require("../../models/CloudflareManagerOperation");
    const Z = require("../../services/cloudflareManagerZones");
    const O = require("../../services/cloudflareManagerOperations");
    const defense = require("../../services/cloudflareDefense");
    const audit = require("../../services/audit");
    const crypto = require("../../services/secretCrypto");
    const zoneA = "a".repeat(32);
    const zoneB = "b".repeat(32);
    const store = new Map([
      [zoneA, new Map()],
      [zoneB, new Map()]
    ]);
    let serial = 0;
    let timeout = false;
    const token = crypto.encrypt("fixture-token-example");
    await mongoose.connect(uri, { dbName: "cloudflare_manager_" + process.pid });
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    t.mock.method(defense, "settings", () => ({}));
    t.mock.method(audit, "record", async () => true);
    t.mock.method(defense, "requestWithToken", async (_token, path, options) => {
      const match = path.match(/^\/zones\/([a-f0-9]{32})\/dns_records(?:\/([a-z0-9]+))?(?:\?(.*))?$/);
      assert.ok(match, path);
      const records = store.get(match[1]);
      if (match[2] === "batch") {
        for (const row of options.body.posts) {
          assert.ok(row.comment.startsWith("Managed DNS operation "));
          assert.equal(row.tags, undefined);
          const id = (++serial).toString(16).padStart(32, "0");
          records.set(id, { id, ...row, proxiable: true });
        }
        for (const row of options.body.patches) records.set(row.id, { ...records.get(row.id), ...row });
        for (const row of options.body.deletes) records.delete(row.id);
        if (timeout) {
          timeout = false;
          throw new Error("provider timed out after write");
        }
        return {};
      }
      if (match[2]) {
        const item = records.get(match[2]);
        if (!item) throw Object.assign(new Error("not found"), { providerStatus: 404 });
        if (options.method === "PATCH") Object.assign(item, options.body);
        return item;
      }
      const params = new URLSearchParams(match[3]);
      const name = params.get("name.exact");
      const result = [...records.values()].filter(row => !name || name === row.name);
      return { result, result_info: { total_count: result.length, total_pages: 1 } };
    });
    await zones.create([
      { _id: zoneA, name: "a.example.com", revision: 1, dnsEnabled: true, dnsToken: token, readToken: token },
      { _id: zoneB, name: "b.example.com", revision: 1, dnsEnabled: false, dnsToken: token, readToken: token }
    ]);
    const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" } };
    const create = value => ({ action: "create", record: { name: "test", type: "A", content: value, proxied: true } });
    assert.equal((await Z.list(req.user)).length, 2);
    await assert.rejects(O.preview(req, zoneB, create("192.0.2.1")), { statusCode: 403 });
    await assert.rejects(O.preview({ user: { ...req.user, role: "user" } }, zoneA, create("192.0.2.1")), {
      statusCode: 403
    });
    const preview = await O.preview(req, zoneA, create("192.0.2.1"));
    timeout = true;
    const saved = await O.confirm(req, zoneA, preview.id, { confirmed: true });
    assert.equal(saved.state, "saved");
    assert.equal(store.get(zoneA).size, 1);
    assert.equal((await O.confirm(req, zoneA, preview.id, { confirmed: true })).state, "saved");
    assert.equal(store.get(zoneA).size, 1);
    const id = saved.after[0].id;
    const edit = await O.preview(req, zoneA, {
      action: "edit",
      recordId: id,
      record: { name: "test", content: "192.0.2.3", ttl: 1 }
    });
    store.get(zoneA).get(id).content = "192.0.2.2";
    store.get(zoneA).get(id).comment = "Existing operator comment";
    await assert.rejects(O.confirm(req, zoneA, edit.id, { confirmed: true }), { statusCode: 409 });
    const remove = await O.preview(req, zoneA, { action: "delete", recordId: id });
    await assert.rejects(O.confirm(req, zoneA, remove.id, { confirmed: true, hostname: "wrong" }), { statusCode: 400 });
    assert.equal(
      (await O.confirm(req, zoneA, remove.id, { confirmed: true, hostname: "test.a.example.com" })).state,
      "saved"
    );
    assert.equal(store.get(zoneA).size, 0);
    const restore = await O.preview(req, zoneA, { action: "restore", operation: remove.id });
    const recovered = await O.confirm(req, zoneA, restore.id, { confirmed: true });
    assert.equal(recovered.state, "saved");
    assert.notEqual(recovered.after[0].id, id);
    assert.equal(recovered.after[0].content, "192.0.2.2");
    assert.equal(recovered.after[0].comment, "Existing operator comment");
    assert.equal(store.get(zoneB).size, 0);
    assert.equal(await ops.countDocuments({ zone: zoneA }), 4);

    const exported = await O.exportDns(zoneA);
    assert.equal(exported.zone, zoneA);
    assert.equal(exported.records.length, 1);
    const bulk = {
      action: "import",
      zone: zoneA,
      records: [
        { ...exported.records[0], change: "delete" },
        { change: "upsert", name: "same", type: "A", content: "192.0.2.8" },
        { change: "upsert", name: "same", type: "A", content: "192.0.2.9" }
      ]
    };
    await assert.rejects(O.preview(req, zoneA, { ...bulk, zone: zoneB }), { statusCode: 400 });
    const imported = await O.preview(req, zoneA, bulk);
    await assert.rejects(O.confirm(req, zoneA, imported.id, { confirmed: true }), { statusCode: 400 });
    timeout = true;
    const applied = await O.confirm(req, zoneA, imported.id, { confirmed: true, hostname: "a.example.com" });
    assert.equal(applied.state, "saved");
    assert.deepEqual(
      applied.after.map(row => row.content),
      ["192.0.2.8", "192.0.2.9"]
    );
    assert.ok(applied.after.every(row => row.comment === ""));
    assert.deepEqual(
      (await O.history(zoneA, { action: "import", hostname: "same" })).items.map(row => row.id),
      [imported.id]
    );
    const undo = await O.preview(req, zoneA, { action: "restore", operation: imported.id });
    assert.equal(undo.details.confirmation, "a.example.com");
    assert.equal((await O.confirm(req, zoneA, undo.id, { confirmed: true, hostname: "a.example.com" })).state, "saved");
    assert.equal(store.get(zoneA).size, 1);
    assert.equal([...store.get(zoneA).values()][0].comment, "Existing operator comment");

    const jobs = require("../../services/jobQueue");
    const User = require("../../models/User");
    const handlers = new Map();
    const accepted = [];
    await zones.updateOne({ _id: zoneA }, { $set: { cacheEnabled: true, cacheToken: token } });
    t.mock.method(jobs, "register", (name, handle) => handlers.set(name, handle));
    const jobId = new mongoose.Types.ObjectId();
    t.mock.method(jobs, "enqueue", async () => ({ _id: jobId }));
    t.mock.method(User, "findById", () => ({ lean: async () => req.user }));
    const previousRequest = defense.requestWithToken;
    let rateLimit = true;
    t.mock.method(defense, "requestWithToken", async (credential, path, options) => {
      if (!path.endsWith("/purge_cache")) return previousRequest(credential, path, options);
      assert.equal(path, "/zones/" + zoneA + "/purge_cache");
      if (rateLimit && accepted.length) {
        rateLimit = false;
        throw Object.assign(new Error("429"), { providerStatus: 429, retryAfterMs: 12000 });
      }
      accepted.push(...options.body.files);
      return {};
    });
    O.register();
    const urls = Array.from({ length: 27 }, (_, index) => "https://test.a.example.com/file?i=" + index);
    const review = await O.preview(req, zoneA, { action: "purge", urls });
    const queued = await O.confirm(req, zoneA, review.id, { confirmed: true });
    assert.equal(queued.state, "queued");
    const run = handlers.get("cloudflare.purge");
    const payload = { operationId: review.id, zoneId: zoneA };
    const attempt = { id: String(jobId), runToken: "fixture", assertLease() {}, attempt: 1, maxAttempts: 5 };
    await assert.rejects(run(payload, attempt), error => error.retryDelayMs === 12000);
    assert.equal(accepted.length, 25);
    const result = await run(payload, { ...attempt, attempt: 2 });
    assert.deepEqual(accepted, urls);
    assert.equal(result.accepted, 27);
    assert.equal(result.contentVerification, "unverified");
  }
);
