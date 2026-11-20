"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const webhooks = require("../../services/webhooks");
const Endpoint = require("../../models/WebhookEndpoint");
const CoreEvent = require("../../models/CoreEvent");
const oid = n => n.toString(16).padStart(24, "0");

async function withEndpoints(callback) {
  const originalFind = Endpoint.find;
  const originalDistinct = CoreEvent.distinct;
  const items = Array.from({ length: 28 }, (_, i) => ({
    _id: oid(i + 1),
    name: "Endpoint " + String(i + 1).padStart(2, "0"),
    createdAt: new Date(Date.UTC(2026, 9, 18, 1, 0, i)),
    secretEncrypted: "encrypted-key-" + i,
    url: "https://receiver.example.invalid/hooks/" + i,
    enabled: true,
    events: ["order.created"]
  }));
  const queries = [];
  Endpoint.find = (filter = {}) => {
    const query = { filter, order: {}, limit: Infinity, select: null };
    queries.push(query);
    return {
      sort(order) {
        query.order = order;
        return this;
      },
      limit(limit) {
        query.limit = limit;
        return this;
      },
      select(fields) {
        query.select = fields;
        return this;
      },
      async lean() {
        const rows = items.filter(item => {
          if (filter._id?.$lt && !(item._id < filter._id.$lt)) return false;
          if (filter.name?.$regex && !new RegExp(filter.name.$regex, filter.name.$options).test(item.name))
            return false;
          return true;
        });
        const direction = query.order._id === -1 ? -1 : 1;
        if (query.order.name) rows.sort((a, b) => a.name.localeCompare(b.name) || a._id.localeCompare(b._id));
        else rows.sort((a, b) => direction * a._id.localeCompare(b._id));
        return rows
          .slice(0, query.limit)
          .map(item => (query.select ? { _id: item._id, name: item.name } : { ...item }));
      }
    };
  };
  CoreEvent.distinct = async () => ["order.created", "order.cancelled"];
  try {
    await callback({ items, queries });
  } finally {
    Endpoint.find = originalFind;
    CoreEvent.distinct = originalDistinct;
  }
}

test("Webhook endpoints cursor sends ten per page, no duplicates and no signing keys", async () => {
  await withEndpoints(async ({ items, queries }) => {
    const received = [];
    let cursor;
    do {
      const page = await webhooks.list({ limit: "10", ...(cursor ? { cursor } : {}) });
      assert.ok(page.items.length <= 10);
      assert.ok(page.items.every(row => !Object.hasOwn(row, "secretEncrypted")));
      received.push(...page.items.map(row => row._id));
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(received, items.map(item => item._id).reverse());
    assert.equal(new Set(received).size, 28);
    assert.deepEqual(
      queries.map(query => query.limit),
      [11, 11, 11]
    );
    assert.deepEqual(queries[1].order, { _id: -1 });
  });
});

test("Webhook cursor remains stable when new endpoint is inserted", async () => {
  await withEndpoints(async ({ items }) => {
    const first = await webhooks.list({ limit: "10" });
    items.push({ _id: oid(29), name: "New endpoint", createdAt: new Date(), secretEncrypted: "secret" });
    const second = await webhooks.list({ limit: "10", cursor: first.nextCursor });
    assert.deepEqual(
      second.items.map(item => item._id),
      Array.from({ length: 10 }, (_, i) => oid(18 - i))
    );
  });
});

test("Webhook legacy full response and event names preserve old contract", async () => {
  await withEndpoints(async () => {
    const legacy = await webhooks.list();
    assert.equal(legacy.items.length, 28);
    assert.deepEqual(legacy.events, ["order.cancelled", "order.created", "webhook.test"]);
    assert.ok(legacy.items.every(item => !item.secretEncrypted));
    assert.deepEqual(await webhooks.eventNames(), { events: legacy.events });
  });
});

test("Webhook options perform bounded name search and return only names/ids", async () => {
  await withEndpoints(async ({ queries }) => {
    const options = await webhooks.options({ search: "Endpoint 2", limit: "20" });
    assert.equal(options.items.length, 9);
    assert.ok(options.items.every(row => Object.keys(row).sort().join() === "_id,name"));
    assert.equal(queries.at(-1).limit, 20);
    assert.equal(queries.at(-1).select, "_id name");
    const injection = await webhooks.options({ search: ".*", limit: "20" });
    assert.equal(injection.items.length, 0);
    assert.equal((await webhooks.options({})).items.length, 20);
  });
});

test("Webhook endpoint pagination rejects invalid IDs and excessive input", async () => {
  await withEndpoints(async () => {
    for (const query of [{ limit: "0" }, { limit: "101" }, { limit: "x" }, { cursor: "bad" }])
      await assert.rejects(() => webhooks.list(query), { statusCode: 400 });
    for (const query of [{ limit: "999" }, { search: "s".repeat(101) }, { search: ["a", "b"] }])
      await assert.rejects(() => webhooks.options(query), { statusCode: 400 });
  });
});

test("Webhook endpoint UI has independent scroll and searchable options, no fetch-all", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/webhooks.js"), "utf8");
  const routes = fs.readFileSync(path.join(__dirname, "../../routers/webhooks.js"), "utf8");
  assert.match(source, /request\("\/events"\)/);
  assert.match(source, /request\("\/options\?" \+ query\.toString\(\)\)/);
  assert.match(source, /request\("\/\?" \+ query\.toString\(\), \{ signal \}\)/);
  assert.match(source, /endpointInfinite = App\.ui\.remoteTable\(\{/);
  assert.match(source, /deliveryInfinite = App\.ui\.remoteTable\(\{/);
  assert.match(source, /mode: "cursor"/);
  assert.match(source, /limit: 10/);
  assert.match(source, /endpointInfinite\.reload\(\)/);
  assert.match(source, /deliveryInfinite\.reload\(\{ status: status\.value, endpoint: endpointFilter\.value \}\)/);
  assert.match(source, /endpointInfinite\?\.destroy\(\)/);
  assert.match(source, /deliveryInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(source, /endpointInfinite = App\.infiniteTable\(/);
  assert.doesNotMatch(source, /deliveryInfinite = App\.infiniteTable\(/);
  assert.ok(source.includes("if (!force && snapshot === endpointSnapshot) return;"));
  assert.ok(source.includes("const version = ++endpointRefreshGeneration"));
  assert.match(routes, /router\.get\("\/events"/);
  assert.match(routes, /router\.get\("\/options"/);
  const i18n = require("../../services/i18n");
  for (const lang of ["vi", "en"]) assert.ok(i18n.has(lang, "frontend.webhooks.find_endpoint"));
});
