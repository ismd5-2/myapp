/** Real Mongo pricing, creator attribution and durable, recipient-scoped notifications. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const User = require("../../models/User");
const Notification = require("../../models/Notification");
const auth = require("../../services/auth");
const native = require("../../services/addons/native");
const manager = require("../../services/addons/manager");
const notification = require("../../services/notification");
const rateLimit = require("../../middleware/rateLimit");

module.exports = async ({ api, authorized, guest, actor, moderator, regular, events, pushes }) => {
  const privateUrl = "/api/addons/food-order",
    publicUrl = "/share/food-order";
  const second = await User.create({
    name: "Dish Poster",
    email: "dish-poster@example.invalid",
    passwordHash: "unused-test-hash",
    role: "admin"
  });
  const session = await auth.createSession(second, { get: () => "", ip: "127.0.0.1" });
  const secondHeaders = { authorization: "Bearer " + session.token, "content-type": "application/json" };
  const originalCreate = notification.create;
  const waitFor = async predicate => {
    const deadline = Date.now() + 5000;
    while (!(await predicate())) {
      if (Date.now() >= deadline) assert.fail("Notification worker did not finish within 5 seconds");
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };

  try {
    const context = (await api(privateUrl + "/context")).data;
    assert.ok(context.recipients.some(user => user.id === String(moderator._id)));
    assert.ok(!context.recipients.some(user => user.id === String(regular._id)));
    assert.deepEqual((await api(privateUrl + "/context", guest)).status, 401);
    let menu = (await api(privateUrl + "/menu")).data;
    menu.restaurant.acceptOrders = true;
    const rice = menu.products.find(p => p.id === "rice");
    rice.notifyUserId = String(moderator._id);
    rice.groups.push({
      id: "abalone",
      name: "Topping bào ngư",
      quantityEnabled: true,
      min: 0,
      max: 5,
      options: [{ id: "abalone", name: "Bào ngư", price: 30000, maxQuantity: 4 }]
    });
    // Group capacity must cover its maximum.
    rice.groups.at(-1).options.push({ id: "mushroom", name: "Nấm", price: 10000, maxQuantity: 2 });
    const fresh = {
      ...structuredClone(rice),
      id: "poster-dish",
      name: "Món mới",
      groups: [],
      postedBy: String(regular._id)
    };
    delete fresh.notifyUserId;
    menu.products.push(fresh);
    let saved = await api(privateUrl + "/menu", authorized, "PUT", menu);
    assert.equal(saved.status, 200);
    menu = saved.data;
    assert.equal(
      menu.products.find(p => p.id === fresh.id).postedBy,
      String(actor),
      "creator comes from the authenticated actor, ignoring client forgery"
    );
    assert.equal(menu.products.find(p => p.id === fresh.id).notifyUserId, String(actor));
    const another = { ...structuredClone(fresh), id: "second-poster", name: "Món người đăng khác" };
    menu.products.push(another);
    menu.products.find(p => p.id === fresh.id).postedBy = String(second._id);
    saved = await api(privateUrl + "/menu", secondHeaders, "PUT", menu);
    assert.equal(saved.status, 200);
    menu = saved.data;
    assert.equal(
      menu.products.find(p => p.id === fresh.id).postedBy,
      String(actor),
      "editing retains the original creator"
    );
    assert.equal(menu.products.find(p => p.id === another.id).notifyUserId, String(second._id));
    const invalidOwner = structuredClone(menu);
    invalidOwner.products[0].notifyUserId = String(regular._id);
    assert.equal((await api(privateUrl + "/menu", authorized, "PUT", invalidOwner)).status, 400);
    for (const product of (await api(publicUrl + "/menu", guest)).data.products) {
      assert.equal(product.postedBy, undefined);
      assert.equal(product.notifyUserId, undefined);
    }
    const payload = {
      menuRevision: menu.revision,
      token: crypto.randomBytes(32).toString("hex"),
      customer: { name: "Topping guest", mode: "dine_in", table: "12" },
      items: [
        {
          productId: "rice",
          quantity: 2,
          selections: [
            { groupId: "size", optionId: "large" },
            { groupId: "abalone", optionId: "abalone", quantity: 3 }
          ],
          note: "",
          notifyUserId: String(regular._id)
        },
        { productId: "rice", quantity: 1, selections: [{ groupId: "size", optionId: "regular" }], note: "" },
        { productId: another.id, quantity: 1, selections: [], note: "" }
      ],
      total: 1
    };
    const post = value => {
      rateLimit.reset();
      return api(publicUrl + "/orders", guest, "POST", value);
    };
    events.length = 0;
    pushes.length = 0;
    const [first, retry] = await Promise.all([post(payload), post(payload)]);
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(first.data.id, retry.data.id);
    const order = first.data;
    assert.equal(order.items[0].unitPrice, 170000, "base 65,000 + size 15,000 + 3 abalone at 30,000");
    assert.equal(order.items[0].total, 340000, "2 portions include 6 abalone");
    assert.equal(order.items[0].selections.find(s => s.optionId === "abalone").quantity, 3);
    assert.equal(order.items[0].notifyUserId, undefined);
    assert.equal(order.notices, undefined);
    await waitFor(
      async () =>
        (await Notification.countDocuments({ "data.orderId": order.id })) === 2 &&
        events.length === 2 &&
        pushes.length === 2
    );
    const notices = await Notification.find({ "data.orderId": order.id }).lean();
    assert.equal(notices.length, 2, "two posters, despite two lines owned by the same poster");
    assert.deepEqual(new Set(notices.map(n => String(n.user))), new Set([String(moderator._id), String(second._id)]));
    const moderatorNotice = notices.find(n => String(n.user) === String(moderator._id));
    assert.match(moderatorNotice.message, /Bào ngư ×3\/phần/);
    assert.doesNotMatch(moderatorNotice.message, /Món người đăng khác/);
    assert.equal(events.length, 2);
    assert.equal(pushes.length, 2);
    assert.deepEqual(
      new Set(events.map(event => event.channel)),
      new Set(["private-user-" + moderator._id, "private-user-" + second._id])
    );
    assert.equal((await post(payload)).data.id, order.id);
    assert.equal(await Notification.countDocuments({ "data.orderId": order.id }), 2);
    assert.equal(events.length, 2);
    assert.equal(pushes.length, 2);
    const explicitOne = structuredClone(payload);
    explicitOne.items[0].selections[0].quantity = 1;
    assert.equal(
      (await post(explicitOne)).data.id,
      order.id,
      "explicit one and v1.0 missing quantity share the same hash"
    );
    const changed = structuredClone(payload);
    changed.items[0].selections[1].quantity = 2;
    assert.equal((await post(changed)).status, 409);
    for (const quantity of [0, -1, 1.5, 31, "3", null]) {
      const bad = structuredClone(payload);
      bad.token = crypto.randomBytes(32).toString("hex");
      bad.items[0].selections[1].quantity = quantity;
      assert.equal((await post(bad)).status, 400, "invalid topping quantity: " + quantity);
    }
    for (const selections of [
      [{ groupId: "size", optionId: "large", quantity: 2 }],
      [
        { groupId: "size", optionId: "large" },
        { groupId: "abalone", optionId: "abalone", quantity: 5 }
      ],
      [
        { groupId: "size", optionId: "large" },
        { groupId: "abalone", optionId: "abalone", quantity: 4 },
        { groupId: "abalone", optionId: "mushroom", quantity: 2 }
      ],
      [
        { groupId: "size", optionId: "large" },
        { groupId: "abalone", optionId: "abalone", quantity: 1 },
        { groupId: "abalone", optionId: "abalone", quantity: 2 }
      ]
    ]) {
      const bad = structuredClone(payload);
      bad.token = crypto.randomBytes(32).toString("hex");
      bad.items[0].selections = selections;
      assert.equal((await post(bad)).status, 400, "reject single-choice quantity, option/group limits and duplicates");
    }
    // Persist an order even while the notification backend fails; disabling leaves it pending.
    notification.create = async options => {
      if (options.type === "food-order") throw new Error("simulated inbox failure");
      return originalCreate(options);
    };
    const delayedPayload = { ...payload, token: crypto.randomBytes(32).toString("hex") };
    const delayed = await post(delayedPayload);
    assert.equal(delayed.status, 200);
    assert.equal(await Notification.countDocuments({ "data.orderId": delayed.data.id }), 0);
    await manager.enabled("food-order", false);
    notification.create = originalCreate;
    assert.equal(
      await Notification.countDocuments({ "data.orderId": delayed.data.id }),
      0,
      "disabled addon does not deliver pending jobs"
    );
    await manager.enabled("food-order", true);
    await waitFor(async () => (await Notification.countDocuments({ "data.orderId": delayed.data.id })) === 2);
    assert.equal(
      await Notification.countDocuments({ "data.orderId": delayed.data.id }),
      2,
      "enabling retries durable pending notices"
    );
    // A crash after creating notifications but before acknowledging the outbox must not duplicate.
    await mongoose
      .model("food-order:Order")
      .updateOne(
        { _id: order.id },
        { $set: { notices: notices.map(n => ({ userId: String(n.user), state: "pending" })) } }
      );
    await waitFor(async () =>
      (await mongoose.model("food-order:Order").findById(delayed.data.id).lean()).notices.every(n => n.state === "sent")
    );
    const beforeEvents = events.length,
      beforePushes = pushes.length;
    await native.stop();
    await native.init();
    await waitFor(async () =>
      (await mongoose.model("food-order:Order").findById(order.id).lean()).notices.every(n => n.state === "sent")
    );
    assert.equal(await Notification.countDocuments({ "data.orderId": order.id }), 2);
    assert.equal(events.length, beforeEvents);
    assert.equal(pushes.length, beforePushes);
    assert.ok(
      (await mongoose.model("food-order:Order").findById(order.id).lean()).notices.every(n => n.state === "sent")
    );
    await User.updateOne({ _id: moderator._id }, { $set: { active: false } });
    const inactive = await post({ ...payload, token: crypto.randomBytes(32).toString("hex") });
    assert.equal(inactive.status, 200);
    await waitFor(async () =>
      (await mongoose.model("food-order:Order").findById(inactive.data.id).lean()).notices.every(
        n => n.state !== "pending"
      )
    );
    assert.equal(await Notification.countDocuments({ "data.orderId": inactive.data.id }), 1);
    assert.equal(await Notification.countDocuments({ "data.orderId": inactive.data.id, user: moderator._id }), 0);
    await User.updateOne({ _id: moderator._id }, { $set: { active: true } });
    // Actual v1.0 order hashes and snapshots remain readable/retryable without old notifications.
    const legacyToken = crypto.randomBytes(32).toString("hex"),
      legacyId = crypto.randomUUID();
    const canonical = {
      menuRevision: menu.revision,
      customer: { name: "Old guest", phone: "", mode: "dine_in", table: "12", address: "", note: "" },
      items: [{ productId: "rice", quantity: 1, selections: [{ groupId: "size", optionId: "large" }], note: "" }]
    };
    const oldItem = {
      ...order.items[0],
      quantity: 1,
      selections: [{ groupId: "size", group: "Phần ăn", optionId: "large", name: "Lớn", price: 15000 }],
      unitPrice: 80000,
      total: 80000
    };
    await mongoose.model("food-order:Order").create({
      _id: legacyId,
      code: "QD-LEGACY",
      keyHash: crypto.createHash("sha256").update(legacyToken).digest("hex"),
      requestHash: crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex"),
      customer: canonical.customer,
      items: [oldItem],
      subtotal: 80000,
      deliveryFee: 0,
      total: 80000
    });
    const legacyRetry = await post({ ...canonical, token: legacyToken });
    assert.equal(legacyRetry.status, 200);
    assert.equal(legacyRetry.data.id, legacyId);
    assert.equal(legacyRetry.data.total, 80000);
    await native.stop();
    await native.init();
    assert.equal(await Notification.countDocuments({ "data.orderId": legacyId }), 0);
    // Existing v1.0 menus obtain a private, editable recipient without changing public menu/price.
    const rawMenu = await mongoose.model("food-order:Menu").findById("main").lean();
    rawMenu.products = rawMenu.products.map(({ postedBy, notifyUserId, ...p }) => p);
    await mongoose.model("food-order:Menu").updateOne({ _id: "main" }, { $set: { products: rawMenu.products } });
    assert.equal((await api(privateUrl + "/menu")).data.products[0].notifyUserId, String(actor));
    // Notification dedupe also protects simultaneous app instances, preserving read state and dates.
    const key = "concurrent-food-test-" + crypto.randomUUID();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        originalCreate({ userId: second._id, dedupeKey: key, title: "Concurrent", message: "Test" })
      )
    );
    assert.equal(new Set(results.map(n => String(n.id))).size, 1);
    assert.equal(await Notification.countDocuments({ user: second._id, dedupeKey: key }), 1);
    const original = await Notification.findOneAndUpdate(
      { dedupeKey: key },
      { $set: { readAt: new Date() } },
      { new: true }
    ).lean();
    const again = await originalCreate({ userId: second._id, dedupeKey: key });
    assert.equal(again.read, true);
    assert.equal(again.createdAt.getTime(), original.createdAt.getTime());
  } finally {
    notification.create = originalCreate;
    await User.updateOne({ _id: moderator._id }, { $set: { active: true } });
    await Notification.deleteMany({ $or: [{ type: "food-order" }, { user: second._id }] });
    await User.deleteOne({ _id: second._id });
    rateLimit.reset();
  }
};
