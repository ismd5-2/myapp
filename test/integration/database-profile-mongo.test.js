"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { Long, ObjectId } = require("bson");
const profile = require("../../services/databaseProfile");
const sampling = require("../../services/databaseIndexSampling");
const advisor = require("../../services/databaseAdvisor");
const Profile = require("../../models/DatabaseProfileSample");
const Sample = require("../../models/DatabaseIndexSample");
const uri = process.env.DB3_TEST_MONGO_URI;
test(
  "DB8 samples actual types, relates loaded models, compares snapshots and tracks watched index counters",
  { skip: !uri && "needs DB3 test replica" },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
    await mongoose.connect(uri, { dbName: "db3_ci_profile" });
    const db = mongoose.connection;
    t.after(async () => {
      await db.dropDatabase();
      await mongoose.disconnect();
    });
    await db.dropDatabase();
    const collection = "samples";
    const scope = { database: db.db.databaseName, collection };
    const model = new mongoose.Schema({
      _id: Number,
      name: String,
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      options: [{ enabled: Boolean }]
    });
    db.model("ExampleProfile", model, collection);
    const col = db.db.collection(collection);
    await col.insertMany(
      Array.from({ length: 100 }, (_, i) => ({
        _id: i,
        owner: new ObjectId(),
        amount: Long.fromNumber(3),
        options: [{ enabled: true }, { enabled: false }],
        ...(i < 10 ? {} : { name: i < 15 ? null : "private-sample-" + i }),
        secretKey: "must-not-leak"
      }))
    );
    await col.createIndex({ name: 1 });
    const user = { role: "user", permissions: { admin: ["database.documents.read", "database.index.read"] } };
    const first = await profile.sample(user, scope, db);
    assert.equal(first.sampled, 100);
    const name = first.fields.find(item => item.path === "name");
    assert.equal(name.percent, 90);
    assert.equal(name.missing, 10);
    assert.equal(name.nulls, 5);
    assert.equal(name.types.String, 85);
    assert.ok(name.indexedBy.includes("name_1"));
    assert.equal(first.fields.find(v => v.path === "amount").types.Long, 100);
    assert.equal(first.fields.find(v => v.path === "owner").ref, "User");
    assert.equal(first.fields.find(v => v.path === "options[].enabled").types.Boolean, 100);
    assert.equal(first.model, "ExampleProfile");
    assert.doesNotMatch(JSON.stringify(await Profile.find().lean()), /private-sample|must-not-leak|secretKey/);
    await col.updateOne({ _id: 20 }, { $set: { name: 5, optional: true } });
    user.permissions.admin.pop();
    const next = await profile.sample(user, { ...scope, previousId: first.id }, db);
    const changed = next.fields.find(v => v.path === "name");
    assert.equal(changed.difference, "type_changed");
    assert.deepEqual(changed.mismatch, ["Int32"]);
    assert.equal(next.fields.find(v => v.path === "optional").difference, "new_path");
    assert.equal(next.indexStatus, "restricted");
    assert.equal(next.indexes.length, 0);
    assert.equal((await profile.sample(user, { ...scope, limit: 10 }, db)).reason, "limit");
    assert.equal((await profile.history(user, scope, db)).items.length, 3);
    await assert.rejects(profile.sample(user, { ...scope, limit: 501 }, db), { statusCode: 400 });
    await assert.rejects(profile.sample(user, { ...scope, previousId: new ObjectId().toHexString() }, db), {
      statusCode: 404
    });
    await assert.rejects(profile.history({}, scope, db), { statusCode: 403 });
    const at = new Date();
    const capture = data => sampling.capture({ ...data, at });
    const usage = await advisor.usage(scope, db, capture);
    assert.equal(usage.sampled, true);
    await advisor.usage(scope, db, capture);
    assert.equal(await Sample.countDocuments(), 1);
    await sampling.tick(db, new Date(+at + sampling.HOUR));
    const history = await Sample.find().sort({ bucket: 1 }).lean();
    assert.equal(history.length, 2);
    assert.equal(history[0].nodes[0].node, history[1].nodes[0].node);
    assert.ok(history[1].nodes[0].indexes.some(index => index.name === "name_1"));
    assert.doesNotMatch(JSON.stringify(history), /private-sample|must-not-leak|partialFilterExpression/);
  }
);
