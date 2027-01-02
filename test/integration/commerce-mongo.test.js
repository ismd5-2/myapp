const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Product = require("../../models/CommerceProduct"),
  Cart = require("../../models/CommerceCart"),
  Order = require("../../models/CommerceOrder"),
  Entitlement = require("../../models/CommerceEntitlement"),
  Addon = require("../../models/Addon"),
  UserAddon = require("../../models/UserAddon"),
  Transaction = require("../../models/WalletTransaction"),
  Audit = require("../../models/AuditLog");
const services = require("../../services"),
  commerce = require("../../services/commerce"),
  access = require("../../services/commerceAccess"),
  { httpClient } = require("../helpers/core-client");
const uri = process.env.WALLET_MONGO_URI || "";
test(
  "commerce atomic purchase/refund, quote fences, source replay, delivery privacy, fulfillment rollback and paid addon gates",
  {
    timeout: 120000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) && "requires disposable replica"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_commerce" });
    assert.ok((await mongoose.connection.db.admin().command({ hello: 1 })).setName);
    await mongoose.connection.dropDatabase();
    const migration = require("../../migrations/20261012_001_commerce_access");
    await migration.up({ db: mongoose.connection.db });
    await migration.up({ db: mongoose.connection.db });
    const compatibility = require("../../services/migrationCompatibility");
    assert.ok(
      compatibility.evaluate([], [{ migrationId: migration.id, status: "applied", checksum: "a".repeat(64) }]).reason
    );

    const server = createApp().listen(0, "127.0.0.1");
    let original = Entitlement.create,
      originalAudit = Audit.create;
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
          username: "commerce_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name.startsWith("admin") ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["commerce.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const clients = [];
      for (const u of users) {
        const s = await services.auth.createSession(u, { get: () => "Commerce test", ip: "127.0.0.1" });
        clients.push(await httpClient("http://127.0.0.1:" + server.address().port, s.token));
      }
      const [admin, admin2, reader, owner, other] = clients,
        req = { user: users[0], lang: "vi" },
        buyer = { user: users[3], lang: "vi" };
      const create = x =>
        commerce.saveProduct(req, null, {
          sku: "item_" + crypto.randomBytes(5).toString("hex"),
          name: "Product",
          description: "Public",
          kind: "digital",
          price: 100,
          active: true,
          delivery: "<img onerror=attack()> PRIVATE",
          addon: "",
          days: 0,
          requirePurchase: false,
          ...x
        });
      assert.notEqual(
        (await commerce.getCart({ user: users[3] })).quoteHash,
        (await commerce.getCart({ user: users[4] })).quoteHash
      );
      const p = await create();
      assert.equal((await owner.request("/api/admin/commerce/products")).status, 403);
      assert.equal((await reader.request("/api/admin/commerce/products", "POST", {})).status, 403);
      assert.equal((await reader.request("/api/admin/commerce/products")).status, 200);
      const catalog = (await owner.request("/api/shop/products")).payload.data;
      assert.equal(catalog[0].delivery, undefined);
      const publicProduct = await owner.request("/api/shop/products/" + p.id);
      assert.equal(publicProduct.status, 200);
      assert.equal(publicProduct.payload.data.delivery, undefined);
      assert.equal((await owner.request("/api/shop/products?q=PRIVATE")).payload.data.items.length, 0);
      assert.equal((await owner.request("/api/shop/products?q=.*")).payload.data.items.length, 0);
      const api = "/api/admin/commerce";
      const png = require("node:fs").readFileSync("public/media/illustrations/lake.png");
      const imageUpload = "data:image/png;base64," + png.toString("base64");
      const category = (
        await admin.request(api + "/categories", "POST", {
          name: "Design",
          slug: "design",
          description: ""
        })
      ).payload.data;
      const productData = { ...p, sku: "SKU-01", category: category.id, imageUpload };
      const created = await admin.request(api + "/products", "POST", productData);
      assert.equal(created.status, 200);
      const sample = created.payload.data;
      assert.equal(sample.sku, "sku-01");
      assert.equal(sample.category, category.id);
      assert.equal(sample.image, undefined);
      assert.equal((await owner.request(sample.imageUrl)).status, 403);
      assert.equal((await admin.request(sample.imageUrl)).status, 200);
      const shopUrl = "/api/shop/products/" + sample.id;
      const published = (await owner.request(shopUrl)).payload.data;
      assert.equal(published.delivery, undefined);
      assert.equal((await owner.request(published.imageUrl)).status, 200);
      const image = await commerce.productImage(buyer, sample.id);
      assert.equal(image.toString("ascii", 8, 12), "WEBP");
      const duplicate = await admin.request(api + "/products", "POST", { ...productData, imageUpload: null });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.payload.messageKey, "shop.duplicate_sku");
      await assert.rejects(() => create({ imageUpload: "data:image/png;base64,YmFk" }), { statusCode: 400 });
      await assert.rejects(() => create({ imageUpload: "data:image/svg+xml;base64,YmFk" }), { statusCode: 400 });
      const edited = await commerce.saveProduct(req, sample.id, { ...sample, price: 125 });
      assert.deepEqual(await commerce.productImage(buyer, sample.id), image);
      const productUrl = api + "/products/" + sample.id;
      const deletion = { unpublish: true, revision: edited.revision };
      assert.equal((await reader.request(productUrl, "DELETE", deletion)).status, 403);
      assert.equal((await admin.request(productUrl, "DELETE", { ...deletion, revision: sample.revision })).status, 409);
      assert.equal((await owner.request(shopUrl)).status, 200);
      assert.equal((await admin.request(productUrl, "DELETE", deletion)).status, 200);
      assert.equal((await owner.request(shopUrl)).status, 404);
      assert.equal((await owner.request(published.imageUrl)).status, 404);
      assert.equal((await admin.request(sample.imageUrl)).status, 404);
      const draft = await create({ active: false, imageUpload });
      await assert.rejects(() => commerce.productImage(buyer, draft.id), { statusCode: 404 });
      const reset = await commerce.saveProduct(req, draft.id, { ...draft, imageUpload: null });
      assert.equal(reset.imageUrl, null);
      await assert.rejects(() => commerce.productImage(req, draft.id, true), { statusCode: 404 });
      await Addon.create({
        _id: "restricted-shop",
        manifest: { id: "restricted-shop", name: "Restricted", version: "1.0.0", access: "admin" },
        digest: "b".repeat(64),
        enabled: true
      });
      const restricted = await create({ name: "Restricted", kind: "addon", addon: "restricted-shop", imageUpload });
      assert.equal((await owner.request("/api/shop/products?q=Restricted&kind=addon")).payload.data.items.length, 0);
      assert.equal((await owner.request("/api/shop/products/" + restricted.id)).status, 404);
      assert.equal((await owner.request("/api/shop/products/" + restricted.id + "/image")).status, 404);
      assert.equal((await admin.request("/api/shop/products/" + restricted.id)).status, 200);
      await assert.rejects(
        () => commerce.setCart(buyer, { revision: 0, items: [{ productId: restricted.id, quantity: 1 }] }),
        { statusCode: 409 }
      );
      const upper = p.id.toUpperCase();
      assert.throws(
        () => commerce.cartInput({ revision: 0, items: [p.id, upper].map(productId => ({ productId, quantity: 1 })) }),
        { statusCode: 400 }
      );
      await commerce.setCart(buyer, { revision: 0, items: [{ productId: upper, quantity: 2 }] });
      let q = await commerce.getCart(buyer),
        input = { revision: q.revision, quoteHash: q.quoteHash, idempotencyKey: crypto.randomUUID(), total: 1 };
      assert.equal((await owner.request("/api/shop/checkout", "POST", input)).status, 409);
      assert.equal(await Order.countDocuments(), 0);
      await services.wallet.adjust(req, String(users[3]._id), {
        type: "credit",
        amount: 10000,
        reason: "test funding",
        idempotencyKey: crypto.randomUUID()
      });
      const purchases = await Promise.all(Array.from({ length: 6 }, () => commerce.checkout(buyer, input)));
      assert.ok(purchases.every(x => x.order.id === purchases[0].order.id));
      const first = purchases[0].order;
      assert.equal(first.total, 200);
      assert.equal(first.items[0].delivery, p.delivery);
      assert.equal(await Transaction.countDocuments({ source: "order_payment" }), 1);
      assert.equal((await services.wallet.get(users[3]._id)).balance, 9800);
      assert.equal((await commerce.getCart(buyer)).items.length, 0);
      assert.equal((await other.request("/api/shop/orders?userId=" + users[3]._id)).payload.data.items.length, 0);
      assert.equal((await other.request("/api/shop/orders/" + first.id)).status, 404);
      assert.equal((await owner.request("/api/shop/orders/" + first.id)).payload.data.items[0].delivery, p.delivery);
      assert.equal((await commerce.checkout(buyer, input)).replayed, true);
      await assert.rejects(() => commerce.checkout(buyer, { ...input, quoteHash: "b".repeat(64) }), {
        statusCode: 409
      });
      // Store order snapshots; changed product names/prices do not rewrite a receipt.
      await commerce.saveProduct(req, p.id, { ...p, name: "Changed", price: 110 });
      assert.equal((await commerce.orders(buyer)).items[0].items[0].name, "Product");
      q = await commerce.getCart(buyer);
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: p.id, quantity: 1 }] });
      q = await commerce.getCart(buyer);
      const stale = { revision: q.revision, quoteHash: q.quoteHash, idempotencyKey: crypto.randomUUID() };
      const current = (await commerce.catalog(req, true)).find(x => x.id === p.id);
      await commerce.saveProduct(req, p.id, { ...current, price: 120 });
      await assert.rejects(() => commerce.checkout(buyer, stale), { statusCode: 409 });
      // Fulfillment failure occurs after debit inside the transaction and must undo all writes.
      q = await commerce.getCart(buyer);
      const retry = { revision: q.revision, quoteHash: q.quoteHash, idempotencyKey: crypto.randomUUID() };
      original = Entitlement.create;
      Entitlement.create = async () => {
        throw new Error("Injected fulfillment failure");
      };
      await assert.rejects(() => commerce.checkout(buyer, retry), /Injected fulfillment/);
      assert.equal((await services.wallet.get(users[3]._id)).balance, 9800);
      assert.equal(await Order.countDocuments(), 1);
      assert.equal((await commerce.getCart(buyer)).items.length, 1);
      Entitlement.create = original;
      const second = await commerce.checkout(buyer, retry);
      assert.equal(second.order.total, 120);
      assert.deepEqual(
        (await commerce.orders(req, { order: second.order.id, cursor: second.order.id }, true)).items,
        []
      );
      assert.equal(
        (await commerce.orders(req, { order: first.id, cursor: second.order.id }, true)).items[0].id,
        first.id
      );
      // Duplicate refund across different admins credits exactly once and revokes delivered content.
      const refunds = await Promise.all([
        commerce.refund(req, first.id, { reason: "Refund" }),
        commerce.refund({ user: users[1] }, first.id, { reason: "Refund" })
      ]);
      assert.ok(refunds.every(x => x.order.status === "refunded"));
      assert.equal(await Transaction.countDocuments({ source: "order_refund", sourceId: first.id }), 1);
      assert.equal((await commerce.orders(buyer)).items.find(x => x.id === first.id).items[0].delivery, "");
      assert.equal((await owner.request("/api/shop/orders/" + first.id)).payload.data.items[0].delivery, "");
      assert.equal(await Entitlement.countDocuments({ order: first.id, status: "active" }), 0);
      assert.equal((await services.wallet.get(users[3]._id)).balance, 9880);
      const finance = require("../../services/backupFinance");
      await finance.verify(mongoose.connection.db);
      await Entitlement.updateOne({ order: first.id }, { $set: { status: "active" } });
      await assert.rejects(finance.verify(mongoose.connection.db), /backup_finance_mismatch/);
      await Entitlement.updateOne({ order: first.id }, { $set: { status: "revoked" } });
      // Refund audit failure after balance/grant updates rolls everything back.
      Audit.create = async (docs, opts) => {
        if (docs[0].action === "shop.refund") throw new Error("Injected refund audit");
        return originalAudit.call(Audit, docs, opts);
      };
      await assert.rejects(
        () => commerce.refund(req, second.order.id, { reason: "Rollback" }),
        /Injected refund audit/
      );
      assert.equal((await Order.findById(second.order.id)).status, "fulfilled");
      assert.equal((await services.wallet.get(users[3]._id)).balance, 9880);
      Audit.create = originalAudit;
      await Addon.create({
        _id: "paid-test",
        manifest: { id: "paid-test", name: "Paid", version: "1.0.0", access: "user" },
        digest: "a".repeat(64),
        enabled: true
      });
      const addonProduct = await create({ kind: "addon", addon: "paid-test", requirePurchase: true, delivery: "" });
      assert.equal(await access.allowed("paid-test", users[3]), false);
      assert.equal((await owner.request("/api/addons/paid-test/run", "POST", {})).status, 403);
      assert.equal((await owner.request("/api/addons/paid-test/ui.js")).status, 403);
      assert.equal((await owner.request("/addons/paid-test")).status, 403);
      await assert.rejects(
        async () =>
          require("../../services/addons/native").external(
            await Addon.findById("paid-test").lean(),
            { user: users[3] },
            null,
            () => {}
          ),
        { statusCode: 403 }
      );

      assert.equal((await owner.request("/api/addons/paid-test/enabled", "POST", { enabled: true })).status, 403);
      q = await commerce.getCart(buyer);
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: addonProduct.id, quantity: 1 }] });
      q = await commerce.getCart(buyer);
      const acquired = await commerce.checkout(buyer, {
        revision: q.revision,
        quoteHash: q.quoteHash,
        idempotencyKey: crypto.randomUUID()
      });
      assert.equal(await access.allowed("paid-test", users[3]), true);
      assert.equal((await UserAddon.findOne({ user: users[3]._id, addon: "paid-test" })).enabled, true);
      assert.equal((await owner.request("/api/addons/paid-test/enabled", "POST", { enabled: true })).status, 200);
      await commerce.refund(req, acquired.order.id, { reason: "Revoke" });
      assert.equal(await access.allowed("paid-test", users[3]), false);
      assert.equal((await UserAddon.findOne({ user: users[3]._id, addon: "paid-test" })).enabled, false);
      assert.equal((await owner.request("/api/addons/paid-test/enabled", "POST", { enabled: true })).status, 403);
      const plan = await create({ kind: "service", days: 30, delivery: "Service plan enabled" });
      q = await commerce.getCart(buyer);
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: plan.id, quantity: 1 }] });
      q = await commerce.getCart(buyer);
      await commerce.checkout(buyer, {
        revision: q.revision,
        quoteHash: q.quoteHash,
        idempotencyKey: crypto.randomUUID()
      });
      const ent = await Entitlement.findOne({ user: users[3]._id, product: plan.id });
      assert.ok(ent.expiresAt > Date.now());
      q = await commerce.getCart(buyer);
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: plan.id, quantity: 1 }] });
      q = await commerce.getCart(buyer);
      await assert.rejects(
        () =>
          commerce.checkout(buyer, {
            revision: q.revision,
            quoteHash: q.quoteHash,
            idempotencyKey: crypto.randomUUID()
          }),
        { statusCode: 409 }
      );
      await Entitlement.updateOne({ _id: ent._id }, { $set: { expiresAt: new Date(0) } });
      assert.equal(
        (await commerce.entitlements(buyer)).some(e => e.sku === plan.sku),
        false
      );
      assert.equal(
        (await reader.request("/api/admin/commerce/orders/" + first.id + "/refund", "POST", { reason: "Denied" }))
          .status,
        403
      );
      // Distinct keys on the same cart across devices still debit only once.
      const raceProduct = await create();
      q = await commerce.getCart(buyer);
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: raceProduct.id, quantity: 1 }] });
      q = await commerce.getCart(buyer);
      const oldBalance = (await services.wallet.get(users[3]._id)).balance;
      const outcomes = await Promise.allSettled([
        commerce.checkout(buyer, { revision: q.revision, quoteHash: q.quoteHash, idempotencyKey: crypto.randomUUID() }),
        commerce.checkout(buyer, { revision: q.revision, quoteHash: q.quoteHash, idempotencyKey: crypto.randomUUID() })
      ]);
      assert.equal(outcomes.filter(x => x.status === "fulfilled").length, 1);
      assert.equal((await services.wallet.get(users[3]._id)).balance, oldBalance - 100);
      // Reject oversized totals before persisting a cart; price increases leave carts editable.
      const expensive = await create({ price: 1000000000000 });
      q = await commerce.getCart(buyer);
      await assert.rejects(
        () => commerce.setCart(buyer, { revision: q.revision, items: [{ productId: expensive.id, quantity: 2 }] }),
        { statusCode: 400 }
      );
      assert.equal((await commerce.getCart(buyer)).revision, q.revision);
      const editable = await create({ price: 100 });
      await commerce.setCart(buyer, { revision: q.revision, items: [{ productId: editable.id, quantity: 2 }] });
      await commerce.saveProduct(req, editable.id, { ...editable, price: 1000000000000 });
      q = await commerce.getCart(buyer);
      assert.equal(q.available, false);
      assert.equal(q.limitsExceeded, true);
      assert.equal(q.items.length, 1);
      await commerce.setCart(buyer, { revision: q.revision, items: [] });
      assert.equal((await commerce.getCart(buyer)).items.length, 0);
      const Sessions = require("../../models/AuthSession");
      await Sessions.updateMany({ user: users[3]._id }, { $set: { reauthenticatedAt: new Date(0) } });
      assert.equal((await owner.request("/api/shop/checkout", "POST", input)).status, 403);
    } finally {
      Entitlement.create = original;
      Audit.create = originalAudit;
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
