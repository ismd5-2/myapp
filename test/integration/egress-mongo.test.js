"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const policy = require("../../services/egress/policy");
const store = require("../../services/egress/store");
const uri = process.env.UI3_CRON_MONGO_URI || process.env.MONGO_URI || "";
test(
  "outbound policy protects credentials, serializes edits, fences probes and bounds history",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:(?:27017|37099)\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_outbound"));
    const db = mongoose.connection.db;
    t.after(async () => {
      await db.dropDatabase();
      await mongoose.disconnect();
    });
    await db.dropDatabase();
    const before = await store.load();
    assert.deepEqual(policy.select(before, "cron"), [null]);
    const row = {
      type: "http",
      name: "test",
      enabled: true,
      host: "proxy.example.org",
      port: 80,
      username: "user",
      password: "only-in-test"
    };
    const saved = await store.write({ revision: 0, action: "profile", row });
    const profile = saved.profiles[0];
    assert.equal(JSON.stringify(policy.view(saved)).includes(row.password), false);
    const value = await db.collection("outboundpolicies").findOne({ _id: "active" });
    assert.equal(JSON.stringify(value).includes(row.password), false);
    assert.match(value.secretEncrypted, /^v[12]\./);
    const rule = { scope: "cron", target: profile.id, mode: "strict" };
    const edits = await Promise.allSettled([1, 2].map(() => store.write({ revision: 1, action: "rule", row: rule })));
    assert.equal(edits.filter(r => r.status === "fulfilled").length, 1);
    const updated = await store.load();
    assert.equal(updated.revision, 2);
    assert.equal(policy.select(updated, "cron")[0].id, profile.id);
    const lease = await store.claim(profile, false);
    assert.ok(lease);
    assert.equal(await store.claim(profile, true), null);
    assert.equal(await store.report({ ...lease, until: lease.until - 1 }, { ok: false }), false);
    assert.equal(await store.report(lease, { ok: true, ms: 8 }), true);
    assert.equal(await store.claim(profile, false), null);
    assert.equal((await store.statuses([profile]))[profile.id].ms, 8);
    for (let i = 0; i < 260; i++) store.event("cron", profile.id, Date.now(), true, 200, i, 1);
    await store.flush();
    const logs = await store.recent();
    assert.equal(logs.length, 250);
    assert.equal(logs[0].up, 259);
    await db
      .collection("outboundpolicies")
      .updateOne({ _id: "active" }, { $set: { version: "invalid", secretEncrypted: "invalid" } });
    await assert.rejects(store.load());
  }
);
