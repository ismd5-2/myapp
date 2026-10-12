const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const crypto = require("crypto");
const createApp = require("../../app");
const User = require("../../models/User");
const Wallet = require("../../models/Wallet");
const Transaction = require("../../models/WalletTransaction");
const Audit = require("../../models/AuditLog");
const Notification = require("../../models/Notification");
const services = require("../../services");
const { httpClient, socketClient, until } = require("../helpers/core-client");
const uri = process.env.WALLET_MONGO_URI || process.env.MONGO_URI || "";
test(
  "wallet transactions atomically enforce exact money, replay, isolation, grants, rollback, audit and realtime",
  {
    timeout: 90000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) && "requires disposable wallet replica"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_wallet_m1" });
    assert.ok(
      (await mongoose.connection.db.admin().command({ hello: 1 })).setName,
      "wallet tests require a real replica set"
    );
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const sockets = [];
    const originalAudit = Audit.create,
      originalTransaction = Transaction.create,
      originalNotification = Notification.create;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      services.realtime.init(server);
      const users = await User.create(
        ["admin", "reader", "owner", "other"].map(name => ({
          name,
          username: "wallet_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["wallets.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const clients = [];
      const base = "http://127.0.0.1:" + server.address().port;
      for (const user of users) {
        const session = await services.auth.createSession(user, { get: () => "Wallet test", ip: "127.0.0.1" });
        const client = await httpClient(base, session.token);
        client.live = await socketClient(base, session.token, services.realtime);
        sockets.push(client.live);
        clients.push(client);
      }
      const [admin, reader, owner, other] = clients;
      const id = String(users[2]._id),
        path = "/api/admin/wallets/" + id;
      const body = (type = "credit", amount = 100, reason = "test") => ({
        type,
        amount,
        reason,
        idempotencyKey: crypto.randomUUID()
      });
      assert.equal((await (await httpClient(base)).request("/api/wallet")).status, 401);
      assert.equal((await owner.request("/api/wallet")).payload.data.balance, 0);
      assert.equal((await owner.request("/api/wallet/transactions")).payload.data.items.length, 0);
      assert.equal((await other.request(path)).status, 403);
      assert.equal((await reader.request(path + "/adjustments", "POST", body())).status, 403);
      assert.equal((await owner.request("/api/wallet/adjustments", "POST", body())).status, 404);
      assert.equal((await admin.request(path + "/adjustments", "POST", body("credit", 1.5))).status, 400);
      const duplicate = body("credit", 1000, "<img onerror=attack()>");
      const results = await Promise.all(
        Array.from({ length: 6 }, () => admin.request(path + "/adjustments", "POST", duplicate))
      );
      assert.ok(
        results.every(result => result.status === 200),
        JSON.stringify(results)
      );
      assert.equal(new Set(results.map(result => result.payload.data.transaction.id)).size, 1);
      assert.equal(await Transaction.countDocuments({ user: id }), 1);
      assert.equal((await owner.request("/api/wallet")).payload.data.balance, 1000);
      assert.equal((await admin.request(path + "/adjustments", "POST", { ...duplicate, amount: 1001 })).status, 409);
      assert.equal(
        (await admin.request("/api/admin/wallets/" + users[3]._id + "/adjustments", "POST", duplicate)).status,
        409
      );
      await until(() => owner.live.events.some(([event]) => event === "wallet:changed"));
      assert.equal(
        other.live.events.some(([event]) => event === "wallet:changed" || event === "admin:wallet-changed"),
        false
      );
      assert.equal(
        reader.live.events.some(([event]) => event === "wallet:changed"),
        false
      );
      await until(() => reader.live.events.some(([event]) => event === "admin:wallet-changed"));
      assert.equal(await Notification.countDocuments({ user: id, category: "account" }), 1);
      assert.equal(await Audit.countDocuments({ target: id, resource: "wallet" }), 1);
      const debits = await Promise.all(
        Array.from({ length: 5 }, () => admin.request(path + "/adjustments", "POST", body("debit", 300)))
      );
      assert.equal(debits.filter(result => result.status === 200).length, 3);
      assert.equal(debits.filter(result => result.status === 409).length, 2);
      assert.equal((await owner.request("/api/wallet")).payload.data.balance, 100);
      for (const [model, original] of [
        [Audit, originalAudit],
        [Transaction, originalTransaction],
        [Notification, originalNotification]
      ]) {
        const before = await Wallet.findOne({ user: id }).lean(),
          count = await Transaction.countDocuments({ user: id });
        model.create = async () => {
          throw new Error("Injected persistence failure");
        };
        assert.equal((await admin.request(path + "/adjustments", "POST", body())).status, 500);
        model.create = original;
        const after = await Wallet.findOne({ user: id }).lean();
        assert.equal(after.balance, before.balance);
        assert.equal(after.revision, before.revision);
        assert.equal(await Transaction.countDocuments({ user: id }), count);
      }
      assert.equal(
        (await admin.request(path + "/adjustments", "POST", body("credit", services.wallet.MAX_BALANCE))).status,
        409
      );
      const missing = new mongoose.Types.ObjectId().toString();
      assert.equal((await admin.request("/api/admin/wallets/" + missing + "/adjustments", "POST", body())).status, 404);
      assert.equal(await Wallet.countDocuments({ user: missing }), 0);
      // Concurrent first wallet creation with different keys must preserve both credits.
      const fresh = "/api/admin/wallets/" + users[3]._id;
      const freshResults = await Promise.all([
        admin.request(fresh + "/adjustments", "POST", body()),
        admin.request(fresh + "/adjustments", "POST", body())
      ]);
      assert.ok(
        freshResults.every(result => result.status === 200),
        JSON.stringify(freshResults)
      );
      assert.equal((await other.request("/api/wallet")).payload.data.balance, 200);
      for (let n = 0; n < 20; n++) await services.wallet.adjust({ user: users[0], lang: "en" }, id, body());
      const first = (await owner.request("/api/wallet/transactions")).payload.data;
      assert.equal(first.items.length, 20);
      assert.ok(first.next);
      const second = (await owner.request("/api/wallet/transactions?before=" + first.next)).payload.data;
      assert.equal(second.items.length, 4);
      const all = [...second.items, ...first.items].sort((a, b) => a.sequence - b.sequence);
      let balance = 0;
      for (const item of all) {
        assert.equal(item.balanceBefore, balance);
        balance += item.type === "credit" ? item.amount : -item.amount;
        assert.equal(item.balanceAfter, balance);
        assert.equal(item.actorId, undefined);
      }
      assert.equal(balance, (await owner.request("/api/wallet")).payload.data.balance);
      assert.equal((await other.request("/api/wallet/transactions?userId=" + id)).payload.data.items.length, 2);
      assert.equal((await admin.request("/api/admin/wallets?search=%5B")).status, 200);
      assert.equal((await admin.request("/api/admin/wallets?search=%5B")).payload.data.items.length, 0);
      assert.equal((await owner.request("/api/wallet/transactions?before=oops")).status, 400);
      const sessions = require("../../models/AuthSession");
      await sessions.updateMany({ user: users[0]._id }, { $set: { reauthenticatedAt: new Date(Date.now() - 600000) } });
      assert.equal((await admin.request(path + "/adjustments", "POST", body())).status, 403);
    } finally {
      Audit.create = originalAudit;
      Transaction.create = originalTransaction;
      Notification.create = originalNotification;
      for (const socket of sockets) socket.ws.close();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
