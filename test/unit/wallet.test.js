const test = require("node:test");
const assert = require("node:assert/strict");
const wallet = require("../../services/wallet");
const permissions = require("../../services/permissionEngine");
const Wallet = require("../../models/Wallet");
const Transaction = require("../../models/WalletTransaction");
const user = "a".repeat(24),
  actor = "b".repeat(24);
const input = { type: "credit", amount: 100, reason: " Adjustment ", idempotencyKey: "wallet-fixture-key-1" };
test("wallet amounts are exact positive whole VND and have a bounded safe balance", () => {
  for (const amount of [0, -1, 0.5, NaN, Infinity, "100", null, 1e12 + 1])
    assert.throws(() => wallet.validate(user, actor, { ...input, amount }), { statusCode: 400 });
  assert.equal(wallet.validate(user, actor, { ...input, amount: 1e12 }).amount, 1e12);
  assert.ok(new Wallet({ user, balance: 1.5 }).validateSync());
  assert.ok(new Wallet({ user, balance: -1 }).validateSync());
});
test("wallet identity, reason and request key validation rejects malformed values", () => {
  for (const change of [
    { type: "refund" },
    { reason: "" },
    { reason: [] },
    { reason: "x".repeat(501) },
    { idempotencyKey: "" },
    { idempotencyKey: "x".repeat(101) }
  ])
    assert.throws(() => wallet.validate(user, actor, { ...input, ...change }), { statusCode: 400 });
  assert.throws(() => wallet.validate("invalid", actor, input), { statusCode: 400 });
});
test("wallet fingerprint binds actor, target, type, amount and normalized reason", () => {
  const first = wallet.validate(user, actor, input);
  assert.equal(first.reason, "Adjustment");
  assert.equal(first.fingerprint, wallet.validate(user, actor, { ...input, reason: "Adjustment" }).fingerprint);
  for (const change of [{ type: "debit" }, { amount: 101 }, { reason: "Other" }])
    assert.notEqual(first.fingerprint, wallet.validate(user, actor, { ...input, ...change }).fingerprint);
  assert.notEqual(first.fingerprint, wallet.validate(actor, actor, input).fingerprint);
  assert.notEqual(first.fingerprint, wallet.validate(user, user, input).fingerprint);
});
test("wallet serializer hides request keys, fingerprints and actor identities from users", () => {
  const source = {
    _id: user,
    user,
    actor,
    sequence: 1,
    type: "credit",
    amount: 1,
    balanceBefore: 0,
    balanceAfter: 1,
    reason: "test",
    idempotencyKey: "secret",
    fingerprint: "secret"
  };
  assert.equal(wallet.serialize(source).actorId, undefined);
  assert.equal(wallet.serialize(source).userId, undefined);
  assert.equal(wallet.serialize(source, true).actorId, actor);
  assert.equal(JSON.stringify(wallet.serialize(source, true)).includes("secret"), false);
  assert.ok(
    Transaction.schema
      .indexes()
      .some(
        ([fields, options]) =>
          fields.sourceId === 1 && options.unique && options.partialFilterExpression?.source === "deposit"
      )
  );
  assert.ok(
    Transaction.schema.indexes().some(([, options]) => options.name === "affiliate_ledger_unique" && options.unique)
  );
  assert.equal(Transaction.schema.indexes().filter(([, options]) => options.unique).length, 5);
});
test("wallet permissions are separate from users and general system grants", () => {
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/wallets/" + user + "/adjustments", method: "POST" }),
    "wallets.write"
  );
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/wallets", method: "GET" }), "wallets.read");
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["users.write"] } }, "wallets.write"), false);
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["wallets.write"] } }, "wallets.read"), true);
});

test("wallet dynamic display keys exist in both managed languages", () => {
  const i18n = require("../../services/i18n");
  for (const key of [
    "balance",
    "refresh",
    "history",
    "time",
    "reference",
    "type",
    "amount",
    "before",
    "after",
    "reason",
    "actor",
    "more",
    "failed",
    "empty",
    "credit",
    "debit",
    "adjust",
    "adjust_hint",
    "submit",
    "retry_hint",
    "invalid_amount",
    "adjusted",
    "user",
    "actions",
    "open",
    "back",
    "admin_title",
    "search",
    "search_button",
    "previous",
    "next"
  ]) {
    for (const lang of ["vi", "en"]) assert.ok(i18n.has(lang, "wallet." + key), lang + ":" + key);
  }
});
