const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("crypto");
const commerce = require("../../services/commerce"),
  wallet = require("../../models/WalletTransaction");
const product = {
  sku: "sample",
  name: " Sample ",
  description: "desc",
  kind: "digital",
  price: 100,
  active: true,
  delivery: "private",
  addon: "",
  days: 0,
  requirePurchase: false
};
test("commerce products validate exact prices, stable targets and private delivery", () => {
  assert.equal(commerce.productInput(product).name, "Sample");
  assert.equal(commerce.productInput({ ...product, sku: " SP-01 " }).sku, "sp-01");
  assert.throws(() => commerce.productInput({ ...product, delivery: "   " }), { i18nKey: "shop.delivery_required" });
  for (const bad of [
    { price: 0 },
    { price: 1.1 },
    { price: "100" },
    { sku: "invalid space" },
    { days: 1 },
    { delivery: "" },
    { addon: "secret" },
    { requirePurchase: true }
  ])
    assert.throws(() => commerce.productInput({ ...product, ...bad }), { statusCode: 400 });
  assert.equal(commerce.productInput({ ...product, active: false, delivery: "" }).active, false);
});
test("cart and checkout require bounded quantities, revision, quote and replay key", () => {
  const id = "0123456789abcdef01234567";
  assert.equal(commerce.cartInput({ revision: 0, items: [{ productId: id, quantity: 2 }] }).length, 1);
  for (const input of [
    { revision: -1, items: [] },
    { revision: 0, items: [{ productId: id, quantity: 0 }] },
    {
      revision: 0,
      items: [
        { productId: id, quantity: 1 },
        { productId: id, quantity: 1 }
      ]
    },
    { revision: 0, items: [null] }
  ])
    assert.throws(() => commerce.cartInput(input), { statusCode: 400 });
  assert.ok(
    commerce.checkoutInput({ revision: 1, quoteHash: "a".repeat(64), idempotencyKey: crypto.randomUUID() }).fingerprint
  );
  assert.throws(() => commerce.checkoutInput({ revision: 0, quoteHash: "price", idempotencyKey: "bad" }), {
    statusCode: 400
  });
  assert.ok(
    wallet.schema.indexes().some(([fields, options]) => fields.source === 1 && fields.sourceId === 1 && options.unique)
  );
});
test("shop keys preserve translations and variables in both managed languages", () => {
  const vi = require("../../locales/vi.json").shop,
    en = require("../../locales/en.json").shop,
    i18n = require("../../services/i18n");
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) {
    assert.ok(i18n.has("vi", "shop." + key));
    assert.ok(i18n.has("en", "shop." + key));
    assert.deepEqual(
      [...vi[key].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort(),
      [...en[key].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort()
    );
  }
});
