const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  Deposit = require("../../models/WalletDeposit"),
  Transaction = require("../../models/WalletTransaction"),
  Audit = require("../../models/AuditLog"),
  Notification = require("../../models/Notification");
const services = require("../../services"),
  { httpClient } = require("../helpers/core-client");
const uri = process.env.WALLET_MONGO_URI || "";
test(
  "deposits: settings, create replay, approval races, reject/expiry, atomic rollback, owner and grants",
  {
    timeout: 90000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) && "requires disposable wallet replica"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_deposits" });
    assert.ok((await mongoose.connection.db.admin().command({ hello: 1 })).setName);
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let original = Notification.create;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const users = await User.create(
        ["admin", "admin2", "reader", "owner", "other"].map(name => ({
          name,
          username: "deposit_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name.startsWith("admin") ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["deposits.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const clients = [];
      for (const u of users) {
        const s = await services.auth.createSession(u, { get: () => "Deposit test", ip: "127.0.0.1" });
        clients.push(await httpClient("http://127.0.0.1:" + server.address().port, s.token));
      }
      const [admin, admin2, reader, owner, other] = clients;
      const settingsPath = "/api/admin/deposits/settings",
        path = "/api/wallet/deposits";
      const input = (amount = 100) => ({ amount, note: "<img onerror=attack()>", idempotencyKey: crypto.randomUUID() });
      const review = (d, status = "approved") => ({
        path: "/api/admin/deposits/" + d.id + "/review",
        body: { status, reason: "verified payment", paymentVerified: status === "approved" }
      });
      assert.equal((await owner.request(path, "POST", input())).status, 409);
      assert.equal((await owner.request("/api/admin/deposits")).status, 403);
      assert.equal((await reader.request(settingsPath, "PUT", { enabled: true })).status, 403);
      const config = { enabled: true, minimum: 100, maximum: 10000, hours: 24, instructions: "Bank details" };
      assert.equal((await admin.request(settingsPath, "PUT", config)).status, 200);
      assert.equal((await owner.request(path, "POST", input(99))).status, 400);
      const same = input();
      const created = await Promise.all(
        Array.from({ length: 6 }, () => services.walletDeposits.create({ user: users[3] }, same))
      );
      assert.ok(
        created.every(x => x.deposit.id === created[0].deposit.id),
        JSON.stringify(created)
      );
      assert.equal(await Deposit.countDocuments(), 1);
      const d = created[0].deposit;
      assert.equal(d.instructions, "Bank details");
      assert.equal(d.userId, undefined);
      assert.equal((await other.request(path)).payload.data.items.length, 0);
      assert.equal((await owner.request(path, "POST", { ...same, amount: 101 })).status, 409);
      await admin.request(settingsPath, "PUT", { ...config, enabled: false, instructions: "Changed" });
      assert.equal((await owner.request(path, "POST", same)).payload.data.deposit.id, d.id);
      const approve = review(d);
      assert.equal((await reader.request(approve.path, "POST", approve.body)).status, 403);
      assert.equal(
        (await admin.request(approve.path, "POST", { ...approve.body, paymentVerified: false })).status,
        400
      );
      const approvals = await Promise.all(
        Array.from({ length: 6 }, (_, i) => (i % 2 ? admin : admin2).request(approve.path, "POST", approve.body))
      );
      assert.ok(
        approvals.every(x => x.status === 200),
        JSON.stringify(approvals)
      );
      assert.equal(await Transaction.countDocuments({ source: "deposit" }), 1);
      assert.equal((await owner.request("/api/wallet")).payload.data.balance, 100);
      assert.equal((await admin.request(approve.path, "POST", { ...approve.body, status: "rejected" })).status, 409);
      assert.equal((await Deposit.findById(d.id)).instructions, "Bank details");
      await admin.request(settingsPath, "PUT", config);
      const rejected = (await owner.request(path, "POST", input())).payload.data.deposit;
      const reject = review(rejected, "rejected");
      assert.equal((await admin.request(reject.path, "POST", reject.body)).status, 200);
      assert.equal((await admin.request(reject.path, "POST", reject.body)).payload.data.replayed, true);
      assert.equal((await owner.request("/api/wallet")).payload.data.balance, 100);
      const expired = (await owner.request(path, "POST", input())).payload.data.deposit;
      await Deposit.updateOne({ _id: expired.id }, { $set: { expiresAt: new Date(0) } });
      assert.equal((await admin.request(review(expired).path, "POST", approve.body)).status, 409);
      assert.equal((await owner.request(path + "?status=expired")).payload.data.items.length, 1);
      const rollback = (await owner.request(path, "POST", input())).payload.data.deposit;
      const count = await Transaction.countDocuments(),
        auditCount = await Audit.countDocuments();
      Notification.create = async () => {
        throw new Error("Injected notice failure");
      };
      await assert.rejects(
        () => services.walletDeposits.review({ user: users[0] }, rollback.id, approve.body),
        /Injected/
      );
      assert.equal((await Deposit.findById(rollback.id)).status, "pending");
      assert.equal(await Transaction.countDocuments(), count);
      assert.equal(await Audit.countDocuments(), auditCount);
      assert.equal((await services.wallet.get(users[3]._id)).balance, 100);
      Notification.create = original;
      const originalAudit = Audit.create;
      Audit.create = async (docs, options) => {
        if (docs[0].action === "deposit.approved") throw new Error("Injected deposit audit failure");
        return originalAudit.call(Audit, docs, options);
      };
      try {
        await assert.rejects(
          () => services.walletDeposits.review({ user: users[0] }, rollback.id, approve.body),
          /Injected deposit audit/
        );
        assert.equal((await Deposit.findById(rollback.id)).status, "pending");
        assert.equal(await Transaction.countDocuments(), count);
        assert.equal((await services.wallet.get(users[3]._id)).balance, 100);
      } finally {
        Audit.create = originalAudit;
      }
      assert.equal((await admin.request(review(rollback).path, "POST", approve.body)).status, 200);
      // Concurrent first-wallet creation on distinct deposit requests must preserve both credits.
      const freshA = (await other.request(path, "POST", input())).payload.data.deposit;
      const freshB = (await other.request(path, "POST", input())).payload.data.deposit;
      const fresh = await Promise.all([
        admin.request(review(freshA).path, "POST", approve.body),
        admin2.request(review(freshB).path, "POST", approve.body)
      ]);
      assert.ok(
        fresh.every(x => x.status === 200),
        JSON.stringify(fresh)
      );
      assert.equal((await other.request("/api/wallet")).payload.data.balance, 200);
      // Simultaneous opposite decisions produce one terminal result and at most one credit.
      const race = (await owner.request(path, "POST", input())).payload.data.deposit;
      const decisions = await Promise.all([
        admin.request(review(race).path, "POST", approve.body),
        admin2.request(review(race).path, "POST", { ...approve.body, status: "rejected" })
      ]);
      assert.deepEqual(decisions.map(x => x.status).sort(), [200, 409]);
      const final = await Deposit.findById(race.id);
      assert.equal(await Transaction.countDocuments({ sourceId: race.id }), final.status === "approved" ? 1 : 0);
      const sessions = require("../../models/AuthSession");
      await sessions.updateMany({ user: users[0]._id }, { $set: { reauthenticatedAt: new Date(0) } });
      assert.equal((await admin.request(review(expired).path, "POST", approve.body)).status, 403);
      assert.equal((await reader.request("/api/admin/deposits?status=all")).status, 200);
      assert.equal((await owner.request(path + "?before=bad")).status, 400);
    } finally {
      Notification.create = original;
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
