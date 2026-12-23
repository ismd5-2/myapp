/** Mongo integration for unrestricted topping units, delivery feedback and real reports. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const rateLimit = require("../../middleware/rateLimit");
const { range } = require("../../examples/addons/food-order/services/statistics");
module.exports = async ({ api, authorized, guest, moderator, regular }) => {
  const privateUrl = "/api/addons/food-order",
    publicUrl = "/share/food-order";
  let menu = (await api(privateUrl + "/menu")).data;
  const rice = menu.products.find(p => p.id === "rice");
  rice.groups.find(g => g.id === "abalone").options[0].unit = "con";
  rice.groups.find(g => g.id === "abalone").options[1].unit = "cái";
  // Obsolete limits, including a required topping group, must not constrain new orders.
  const group = rice.groups.find(g => g.id === "abalone");
  group.min = 5;
  group.max = 5;
  group.options[0].maxQuantity = 1;
  let saved = await api(privateUrl + "/menu", authorized, "PUT", menu);
  assert.equal(saved.status, 200);
  menu = saved.data;
  assert.equal(
    menu.products.find(p => p.id === "rice").groups.find(g => g.id === "abalone").options[0].maxQuantity,
    undefined
  );
  const token = () => crypto.randomBytes(32).toString("hex");
  const payload = {
    menuRevision: menu.revision,
    token: token(),
    customer: { name: "Delivery reviewer", phone: "0941281618", mode: "delivery", address: "Test address" },
    items: [
      {
        productId: "rice",
        quantity: 2,
        selections: [
          { groupId: "size", optionId: "large" },
          { groupId: "abalone", optionId: "abalone", quantity: 31 },
          { groupId: "abalone", optionId: "mushroom", quantity: 10 }
        ],
        note: ""
      }
    ]
  };
  const post = value => {
    rateLimit.reset();
    return api(publicUrl + "/orders", guest, "POST", value);
  };
  const large = await post(payload);
  assert.equal(large.status, 200, "quantity exceeds both old group and old option limits");
  assert.equal(large.data.items[0].unitPrice, 1110000);
  assert.equal(large.data.items[0].total, 2220000);
  assert.equal(large.data.items[0].selections.find(s => s.optionId === "abalone").unit, "con");
  assert.equal(large.data.items[0].selections.find(s => s.optionId === "mushroom").unit, "cái");
  assert.equal(large.data.canFeedback, false);
  const without = structuredClone(payload);
  without.token = token();
  without.items[0].selections = [{ groupId: "size", optionId: "regular" }];
  assert.equal((await post(without)).status, 200, "toppings are always optional");
  const overflow = structuredClone(payload);
  overflow.token = token();
  overflow.items[0].selections[1].quantity = Number.MAX_SAFE_INTEGER;
  assert.equal((await post(overflow)).status, 400, "reject an amount that cannot be represented exactly");
  const badUnit = structuredClone(menu);
  badUnit.products.find(p => p.id === "rice").groups.find(g => g.id === "abalone").options[0].unit = "";
  assert.equal((await api(privateUrl + "/menu", authorized, "PUT", badUnit)).status, 400);
  menu.products.find(p => p.id === "rice").groups.find(g => g.id === "abalone").options[0].unit = "viên";
  menu = (await api(privateUrl + "/menu", authorized, "PUT", menu)).data;
  const ownerHeaders = { ...guest, "x-order-token": payload.token };
  const get = () => api(publicUrl + "/orders/" + large.data.id, ownerHeaders);
  assert.equal(
    (await get()).data.items[0].selections.find(s => s.optionId === "abalone").unit,
    "con",
    "receipt keeps the purchased unit after menu edits"
  );
  const reviewUrl = publicUrl + "/orders/" + large.data.id + "/feedback",
    review = { productId: "rice", rating: 5, comment: "Ngon, bào ngư đủ số lượng." };
  const submit = value => {
    rateLimit.reset();
    return api(reviewUrl, ownerHeaders, "POST", value);
  };
  assert.equal((await api(reviewUrl, guest, "POST", review)).status, 404);
  assert.equal((await api(reviewUrl, { ...guest, "x-order-token": "f".repeat(64) }, "POST", review)).status, 404);
  assert.equal((await submit(review)).status, 409, "no review before fulfillment");
  for (const [from, status] of [
    ["new", "confirmed"],
    ["confirmed", "preparing"],
    ["preparing", "ready"]
  ])
    assert.equal(
      (await api(privateUrl + `/orders/${large.data.id}/status`, moderator.headers, "POST", { from, status })).status,
      200
    );
  const queueUrl = privateUrl + "/orders?status=active&mode=delivery&sort=oldest&summary=1";
  const queue = (await api(queueUrl, moderator.headers)).data;
  assert.ok(queue.items.some(row => row.id === large.data.id));
  assert.ok(queue.items.every(row => row.customer.mode === "delivery" && row.nextStatuses.length));
  assert.equal(
    queue.total,
    Object.values(queue.counts).reduce((sum, n) => sum + n, 0)
  );
  assert.ok(queue.counts.ready >= 1);
  assert.ok(queue.items.every((row, i) => !i || row.createdAt >= queue.items[i - 1].createdAt));
  assert.equal((await api(queueUrl + "&id=" + large.data.id, authorized)).data.total, 1);
  assert.equal((await api(privateUrl + "/orders?mode=unknown", authorized)).status, 400);
  assert.equal((await api(privateUrl + "/orders?status=active", guest)).status, 401);
  assert.equal(
    (
      await api(privateUrl + "/orders/" + large.data.id + "/status", authorized, "POST", {
        from: "new",
        status: "confirmed"
      })
    ).status,
    409
  );
  const ready = (await get()).data;
  assert.deepEqual(ready.nextStatuses, ["shipping", "cancelled"]);
  assert.equal(
    (
      await api(privateUrl + `/orders/${large.data.id}/status`, authorized, "POST", {
        from: "ready",
        status: "completed"
      })
    ).status,
    400,
    "delivery follows the shipping flow"
  );
  assert.equal(
    (
      await api(privateUrl + `/orders/${large.data.id}/status`, moderator.headers, "POST", {
        from: "ready",
        status: "shipping"
      })
    ).status,
    200
  );
  assert.equal((await get()).data.status, "shipping");
  assert.equal((await submit(review)).status, 409);
  assert.equal(
    (
      await api(privateUrl + `/orders/${large.data.id}/status`, moderator.headers, "POST", {
        from: "shipping",
        status: "delivered"
      })
    ).status,
    200
  );
  assert.equal((await get()).data.canFeedback, true);
  const beforeComplete = await mongoose.model("food-order:Order").findById(large.data.id).lean();
  assert.equal((await submit({ ...review, productId: "not-ordered" })).status, 400);
  for (const bad of [
    { ...review, rating: 0 },
    { ...review, rating: 6 },
    { ...review, rating: 1.5 },
    { ...review, rating: "5" },
    { ...review, comment: " " },
    { ...review, comment: "x".repeat(1001) }
  ])
    assert.equal((await submit(bad)).status, 400);
  const [first, retry] = await Promise.all([submit(review), submit(review)]);
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.equal(first.data.feedback.length, 1);
  assert.equal((await submit(review)).data.feedback.length, 1);
  assert.equal((await submit({ ...review, comment: "Different" })).status, 409);
  assert.equal(
    (
      await api(privateUrl + `/orders/${large.data.id}/status`, moderator.headers, "POST", {
        from: "delivered",
        status: "completed"
      })
    ).status,
    200
  );
  assert.equal(
    (await mongoose.model("food-order:Order").findById(large.data.id).lean()).fulfilledAt.getTime(),
    beforeComplete.fulfilledAt.getTime(),
    "completing a delivered order does not change its sale date"
  );
  const reviews = await api(privateUrl + "/feedback", moderator.headers);
  assert.equal(reviews.status, 200);
  assert.equal(reviews.data.total, 1);
  assert.equal(reviews.data.items[0].comment, review.comment);
  assert.equal(reviews.data.items[0].keyHash, undefined);
  assert.equal(reviews.data.items[0].customerKey, undefined);
  assert.equal((await api(privateUrl + "/feedback", guest)).status, 401);
  assert.equal((await api(privateUrl + "/feedback", regular.headers)).status, 404);
  const publicationUrl = privateUrl + `/feedback/${large.data.id}/${review.productId}/visibility`;
  assert.equal(reviews.data.items[0].visible, false);
  assert.deepEqual((await api(publicUrl + "/menu", guest)).data.reviews, []);
  assert.equal((await api(publicationUrl, moderator.headers, "POST", { visible: true })).status, 403);
  assert.equal((await api(publicationUrl, guest, "POST", { visible: true })).status, 401);
  assert.equal((await api(publicationUrl, regular.headers, "POST", { visible: true })).status, 404);
  assert.equal((await api(publicationUrl, authorized, "POST", { visible: "true" })).status, 400);
  assert.equal((await api(publicationUrl, authorized, "POST", { visible: true })).status, 200);
  assert.equal((await api(publicationUrl, authorized, "POST", { visible: true })).status, 200);
  const published = (await api(publicUrl + "/menu", guest)).data.reviews;
  assert.equal(published.length, 1);
  assert.equal(published[0].comment, review.comment);
  assert.deepEqual(Object.keys(published[0]).sort(), ["at", "comment", "productName", "rating"]);
  assert.equal((await api(privateUrl + "/feedback", moderator.headers)).data.items[0].visible, true);
  // A private sibling review on the same order must not leak through the public aggregation.
  await mongoose.model("food-order:Order").updateOne(
    { _id: large.data.id },
    {
      $push: {
        feedback: {
          productId: "private-review",
          productName: "Private dish",
          rating: 5,
          comment: "Private",
          at: new Date()
        }
      }
    }
  );
  assert.equal((await api(publicUrl + "/menu", guest)).data.reviews.length, 1);
  assert.equal(
    (await api(privateUrl + `/feedback/${large.data.id}/missing/visibility`, authorized, "POST", { visible: true }))
      .status,
    404
  );
  assert.equal((await api(publicationUrl, authorized, "POST", { visible: false })).status, 200);
  assert.deepEqual((await api(publicUrl + "/menu", guest)).data.reviews, []);
  const dine = structuredClone(without);
  dine.token = token();
  dine.menuRevision = menu.revision;
  dine.customer = { name: "Dine guest", mode: "dine_in", table: "1" };
  const tableOrder = (await post(dine)).data;
  assert.equal(
    (
      await api(privateUrl + `/orders/${tableOrder.id}/status`, authorized, "POST", {
        from: "ready",
        status: "shipping"
      })
    ).status,
    400,
    "shipping is only for delivery orders"
  );
  const menuResponse = await api(publicUrl + "/menu", guest);
  const browserCookie = menuResponse.cookies.find(cookie => cookie.startsWith("food_guest_id="));
  assert.match(browserCookie, /HttpOnly/);
  assert.match(browserCookie, /SameSite=Lax/);
  const browserHeaders = { ...guest, cookie: guest.cookie + "; " + browserCookie.split(";")[0] };
  const anonymous = [];
  for (let i = 0; i < 2; i++) {
    rateLimit.reset();
    const response = await api(publicUrl + "/orders", browserHeaders, "POST", { ...dine, token: token() });
    assert.equal(response.status, 200);
    assert.equal(response.data.customerKey, undefined);
    anonymous.push(await mongoose.model("food-order:Order").findById(response.data.id).lean());
  }
  assert.equal(
    anonymous[0].customerKey,
    anonymous[1].customerKey,
    "one anonymous browser is one estimated customer across multiple orders"
  );
  assert.ok(anonymous[0].customerKey.startsWith("b:"));
  // Deterministic reporting fixtures span VN day boundaries and distinguish placed vs fulfilled.
  const Order = mongoose.model("food-order:Order");
  await Order.deleteMany({});
  const now = new Date(),
    today = range(1, now).start,
    at = delta => new Date(today.getTime() + delta * 86400000),
    start = at(0);
  const fixture = (days, status, customer, items, fulfilled, key) => {
    const subtotal = items.reduce((sum, item) => sum + item.total, 0),
      deliveryFee = customer.mode === "delivery" ? 15000 : 0;
    return {
      _id: crypto.randomUUID(),
      code: "REPORT-" + token().slice(0, 8),
      keyHash: token(),
      requestHash: token(),
      customer,
      items,
      subtotal,
      deliveryFee,
      total: subtotal + deliveryFee,
      status,
      ...(key ? { customerKey: key } : {}),
      ...(fulfilled === undefined ? {} : { fulfilledAt: at(fulfilled) }),
      history: fulfilled === undefined ? [] : [{ status: "completed", at: at(fulfilled) }],
      createdAt: at(days),
      updatedAt: at(fulfilled ?? days)
    };
  };
  const line = (productId, quantity, price) => ({
    productId,
    name: productId === "a" ? "Món A" : "Món B",
    quantity,
    selections: [],
    unitPrice: price,
    total: quantity * price
  });
  const phone = { name: "Same customer", phone: "0941 281 618", mode: "takeaway" },
    otherPhone = { ...phone, phone: "+84 941 281 618", mode: "delivery" },
    anon = { name: "No phone", mode: "dine_in", phone: "", table: "1" };
  const fixtures = [
    fixture(0, "completed", phone, [line("a", 2, 10000), line("a", 1, 10000)], 0, "p:0941281618"),
    fixture(0, "delivered", otherPhone, [line("b", 1, 20000)], 0),
    fixture(0, "new", anon, [line("a", 1, 10000)], undefined, "b:same-browser"),
    fixture(0, "cancelled", anon, [line("a", 9, 10000)], undefined, "b:same-browser"),
    fixture(-6, "completed", { ...phone, phone: "0900000001" }, [line("a", 4, 10000)], -6),
    fixture(-29, "completed", { ...phone, phone: "0900000002" }, [line("b", 3, 20000)], -29),
    fixture(-30, "completed", { ...phone, phone: "0900000003" }, [line("a", 99, 10000)], -30),
    fixture(-10, "completed", { ...phone, phone: "0900000004" }, [line("b", 2, 20000)], 0),
    fixture(1, "completed", phone, [line("a", 50, 10000)], 1)
  ];
  // Legacy history has a reliable fulfillment date, even if feedback/editing changed updatedAt.
  delete fixtures[4].fulfilledAt;
  fixtures[4].updatedAt = start;
  await Order.collection.insertMany(fixtures);
  const daily = await api(privateUrl + "/statistics?period=1", moderator.headers);
  assert.equal(daily.status, 200);
  assert.equal(daily.data.timezone, "Asia/Ho_Chi_Minh");
  assert.equal(daily.data.orders, 4);
  assert.equal(daily.data.customers, 2);
  assert.equal(daily.data.cancelled, 1);
  assert.equal(daily.data.revenue, 105000);
  assert.equal(daily.data.dishRevenue, 90000);
  assert.equal(daily.data.deliveryFees, 15000);
  assert.equal(daily.data.fulfilledOrders, 3);
  assert.equal(daily.data.orderValue, 75000);
  assert.equal(daily.data.daily.length, 1);
  assert.deepEqual(
    daily.data.topProducts.map(p => [p.productId, p.quantity, p.orders]),
    [
      ["b", 3, 2],
      ["a", 3, 1]
    ],
    "tied quantities sort by revenue; repeated lines count one order"
  );
  const week = (await api(privateUrl + "/statistics?period=7")).data;
  assert.equal(week.revenue, 145000);
  assert.equal(week.orders, 5);
  assert.equal(week.customers, 3);
  assert.equal(week.daily.length, 7);
  assert.equal(
    week.daily.reduce((sum, day) => sum + day.revenue, 0),
    week.revenue
  );
  assert.equal(week.topProducts[0].productId, "a");
  assert.equal(week.topProducts[0].quantity, 7);
  const month = (await api(privateUrl + "/statistics?period=30")).data;
  assert.equal(month.revenue, 205000);
  assert.equal(month.orders, 7);
  assert.equal(month.customers, 5);
  assert.equal(month.daily.length, 30);
  assert.equal((await api(privateUrl + "/statistics?period=31")).status, 400);
  assert.equal((await api(privateUrl + "/statistics?period=7", guest)).status, 401);
  assert.equal((await api(privateUrl + "/statistics?period=7", regular.headers)).status, 404);
  await Order.deleteMany({});
  const empty = (await api(privateUrl + "/statistics?period=30")).data;
  assert.equal(empty.revenue, 0);
  assert.equal(empty.customers, 0);
  assert.deepEqual(empty.topProducts, []);
  assert.equal(empty.daily.length, 30);
};
