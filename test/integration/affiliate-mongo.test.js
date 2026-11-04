const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Commission = require("../../models/AffiliateCommission"),
  Referral = require("../../models/AffiliateReferral"),
  Account = require("../../models/AffiliateAccount"),
  Transaction = require("../../models/WalletTransaction"),
  Audit = require("../../models/AuditLog"),
  services = require("../../services"),
  affiliate = require("../../services/affiliate"),
  commerce = require("../../services/commerce"),
  { httpClient } = require("../helpers/core-client");
const uri = process.env.WALLET_MONGO_URI || "";
test(
  "affiliate attribution, snapshot, atomic payout/debt/refund, concurrent replays, permission and failure rollback",
  {
    timeout: 120000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) && "requires isolated replica"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_affiliate" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let original = Audit.create;
    try {
      await new Promise(r => server.once("listening", r));
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const make = async name =>
        User.create({
          name,
          username: "affiliate_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name.startsWith("admin") ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["affiliate.read"] : [] },
          settings: { loginAlerts: false }
        });
      const [admin, admin2, referrer, existing, reader] = await Promise.all(
        ["admin", "admin2", "referrer", "existing", "reader"].map(make)
      );
      const req = { user: admin, lang: "vi" },
        req2 = { user: admin2, lang: "vi" },
        ref = { user: referrer, lang: "vi" };
      const base = "http://127.0.0.1:" + server.address().port;
      const refSession = await services.auth.createSession(referrer, { get: () => "test", ip: "127.0.0.1" });
      const readSession = await services.auth.createSession(reader, { get: () => "test", ip: "127.0.0.1" });
      await services.auth.createSession(existing, { get: () => "test", ip: "127.0.0.1" });
      const visitor = await httpClient(base),
        refClient = await httpClient(base, refSession.token),
        readClient = await httpClient(base, readSession.token);
      const summary = await affiliate.summary(ref);
      assert.equal(summary.settings.enabled, false);
      await visitor.request(summary.path);
      assert.equal(visitor.jar.affiliate_ref, undefined);
      await affiliate.savePolicy(req, "global", { enabled: true, windowDays: 30, revision: 0 });
      assert.equal((await visitor.request(summary.path)).status, 302);
      assert.match(visitor.jar.affiliate_ref, /^[a-f0-9]{64}$/);
      const first = await make("buyer"),
        buyer = { user: first, lang: "vi" };
      await services.auth.createSession(first, { cookies: visitor.jar, get: () => "Signup session", ip: "127.0.0.1" });
      const referral = await Referral.findOne({ buyer: first._id });
      assert.equal(String(referral.referrer), String(referrer._id));
      await affiliate.attach(existing._id, { cookies: visitor.jar });
      assert.equal((await Referral.findOne({ buyer: existing._id })).referrer, null);
      const secondVisitor = await httpClient(base);
      await secondVisitor.request(summary.path);
      const signup = await secondVisitor.request("/api/auth/register", "POST", {
        name: "Signup",
        username: "affiliate_signup",
        email: "signup@example.invalid",
        password: "Test-only12345",
        privacyConsent: true
      });
      assert.equal(signup.status, 201);
      assert.equal(
        String((await Referral.findOne({ buyer: signup.payload.data.user._id })).referrer),
        String(referrer._id)
      );
      await affiliate.attach(referrer._id, { cookies: secondVisitor.jar });
      assert.equal((await Referral.findOne({ buyer: referrer._id })).referrer, null);
      await affiliate.attach(first._id, { cookies: secondVisitor.jar });
      assert.equal(String((await Referral.findOne({ buyer: first._id })).referrer), String(referrer._id));
      const product = await commerce.saveProduct(req, null, {
        sku: "affiliate_item",
        name: "Product",
        description: "Public",
        kind: "digital",
        price: 100,
        active: true,
        delivery: "private",
        addon: "",
        days: 0,
        requirePurchase: false
      });
      await affiliate.savePolicy(req, product.id.toUpperCase(), { mode: "percent", value: 1000, revision: 0 });
      await services.wallet.adjust(req, String(first._id), {
        type: "credit",
        amount: 3000,
        reason: "Isolated",
        idempotencyKey: crypto.randomUUID()
      });
      const buy = async qty => {
        const q = await commerce.getCart(buyer);
        await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: product.id, quantity: qty }] });
        const cart = await commerce.getCart(buyer);
        return commerce.checkout(buyer, {
          revision: cart.revision,
          quoteHash: cart.quoteHash,
          idempotencyKey: crypto.randomUUID()
        });
      };
      const order = (await buy(2)).order;
      let c = await Commission.findOne({ order: order.id }).lean();
      assert.equal(c.amount, 20);
      assert.equal(c.status, "pending");
      assert.equal((await readClient.request("/api/admin/affiliate/policies")).status, 200);
      assert.equal((await readClient.request("/api/admin/affiliate/policies/global", "PUT", {})).status, 403);
      assert.equal((await refClient.request("/api/admin/affiliate/commissions")).status, 403);
      assert.equal((await affiliate.list({ user: existing })).items.length, 0);
      await affiliate.savePolicy(req, product.id, { mode: "fixed", value: 7, revision: 1 });
      c = await Commission.findById(c._id).lean();
      assert.equal(c.policy[0].value, 1000);
      assert.equal(c.amount, 20);
      const decisions = await Promise.all([
        affiliate.decide(req, String(c._id), { decision: "approve", reason: "review" }),
        affiliate.decide(req2, String(c._id), { decision: "approve", reason: "other review" })
      ]);
      assert.equal(decisions.filter(x => !x.replayed).length, 1);
      await assert.rejects(() => affiliate.transfer(buyer, String(c._id)), { statusCode: 404 });
      const pays = await Promise.all([affiliate.transfer(ref, String(c._id)), affiliate.transfer(ref, String(c._id))]);
      assert.equal(pays.filter(x => !x.replayed).length, 1);
      assert.equal((await services.wallet.get(referrer._id)).balance, 20);
      assert.equal(await Transaction.countDocuments({ source: "affiliate_payment", sourceId: c._id }), 1);
      await services.wallet.adjust(req, String(referrer._id), {
        type: "debit",
        amount: 15,
        reason: "Isolated spend",
        idempotencyKey: crypto.randomUUID()
      });
      const refund = await Promise.all([
        commerce.refund(req, order.id, { reason: "full refund" }),
        commerce.refund(req2, order.id, { reason: "again" })
      ]);
      assert.equal(refund.filter(x => !x.replayed).length, 1);
      assert.equal((await services.wallet.get(first._id)).balance, 3000);
      assert.equal((await services.wallet.get(referrer._id)).balance, 0);
      c = await Commission.findById(c._id).lean();
      assert.equal(c.status, "canceled");
      assert.equal(c.recovered, 5);
      assert.equal(c.debtAdded, 15);
      assert.equal((await Account.findOne({ user: referrer._id })).debt, 15);
      assert.equal(await Transaction.countDocuments({ source: "affiliate_reversal", sourceId: c._id }), 1);
      await assert.rejects(() => affiliate.transfer(ref, String(c._id)), { statusCode: 409 });
      const o2 = (await buy(3)).order,
        c2 = await Commission.findOne({ order: o2.id }).lean();
      assert.equal(c2.amount, 21);
      await affiliate.decide(req, String(c2._id), { decision: "approve", reason: "review" });
      original = Audit.create;
      Audit.create = async function (docs, ...args) {
        if (docs.some(d => d.action === "affiliate.transfer")) throw new Error("Injected payout audit failure");
        return original.call(this, docs, ...args);
      };
      await assert.rejects(() => affiliate.transfer(ref, String(c2._id)), /Injected/);
      Audit.create = original;
      assert.equal((await Commission.findById(c2._id)).status, "available");
      assert.equal((await Account.findOne({ user: referrer._id })).debt, 15);
      assert.equal((await services.wallet.get(referrer._id)).balance, 0);
      await affiliate.transfer(ref, String(c2._id));
      assert.equal((await services.wallet.get(referrer._id)).balance, 6);
      assert.equal((await Account.findOne({ user: referrer._id })).debt, 0);
      Audit.create = async function (docs, ...args) {
        if (docs.some(d => d.action === "affiliate.refund")) throw new Error("Injected refund audit failure");
        return original.call(this, docs, ...args);
      };
      await assert.rejects(() => commerce.refund(req, o2.id, { reason: "refund" }), /Injected/);
      Audit.create = original;
      assert.equal((await Commission.findById(c2._id)).status, "paid");
      assert.equal((await services.wallet.get(referrer._id)).balance, 6);
      await commerce.refund(req, o2.id, { reason: "refund" });
      assert.equal((await services.wallet.get(referrer._id)).balance, 0);
      assert.equal((await Account.findOne({ user: referrer._id })).debt, 15);
      const o3 = (await buy(1)).order,
        c3 = await Commission.findOne({ order: o3.id }).lean();
      await commerce.refund(req, o3.id, { reason: "before approval" });
      assert.equal((await Commission.findById(c3._id)).status, "canceled");
      await assert.rejects(() => affiliate.decide(req, String(c3._id), { decision: "approve", reason: "invalid" }), {
        statusCode: 409
      });
      await Referral.updateOne({ buyer: first._id }, { $set: { expiresAt: new Date(0) } });
      const o4 = (await buy(1)).order;
      assert.equal(await Commission.countDocuments({ order: o4.id }), 0);
      await Referral.updateOne({ buyer: first._id }, { $set: { expiresAt: new Date(Date.now() + 86400000) } });
      const racing = (await buy(1)).order,
        rc = await Commission.findOne({ order: racing.id }).lean();
      await affiliate.decide(req, String(rc._id), { decision: "approve", reason: "race test" });
      const race = await Promise.allSettled([
        affiliate.transfer(ref, String(rc._id)),
        commerce.refund(req, racing.id, { reason: "race refund" })
      ]);
      assert.equal(race[1].status, "fulfilled");
      assert.equal((await Commission.findById(rc._id)).status, "canceled");
      assert.equal((await services.wallet.get(referrer._id)).balance, 0);
      assert.equal((await Account.findOne({ user: referrer._id })).debt, 15);
      await require("../../models/CommerceProduct").create(
        Array.from({ length: 20 }, (_, i) => ({ sku: "paging_" + i, name: "Paging", kind: "digital", price: 1 }))
      );
      const page1 = await affiliate.adminPolicies(),
        page2 = await affiliate.adminPolicies({ before: page1.nextProducts });
      assert.equal(page1.products.length, 20);
      assert.equal(page2.products.length, 1);
      assert.equal(new Set([...page1.products, ...page2.products].map(p => String(p._id))).size, 21);
      const migration = require("../../migrations/20261012_002_affiliate_access");
      assert.equal(migration.compatibility, "backward-compatible");
      await migration.up({ db: mongoose.connection.db });
      await migration.up({ db: mongoose.connection.db });
      assert.ok(
        require("../../services/migrationCompatibility").evaluate(
          [],
          [{ migrationId: migration.id, status: "applied", checksum: "a".repeat(64) }]
        ).reason
      );
    } finally {
      Audit.create = original;
      await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
