"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const uri = process.env.VPS_DASHBOARD_TEST_MONGO_URI;
if (uri && !/\/vps_dashboard_test(?:[?]|$)/.test(uri)) throw new Error("dedicated_vps_dashboard_database_required");
process.env.TOTP_ENCRYPTION_KEY ||= "a".repeat(64);
process.env.REALTIME_DRIVER = "memory";
const Host = require("../../models/AdminOperationHost"),
  Node = require("../../models/VpsNode");
const Op = require("../../models/VpsOperation"),
  Cluster = require("../../models/VpsCluster");
const fleet = require("../../services/vpsFleet"),
  bridge = require("../../services/adminHostBridge");
test(
  "real Mongo enrollment, label updates and removal automatically change the Overview roster",
  { skip: !uri },
  async t => {
    await mongoose.connect(uri);
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Host.init(), Node.init(), Op.init(), Cluster.init()]);
      t.mock.method(require("../../services/systemUpdates"), "available", async () => false);
      const req = {
        user: { _id: new mongoose.Types.ObjectId(), role: "admin" },
        ip: "127.0.0.1",
        get: () => "VPS Dashboard fixture"
      };
      const created = await fleet.create(
        req,
        {
          label: "Auto VPS",
          address: "192.0.2.33",
          port: 22,
          username: "root",
          fingerprint: "SHA256:" + "a".repeat(43),
          password: "isolated-test-password"
        },
        "dashboard_create_request_123456"
      );
      const id = String(created.node);
      await fleet.operation(req, created.id, "cancel");
      assert.equal(await Host.countDocuments(), 0, "enrollment must not duplicate inventory credentials");
      const list = await bridge.list({ includeFleet: true });
      assert.equal(list.find(host => host.id === id).label, "Auto VPS");
      assert.equal(
        (await bridge.list()).some(host => host.id === id),
        false,
        "manual capacity actions remain separate"
      );
      assert.equal(JSON.stringify(list).includes("isolated-test-password"), false);
      assert.equal(JSON.stringify(list).includes("connectionEncrypted"), false);
      await fleet.edit(req, id, { revision: 1, label: "Renamed VPS" }, "dashboard_rename_request_123456");
      assert.equal((await bridge.list({ includeFleet: true })).find(host => host.id === id).label, "Renamed VPS");
      await Node.updateOne({ _id: id }, { $set: { activeRegistration: false, state: "removed" } });
      assert.equal(
        (await bridge.list({ includeFleet: true })).some(host => host.id === id),
        false
      );
      assert.equal(await Host.countDocuments(), 0);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
