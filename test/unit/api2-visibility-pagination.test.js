const test = require("node:test");
const assert = require("node:assert/strict");
const commerce = require("../../services/commerce");
const Product = require("../../models/CommerceProduct");
const Addon = require("../../models/Addon");
const manager = require("../../services/addons/manager");
const oid = n => n.toString(16).padStart(24, "0");

test("API2 catalog never includes a lookahead product after filtering hidden addons", async () => {
  const saved = { productFind: Product.find, addonFind: Addon.find, allowed: manager.allowed };
  const docs = [3, 2, 1].map(i => ({
    _id: oid(i),
    sku: "sku" + i,
    name: "Product " + i,
    description: "",
    kind: i === 3 ? "addon" : "digital",
    active: true,
    addon: i === 3 ? "allowed-addon" : "",
    price: 100,
    days: 0,
    requirePurchase: false,
    revision: 1
  }));
  Addon.find = query => ({
    async lean() {
      assert.equal(query.enabled, true);
      // Visibility changes between the initial filter and the per-page recheck.
      if (query._id) {
        assert.deepEqual(query._id.$in, ["allowed-addon"]);
        return [];
      }
      return [{ _id: "allowed-addon", manifest: { trusted: true } }];
    }
  });
  manager.allowed = doc => Boolean(doc.manifest?.trusted);
  Product.find = filter => {
    const state = { n: 100 };
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      limit(n) {
        state.n = n;
        return this;
      },
      async lean() {
        return docs.filter(item => !filter._id || item._id < filter._id.$lt).slice(0, state.n);
      }
    };
  };
  try {
    const req = { user: { _id: oid(10) }, query: { limit: "2" } };
    const first = await commerce.catalog(req, false);
    assert.deepEqual(
      first.items.map(item => item.id),
      [oid(2)]
    );
    assert.equal(first.nextCursor, oid(2));
    const second = await commerce.catalog({ ...req, query: { limit: "2", cursor: first.nextCursor } }, false);
    assert.deepEqual(
      second.items.map(item => item.id),
      [oid(1)]
    );
    assert.equal(second.nextCursor, null);
    assert.ok(first.items.every(item => !("delivery" in item)));
  } finally {
    Product.find = saved.productFind;
    Addon.find = saved.addonFind;
    manager.allowed = saved.allowed;
  }
});
