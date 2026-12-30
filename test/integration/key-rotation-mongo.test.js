const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const mongoose = require("mongoose");
const rotation = require("../../services/keyRotation");
const cipher = require("../../services/secretCrypto");
const Run = require("../../models/KeyRotationRun");
const Audit = require("../../models/AuditLog");
test(
  "key rotation fences approved scope, preserves string IDs and never runs before durable audit",
  {
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica",
    timeout: 120000
  },
  async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nc-rotation-db-"));
    const previous = {
      SECRET_KEYRING_FILE: process.env.SECRET_KEYRING_FILE,
      TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY
    };
    await mongoose.connect(process.env.MONGO_URI.replace(/app_ci$/, "app_ci_nc_key_rotation"));
    const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" }, get: () => "fixture" };
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Run.init(), Audit.init()]);
      delete process.env.SECRET_KEYRING_FILE;
      process.env.TOTP_ENCRYPTION_KEY = "11".repeat(32);
      const old = cipher.encrypt("rotate-fixture-private");
      const desk = mongoose.connection.db.collection("mcpdeskrecords");
      await desk.insertOne({ slot: "memory", secret: cipher.encrypt("private-desk") });
      const remote = mongoose.connection.db.collection("mcpremotes");
      const { insertedId } = await remote.insertOne({
        owner: req.user._id,
        provider: "github",
        encrypted: cipher.encrypt("rotate-fixture-outbound")
      });
      await mongoose.connection.db.collection("pushconfigs").insertOne({ _id: "vapid", privateKey: old });
      await mongoose.connection.db
        .collection("configs")
        .insertOne({ key: "smtp_password", value: old, type: "string", public: false });
      const profiles = mongoose.connection.db.collection("outboundprofiles");
      const routes = mongoose.connection.db.collection("outboundroutes");
      await profiles.insertOne({
        _id: "fixture",
        secretEncrypted: old,
        summaryEncrypted: cipher.encrypt("masked-profile")
      });
      await routes.insertOne({ _id: "cron", secretEncrypted: cipher.encrypt("private-route") });
      const file = path.join(directory, "keyring.json");
      const data = {
        purpose: "secrets",
        active: "next",
        legacyKeyId: "initial",
        keys: { initial: "11".repeat(32), next: "22".repeat(32), third: "33".repeat(32) }
      };
      await fs.writeFile(file, JSON.stringify(data), { mode: 0o600 });
      process.env.SECRET_KEYRING_FILE = file;
      const preview = await rotation.preview(req);
      assert.equal(
        preview.counts.reduce((n, item) => n + item.needsRotation, 0),
        7
      );
      // Created after approval: must be left for a new preview, including string IDs.
      await mongoose.connection.db.collection("pushconfigs").insertOne({ _id: "zz-future", privateKey: old });
      const create = Audit.create;
      Audit.create = async () => {
        throw new Error("rotation_audit_failure");
      };
      try {
        await assert.rejects(rotation.execute(req, preview.id, { confirmed: true }), { statusCode: 503 });
      } finally {
        Audit.create = create;
      }
      assert.equal((await Run.findById(preview.id)).status, "preview");
      await Promise.all([
        rotation.execute(req, preview.id, { confirmed: true }),
        rotation.execute(req, preview.id, { confirmed: true })
      ]);
      const deadline = Date.now() + 30000;
      let row;
      do {
        row = await Run.findById(preview.id).lean();
        if (!["queued", "running"].includes(row.status)) break;
        await new Promise(resolve => setTimeout(resolve, 20));
      } while (Date.now() < deadline);
      assert.equal(row.status, "completed", JSON.stringify(row));
      assert.equal(row.changed, 7);
      const profile = await profiles.findOne({ _id: "fixture" });
      const route = await routes.findOne({ _id: "cron" });
      for (const item of [profile.secretEncrypted, profile.summaryEncrypted, route.secretEncrypted])
        assert.equal(cipher.inspect(item).keyId, "next");
      assert.equal(cipher.decrypt(profile.secretEncrypted), "rotate-fixture-private");
      assert.equal(cipher.decrypt(profile.summaryEncrypted), "masked-profile");
      assert.equal(cipher.decrypt(route.secretEncrypted), "private-route");
      const saved = await desk.findOne({ slot: "memory" });
      assert.equal(cipher.inspect(saved.secret).keyId, "next");
      assert.equal(cipher.decrypt(saved.secret), "private-desk");
      const rotated = await remote.findOne({ _id: insertedId });
      assert.equal(cipher.inspect(rotated.encrypted).keyId, "next");
      assert.equal(cipher.decrypt(rotated.encrypted), "rotate-fixture-outbound");
      const changed = await mongoose.connection.db.collection("pushconfigs").findOne({ _id: "vapid" });
      assert.equal(cipher.inspect(changed.privateKey).keyId, "next");
      assert.equal(cipher.decrypt(changed.privateKey), "rotate-fixture-private");
      assert.equal(
        (await mongoose.connection.db.collection("pushconfigs").findOne({ _id: "zz-future" })).privateKey,
        old
      );
      const cancelled = await rotation.preview(req);
      await rotation.cancel(req, cancelled.id);
      assert.equal((await Run.findById(cancelled.id)).status, "cancelled");
      const stale = await rotation.preview(req);
      data.active = "third";
      await fs.writeFile(file, JSON.stringify(data), { mode: 0o600 });
      await assert.rejects(rotation.execute(req, stale.id, { confirmed: true }), { statusCode: 409 });
      await assert.rejects(rotation.list({ user: { role: "user" } }), { statusCode: 403 });
      assert.doesNotMatch(
        JSON.stringify(await rotation.list(req)),
        /rotate-fixture-private|rotate-fixture-outbound|1111111111111111|2222222222222222/
      );
    } finally {
      await rotation.stop();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
