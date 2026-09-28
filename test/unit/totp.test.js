const test = require("node:test");
const assert = require("node:assert/strict");
const { base32Encode, base32Decode, hotp, totpAt, keyUri } = require("../../services/totp");

const RFC_SECRET_ASCII = "12345678901234567890";
const RFC_SECRET_BASE32 = base32Encode(Buffer.from(RFC_SECRET_ASCII));

test("base32 round-trips bytes and accepts separators/padding", () => {
  const raw = Buffer.from("QuangIT base32 test\0\xff", "utf8");
  const encoded = base32Encode(raw);
  assert.deepEqual(base32Decode(encoded), raw);
  assert.deepEqual(base32Decode(`${encoded.slice(0, 8)}-${encoded.slice(8)}===`), raw);
});

test("HOTP matches RFC 4226 vectors", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_SECRET_BASE32, counter), code));
});

test("TOTP SHA1 matches RFC 6238 vectors", () => {
  const vectors = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"]
  ];
  for (const [seconds, code] of vectors) {
    assert.equal(totpAt(RFC_SECRET_BASE32, seconds * 1000, { digits: 8 }), code);
  }
});

test("keyUri encodes account and issuer safely", () => {
  const uri = keyUri({ secret: RFC_SECRET_BASE32, account: "a+b@example.com", issuer: "Quang IT" });
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.ok(uri.includes("Quang%20IT%3Aa%2Bb%40example.com"));
  assert.ok(uri.includes("issuer=Quang%20IT"));
});
