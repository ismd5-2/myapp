const crypto = require("node:crypto");
const AppError = require("./appError");

const KEY = /^[A-Za-z0-9_-]{16,100}$/;

/**
 * Header is opt-in for modern clients; the existing body key remains supported.
 * Never log or persist raw Idempotency-Key headers.
 */
function requestBody(req, input = req.body) {
  const header = req.get?.("Idempotency-Key");
  if (header === undefined) return input;
  if (typeof header !== "string" || !KEY.test(header)) throw new AppError(400, "errors.validation");
  if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input)))
    throw new AppError(400, "errors.validation");
  if (input?.idempotencyKey !== undefined && input.idempotencyKey !== header)
    throw new AppError(409, "wallet.request_conflict");
  return { ...(input || {}), idempotencyKey: header };
}

function headerKey(req) {
  const key = req.get?.("Idempotency-Key");
  if (key === undefined) return null;
  if (typeof key !== "string" || !KEY.test(key)) throw new AppError(400, "errors.validation");
  return key;
}

function scopedKey(scope, actor, key) {
  if (!/^[a-z][a-z0-9.:-]{2,60}$/i.test(scope) || !actor || !KEY.test(key))
    throw new AppError(400, "errors.validation");
  return scope + ":" + String(actor) + ":" + crypto.createHash("sha256").update(key).digest("hex");
}

// Stable JSON hash: object-key ordering does not affect the identity of a request.
function fingerprint(value) {
  const active = new WeakSet();
  function canonical(node) {
    if (!node || typeof node !== "object") return node;
    if (active.has(node)) throw new AppError(400, "errors.validation");
    active.add(node);
    const plain = typeof node.toJSON === "function" ? node.toJSON() : node;
    const result = Array.isArray(plain)
      ? plain.map(canonical)
      : Object.fromEntries(
          Object.keys(plain)
            .sort()
            .map(key => [key, canonical(plain[key])])
        );
    active.delete(node);
    return result;
  }
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

module.exports = { requestBody, headerKey, scopedKey, fingerprint };
