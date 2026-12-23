"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const AppError = require("../../services/appError");
const createRestaurant = require("../../examples/addons/food-order/services/restaurant");

function sample(size = 25) {
  const orders = Array.from({ length: size }, (_, i) => ({
    _id: "order-" + i,
    code: "FO" + i,
    customer: { mode: "takeaway" },
    items: [],
    subtotal: 50000,
    deliveryFee: 0,
    total: 50000,
    status: "new",
    feedback: [],
    createdAt: new Date(Date.UTC(2026, 9, 18, 7, 0, size - i))
  }));
  const reviews = Array.from({ length: size }, (_, i) => ({ orderId: "order-" + i, productName: "Dish " + i }));
  const calls = [];
  const Order = {
    find(filter) {
      const call = { type: "orders", filter, skip: 0, limit: size };
      calls.push(call);
      return {
        sort() {
          return this;
        },
        skip(value) {
          call.skip = value;
          return this;
        },
        limit(value) {
          call.limit = value;
          return this;
        },
        async lean() {
          return orders
            .filter(row => !filter.status || row.status === filter.status)
            .slice(call.skip, call.skip + call.limit);
        }
      };
    },
    async countDocuments(filter) {
      return orders.filter(row => !filter.status || row.status === filter.status).length;
    },
    async aggregate(stages) {
      const itemStages = stages.at(-1).$facet.items;
      const skip = itemStages.find(stage => stage.$skip !== undefined).$skip;
      const limit = itemStages.find(stage => stage.$limit !== undefined).$limit;
      calls.push({ type: "feedback", skip, limit });
      return [{ items: reviews.slice(skip, skip + limit), total: [{ count: reviews.length }] }];
    }
  };
  const restaurant = createRestaurant({
    host: { services: { AppError } },
    Menu: {},
    Order
  });
  return { restaurant, orders, calls };
}

test("Food orders load ten rows per page without duplicates, preserve legacy size", async () => {
  const { restaurant, calls } = sample(25);
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const result = await restaurant.orders({ page: String(page), status: "new", limit: "10" });
    assert.equal(result.pages, 3);
    all.push(...result.items.map(item => item.id));
  }
  assert.equal(all.length, 25);
  assert.equal(new Set(all).size, 25);
  assert.deepEqual(
    calls.filter(c => c.type === "orders").map(c => [c.skip, c.limit]),
    [
      [0, 10],
      [10, 10],
      [20, 10]
    ]
  );
  const legacy = await restaurant.orders({ page: "1", status: "new" });
  assert.equal(legacy.items.length, 25);
  assert.equal(legacy.pages, 1);
  assert.equal(calls.at(-1).limit, 30);
});

test("Food feedback loads ten per page, keeps old API default 30", async () => {
  const { restaurant, calls } = sample(25);
  const rows = [];
  for (const page of ["1", "2", "3"]) {
    const result = await restaurant.feedbackList({ page, limit: "10" });
    assert.equal(result.pages, 3);
    rows.push(...result.items.map(item => item.orderId));
  }
  assert.equal(rows.length, 25);
  assert.equal(new Set(rows).size, 25);
  assert.deepEqual(
    calls.filter(c => c.type === "feedback").map(c => [c.skip, c.limit]),
    [
      [0, 10],
      [10, 10],
      [20, 10]
    ]
  );
  const legacy = await restaurant.feedbackList({});
  assert.equal(legacy.items.length, 25);
  assert.equal(calls.at(-1).limit, 30);
});

test("Food paginated APIs reject malformed/oversized limit and page", async () => {
  const { restaurant } = sample();
  for (const query of [{ limit: "0" }, { limit: "101" }, { limit: "foo" }, { limit: "2.5" }, { page: "0" }]) {
    await assert.rejects(() => restaurant.orders(query), { statusCode: 400 });
    await assert.rejects(() => restaurant.feedbackList(query), { statusCode: 400 });
  }
});

test("Food admin orders and feedback use Metronic infinite scroll and cleanup", () => {
  const ui = fs.readFileSync("examples/addons/food-order/assets/admin.js", "utf8");
  assert.match(ui, /request\(orderUrl\(1\)\)/);
  assert.match(ui, /request\(orderUrl\(nextPage\)\)/);
  assert.match(ui, /\/feedback\?page=1&limit=10/);
  assert.equal((ui.match(/App\.infiniteTable\(\{/g) || []).length, 2);
  assert.equal((ui.match(/threshold: 0\.8/g) || []).length, 2);
  assert.match(ui, /ordersInfinite\?\.destroy\(\)/);
  assert.match(ui, /feedbackInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(ui, /Trang sau →/);
});
