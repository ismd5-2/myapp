(function (global) {
  "use strict";
  const algorithms = {
    HS256: ["HMAC", "SHA-256"],
    HS384: ["HMAC", "SHA-384"],
    HS512: ["HMAC", "SHA-512"],
    RS256: ["RSASSA-PKCS1-v1_5", "SHA-256"],
    RS384: ["RSASSA-PKCS1-v1_5", "SHA-384"],
    RS512: ["RSASSA-PKCS1-v1_5", "SHA-512"],
    ES256: ["ECDSA", "SHA-256", "P-256"],
    ES384: ["ECDSA", "SHA-384", "P-384"],
    ES512: ["ECDSA", "SHA-512", "P-521"]
  };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function decodeBytes(input) {
    if (typeof input !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(input)) throw new Error("Invalid base64url.");
    const value = input.replace(/-/g, "+").replace(/_/g, "/");
    const text = atob(value + "=".repeat((4 - (value.length % 4)) % 4));
    return Uint8Array.from(text, ch => ch.charCodeAt(0));
  }
  function decode(text) {
    if (typeof text !== "string" || text.length > 1048576) throw new Error("JWT too large.");
    const parts = text.trim().split(".");
    if (parts.length !== 3 || parts.some(s => !s)) throw new Error("JWT must contain 3 non-empty segments.");
    const dec = new TextDecoder("utf-8", { fatal: true });
    const header = JSON.parse(dec.decode(decodeBytes(parts[0])));
    const payload = JSON.parse(dec.decode(decodeBytes(parts[1])));
    if (
      !header ||
      !payload ||
      Array.isArray(header) ||
      Array.isArray(payload) ||
      typeof header !== "object" ||
      typeof payload !== "object"
    )
      throw new Error("JWT header and payload must be JSON objects.");
    const time = {};
    for (const field of ["iat", "nbf", "exp"]) {
      if (typeof payload[field] === "number" && Number.isFinite(payload[field])) {
        const date = new Date(payload[field] * 1000);
        if (!Number.isNaN(date.getTime())) time[field] = { unix: payload[field], iso: date.toISOString() };
      }
    }
    return { header, payload, time, parts, verified: false };
  }
  function pemSpki(text) {
    const m = String(text || "")
      .trim()
      .match(/^-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----$/);
    if (!m) throw new Error("Public key must be SPKI PEM (BEGIN PUBLIC KEY).");
    const data = m[1].replace(/\s/g, "");
    return Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
  }
  async function verify(token, key, options) {
    const data = decode(token),
      alg = data.header.alg;
    if (data.header.crit !== undefined) throw new Error("JWT critical headers are not supported.");
    if (data.header.b64 === false) throw new Error("Unencoded JWT payloads are not supported.");
    for (const key of ["exp", "nbf", "iat"]) {
      if (has(data.payload, key) && (typeof data.payload[key] !== "number" || !Number.isFinite(data.payload[key])))
        throw new Error("Invalid JWT NumericDate claim: " + key);
    }
    if (!has(algorithms, alg)) throw new Error("Unsupported/unsafe JWT algorithm: " + String(alg));
    if (options && options.expectedAlg && options.expectedAlg !== alg)
      throw new Error("JWT algorithm does not match expected selection.");
    if (typeof key !== "string" || !key) throw new Error("Verification key is required.");
    if (!global.crypto || !global.crypto.subtle) throw new Error("Secure WebCrypto environment required.");
    const [name, hash, curve] = algorithms[alg];
    const algorithm = name === "ECDSA" ? { name, namedCurve: curve } : { name, hash };
    const isHmac = name === "HMAC";
    const imported = await global.crypto.subtle.importKey(
      isHmac ? "raw" : "spki",
      isHmac ? new TextEncoder().encode(key) : pemSpki(key),
      algorithm,
      false,
      ["verify"]
    );
    const sig = decodeBytes(data.parts[2]);
    if (name === "ECDSA" && sig.length !== { "P-256": 64, "P-384": 96, "P-521": 132 }[curve])
      throw new Error("Malformed JOSE ECDSA signature.");
    const signingInput = new TextEncoder().encode(data.parts[0] + "." + data.parts[1]);
    const verified = await global.crypto.subtle.verify(
      name === "ECDSA" ? { name, hash } : algorithm,
      imported,
      sig,
      signingInput
    );
    const now = Math.floor(Date.now() / 1000),
      tolerance = Math.min(Math.max(Number(options && options.clockTolerance) || 0, 0), 3600);
    const expired = typeof data.payload.exp === "number" && now >= data.payload.exp + tolerance;
    const notYetValid = typeof data.payload.nbf === "number" && now + tolerance < data.payload.nbf;
    return { ...data, verified, claimsValid: !expired && !notYetValid, expired, notYetValid, algorithm: alg };
  }
  const api = { decode, verify, algorithms };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxJwt = api;
})(typeof globalThis === "object" ? globalThis : self);
