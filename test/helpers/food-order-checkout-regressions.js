/** Real guest rules, coupon billing/snapshots, public table QR and lifecycle checks. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const rateLimit = require("../../middleware/rateLimit");
const manager = require("../../services/addons/manager");
module.exports = async ({ api, authorized, guest, base, moderator, regular }) => {
  const staff = "/api/addons/food-order",
    pub = "/share/food-order";
  let menu = (await api(staff + "/menu")).data;
  menu.restaurant.acceptOrders = true;
  menu.restaurant.minimumOrder = 0;
  menu.restaurant.deliveryFee = 15000;
  const rice = menu.products.find(p => p.id === "rice");
  rice.price = 100000;
  menu.coupons = [
    { code: "TEN", type: "percent", value: 10, minimum: 100000, enabled: true },
    { code: "FIXED", type: "fixed", value: 10000, minimum: 100000, enabled: true },
    { code: "FREE", type: "fixed", value: 1000000, minimum: 0, enabled: true },
    { code: "OFF", type: "percent", value: 20, minimum: 0, enabled: false }
  ];
  menu = (await api(staff + "/menu", authorized, "PUT", menu)).data;
  assert.equal(
    (await api(pub + "/menu", guest)).data.coupons,
    undefined,
    "public menu does not publish coupon inventory"
  );
  for (const headers of [moderator.headers, regular.headers, guest])
    assert.notEqual((await api(staff + "/menu", headers, "PUT", menu)).status, 200);
  const oldEditor = structuredClone(menu);
  delete oldEditor.coupons;
  menu = (await api(staff + "/menu", authorized, "PUT", oldEditor)).data;
  assert.equal(menu.coupons.length, 4, "older menu editors preserve configured coupons");
  for (const coupon of [
    { ...menu.coupons[0], value: 101 },
    { ...menu.coupons[0], value: 0 },
    { ...menu.coupons[0], value: 1.5 },
    { ...menu.coupons[0], minimum: -1 },
    { ...menu.coupons[0], enabled: "true" },
    { ...menu.coupons[0], code: "<bad>" },
    { ...menu.coupons[0], type: "other" }
  ])
    assert.equal((await api(staff + "/menu", authorized, "PUT", { ...menu, coupons: [coupon] })).status, 400);
  assert.equal(
    (
      await api(staff + "/menu", authorized, "PUT", {
        ...menu,
        coupons: [menu.coupons[0], { ...menu.coupons[0], code: "ten" }]
      })
    ).status,
    400
  );
  const Order = mongoose.model("food-order:Order"),
    Menu = mongoose.model("food-order:Menu");
  const token = () => crypto.randomBytes(32).toString("hex");
  const payload = customer => ({
    menuRevision: menu.revision,
    token: token(),
    customer,
    items: [{ productId: "rice", quantity: 1, selections: [{ groupId: "size", optionId: "regular" }] }]
  });
  const post = value => {
    rateLimit.reset();
    return api(pub + "/orders", guest, "POST", value);
  };
  const take = payload({ mode: "takeaway" });
  assert.equal((await post(take)).status, 200, "takeaway needs no customer fields");
  const dine = await post(payload({ mode: "dine_in", table: "B1" }));
  assert.equal(dine.status, 200, "table order needs neither name nor phone");
  assert.equal(dine.data.customer.name, "");
  assert.equal(dine.data.customer.phone, "");
  assert.equal((await post(payload({ mode: "dine_in", phone: "0941281618" }))).status, 200);
  for (const customer of [
    { mode: "dine_in" },
    { mode: "dine_in", table: "  " },
    { mode: "delivery", address: "Test address" },
    { mode: "delivery", phone: "0941281618" },
    { mode: "delivery" },
    { mode: "dine_in", phone: "------" }
  ])
    assert.equal((await post(payload(customer))).status, 400);
  assert.equal(
    (await post(payload({ mode: "delivery", phone: "0941281618", address: "Test address" }))).status,
    200,
    "delivery name is optional"
  );
  const discounted = {
    ...payload({ mode: "takeaway" }),
    couponCode: " ten ",
    total: 1,
    discount: 999999,
    coupon: { value: 100 }
  };
  const simultaneous = await Promise.all([post(discounted), post(discounted)]);
  simultaneous.forEach(result => assert.equal(result.status, 200));
  const order = simultaneous[0].data;
  assert.equal(simultaneous[1].data.id, order.id);
  assert.equal(await Order.countDocuments({ _id: order.id }), 1);
  assert.equal(order.subtotal, 100000);
  assert.equal(order.grossTotal, 100000);
  assert.equal(order.discount, 10000);
  assert.equal(order.total, 90000);
  assert.equal(order.coupon.code, "TEN");
  assert.equal(
    (await post({ ...discounted, couponCode: "FIXED" })).status,
    409,
    "same key cannot switch discount codes"
  );
  const fixed = await post({ ...payload({ mode: "takeaway" }), couponCode: "FIXED" });
  assert.equal(fixed.data.total, 90000);
  const delivery = await post({
    ...payload({ mode: "delivery", phone: "0941281618", address: "Test address" }),
    couponCode: "TEN"
  });
  assert.equal(delivery.data.grossTotal, 115000);
  assert.equal(delivery.data.discount, 11500);
  assert.equal(delivery.data.total, 103500, "percent is calculated on full bill including delivery");
  assert.equal(
    (await post({ ...payload({ mode: "takeaway" }), couponCode: "FREE" })).data.total,
    0,
    "fixed discount capped at gross total"
  );
  for (const couponCode of ["OFF", "UNKNOWN", "<bad>", ["TEN"]])
    assert.equal((await post({ ...payload({ mode: "takeaway" }), couponCode })).status, 400);
  const before = await Order.countDocuments();
  const quote = await api(pub + "/quote", guest, "POST", {
    mode: "delivery",
    menuRevision: menu.revision,
    items: take.items,
    couponCode: "TEN",
    total: 1
  });
  assert.equal(quote.status, 200);
  assert.equal(quote.data.total, 103500);
  assert.equal(quote.data.items, undefined);
  assert.equal(await Order.countDocuments(), before, "preview neither places an order nor sends notifications");
  assert.equal(
    (
      await fetch(base + pub + "/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "takeaway" })
      })
    ).status,
    403
  );
  menu.products.find(p => p.id === "rice").price = 99999;
  menu = (await api(staff + "/menu", authorized, "PUT", menu)).data;
  assert.equal(
    (await post({ ...payload({ mode: "takeaway" }), couponCode: "TEN" })).status,
    400,
    "minimum threshold is enforced before discount"
  );
  menu.products.find(p => p.id === "rice").price = 100005;
  menu = (await api(staff + "/menu", authorized, "PUT", menu)).data;
  const rounding = await post({ ...payload({ mode: "takeaway" }), couponCode: "TEN" });
  assert.equal(rounding.data.discount, 10001, "round percentage to the nearest dong");
  assert.equal(rounding.data.total, 90004);
  const hugeQuantity = Math.floor((Number.MAX_SAFE_INTEGER - 100005) / 30000);
  const huge = await api(pub + "/quote", guest, "POST", {
    mode: "takeaway",
    menuRevision: menu.revision,
    couponCode: "TEN",
    items: [
      {
        productId: "rice",
        quantity: 1,
        selections: [
          { groupId: "size", optionId: "regular" },
          { groupId: "abalone", optionId: "abalone", quantity: hugeQuantity }
        ]
      }
    ]
  });
  assert.equal(huge.status, 200);
  assert.equal(
    huge.data.discount,
    Number((BigInt(huge.data.grossTotal) * 10n + 50n) / 100n),
    "percent calculation stays exact near the safe integer boundary"
  );
  menu.coupons = [];
  menu = (await api(staff + "/menu", authorized, "PUT", menu)).data;
  assert.equal(
    (await post(discounted)).data.id,
    order.id,
    "retry uses purchased snapshot after coupon removal/menu change"
  );
  const snapshot = await api(pub + "/orders/" + order.id, { ...guest, "x-order-token": discounted.token });
  assert.equal(snapshot.data.total, 90000);
  assert.equal(snapshot.data.coupon.value, 10);
  assert.equal((await post({ ...payload({ mode: "takeaway" }), couponCode: "TEN" })).status, 400);
  const deliveredAt = new Date();
  await Order.updateOne({ _id: delivery.data.id }, { $set: { status: "delivered", fulfilledAt: deliveredAt } });
  const statistics = (await api(staff + "/statistics?period=1")).data;
  assert.equal(statistics.revenue, 103500);
  assert.equal(statistics.dishRevenue, 100000);
  assert.equal(statistics.deliveryFees, 15000);
  assert.equal(statistics.discounts, 11500);
  assert.equal(statistics.dishRevenue + statistics.deliveryFees - statistics.discounts, statistics.revenue);
  assert.equal(statistics.topProducts[0].revenue, 100000, "dish ranking reports gross dish sales explicitly");
  const qr = await api(staff + "/table-qr?table=B1");
  assert.equal(qr.status, 200);
  assert.equal(qr.data.url, "http://localhost:3000/addons/restaurant/B1");
  assert.match(qr.data.image, /^data:image\/png;base64,/);
  assert.equal(Buffer.from(qr.data.image.split(",")[1], "base64").subarray(1, 4).toString(), "PNG");
  assert.equal((await api(staff + "/table-qr?table=B1", moderator.headers)).status, 200);
  for (const headers of [regular.headers, guest])
    assert.notEqual((await api(staff + "/table-qr?table=B1", headers)).status, 200);
  for (const table of ["", "..", "B/1", "B?1", "<script>", "A".repeat(41)])
    assert.equal((await api(staff + "/table-qr?table=" + encodeURIComponent(table))).status, 400);
  const table = "Bàn số 1";
  const unicodeQr = await api(staff + "/table-qr?table=" + encodeURIComponent(table));
  assert.equal(unicodeQr.data.url, "http://localhost:3000/addons/restaurant/" + encodeURIComponent(table));
  for (const name of ["B1", table]) {
    const page = await fetch(base + "/addons/restaurant/" + encodeURIComponent(name));
    assert.equal(page.status, 200, "table links are public");
    const html = await page.text();
    assert.match(html, /data-food-menu/);
    const data = JSON.parse(html.match(/<script id="food-menu-data" type="application\/json">([^<]*)<\/script>/)[1]);
    assert.equal(data.initialTable, name);
    assert.equal(data.coupons, undefined);
  }
  assert.equal(
    (await fetch(base + "/addons/food-order", { redirect: "manual" })).status,
    302,
    "public alias keeps staff landing authenticated"
  );
  await manager.enabled("food-order", false);
  assert.ok(!mongoose.models["food-order:Order"]);
  assert.doesNotMatch(
    await (await fetch(base + "/addons/restaurant/B1")).text(),
    /data-food-menu/,
    "disabled addon stops QR public routes"
  );
  await manager.enabled("food-order", true);
  assert.match(await (await fetch(base + "/addons/restaurant/B1")).text(), /data-food-menu/);
  await mongoose.model("food-order:Order").deleteMany({});
  // Menu is retained deliberately: reinstall/update must preserve admin configuration.
  assert.ok(await mongoose.model("food-order:Menu").findById("main"));
};
