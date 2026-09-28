/**
 * Sinh secret, tạo URI otpauth và xác minh mã TOTP 6 số (RFC 6238).
 */
const AppError = require("./appError");
const crypto = require("crypto");

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buffer) {
  let value = 0;
  let bits = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= bits ? (1 << bits) - 1 : 0;
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input) {
  const clean = String(input || "")
    .toUpperCase()
    .replace(/[\s=-]/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new AppError(400, "errors.invalid_base32");

  let value = 0;
  let bits = 0;
  const bytes = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
      value &= bits ? (1 << bits) - 1 : 0;
    }
  }
  return Buffer.from(bytes);
}

function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function hotp(secret, counter, { digits = 6, algorithm = "sha1" } = {}) {
  const key = base32Decode(secret);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac(algorithm, key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, "0");
}

function totpAt(secret, timestampMs, { period = 30, digits = 6, algorithm = "sha1" } = {}) {
  const counter = Math.floor(Number(timestampMs) / 1000 / period);
  return hotp(secret, counter, { digits, algorithm });
}

function verifyWithCounter(secret, token, window = 1, nowMs = Date.now()) {
  const value = String(token || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(value)) return { valid: false, counter: null };
  for (let offset = -window; offset <= window; offset += 1) {
    const timestamp = nowMs + offset * 30_000;
    const expected = totpAt(secret, timestamp);
    const a = Buffer.from(expected);
    const b = Buffer.from(value);
    if (a.length === b.length && crypto.timingSafeEqual(a, b))
      return { valid: true, counter: Math.floor(timestamp / 30_000) };
  }
  return { valid: false, counter: null };
}

function verify(secret, token, window = 1) {
  return verifyWithCounter(secret, token, window).valid;
}

function keyUri({ secret, account, issuer = "Application" }) {
  const label = `${issuer}:${account}`;
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

module.exports = { base32Encode, base32Decode, generateSecret, hotp, totpAt, verify, verifyWithCounter, keyUri };
