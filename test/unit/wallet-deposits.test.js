const test = require("node:test");
const assert = require("node:assert/strict");
const service = require("../../services/walletDeposits");
test("deposit settings require exact money, bounded expiry and instructions before enabling", () => {
  const good = { enabled: true, minimum: 100, maximum: 10000, hours: 24, instructions: " Payment details " };
  assert.equal(service.validateSettings(good).instructions, "Payment details");
  for (const bad of [
    { minimum: 0 },
    { maximum: 99 },
    { maximum: 1e13 },
    { hours: 0 },
    { hours: 169 },
    { instructions: "" },
    { enabled: "true" },
    { minimum: 1.1 }
  ])
    assert.throws(() => service.validateSettings({ ...good, ...bad }), { statusCode: 400 });
  assert.equal(service.validateSettings({ ...good, enabled: false, instructions: "" }).enabled, false);
});
test("deposit request fingerprints bind amount and normalized note; serializer hides keys and owner", () => {
  const crypto = require("crypto");
  const a = service.validateRequest({ amount: 100, note: " x ", idempotencyKey: crypto.randomUUID() });
  assert.equal(service.validateRequest({ amount: 100, idempotencyKey: crypto.randomUUID() }).note, "");
  const b = service.validateRequest({ amount: 100, note: "x", idempotencyKey: crypto.randomUUID() });
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.fingerprint, service.validateRequest({ ...a, amount: 101 }).fingerprint);
  for (const bad of [
    { amount: 0 },
    { amount: 1.5 },
    { amount: "100" },
    { note: "x".repeat(501) },
    { idempotencyKey: "x" }
  ])
    assert.throws(() => service.validateRequest({ ...a, ...bad }), { statusCode: 400 });
  const d = service.serialize({
    _id: "x",
    user: "y",
    status: "pending",
    expiresAt: new Date(0),
    idempotencyKey: "secret",
    fingerprint: "secret"
  });
  assert.equal(d.status, "expired");
  assert.equal(d.userId, undefined);
  assert.equal(d.idempotencyKey, undefined);
});
test("all managed deposit keys exist in both languages and use matching variables", () => {
  const i18n = require("../../services/i18n");
  const vi = require("../../locales/vi.json").deposits,
    en = require("../../locales/en.json").deposits;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) {
    assert.ok(i18n.has("vi", "deposits." + key));
    assert.ok(i18n.has("en", "deposits." + key));
    assert.deepEqual(
      [...vi[key].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort(),
      [...en[key].matchAll(/{{([^}]+)}}/g)].map(m => m[1]).sort()
    );
  }
});
