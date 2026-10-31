const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const idempotency = require("../../services/apiIdempotency");
const root = path.resolve(__dirname, "../..");
const source = name => fs.readFileSync(path.join(root, name), "utf8");

test("API3 checkout, wallet and async job HTTP routes preserve auth and support header keys", () => {
  const shop = source("routers/commerce.js");
  const wallet = source("routers/wallet.js");
  const admin = source("routers/coreAdmin.js");
  assert.match(shop, /recentAuth,\s*rateLimit\(/);
  assert.match(shop, /checkout\(req, idempotency\.requestBody\(req\)\)/);
  assert.match(wallet, /recentAuth,\s*rateLimit\(/);
  assert.match(wallet, /wallet\.adjust\(req, req\.params\.userId, idempotency\.requestBody\(req\)\)/);
  assert.match(admin, /idempotency\.headerKey\(req\)/);
  assert.match(admin, /idempotency\.scopedKey\("core\.echo", req\.user\._id, key\)/);
  assert.match(admin, /res\.set\("Location", "\/api\/admin\/core\/jobs\/" \+ job\._id\)/);
  assert.match(admin, /return res\.apiSuccess\(job, 202\)/);
  assert.match(admin, /router\.get\("\/jobs\/:id"/);
});

test("API3 key fallback preserves body and scopes actor", () => {
  const req = {
    get: name => (name === "Idempotency-Key" ? "api3_purchase_key_20261031" : undefined),
    body: { revision: 1, quoteHash: "a".repeat(64) }
  };
  assert.equal(idempotency.requestBody(req).idempotencyKey, "api3_purchase_key_20261031");
  assert.equal(req.body.idempotencyKey, undefined);
  assert.equal(idempotency.requestBody({ get: () => undefined, body: req.body }), req.body);
  assert.notEqual(
    idempotency.scopedKey("core.echo", "user1", "api3_purchase_key_20261031"),
    idempotency.scopedKey("core.echo", "user2", "api3_purchase_key_20261031")
  );
});
