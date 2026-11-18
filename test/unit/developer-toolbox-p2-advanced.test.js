"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const root = process.env.TOOLBOX_SOURCE_ROOT || path.resolve(__dirname, "../../examples/addons/developer-toolbox");
const s = require(path.join(root, "assets/p2-security.js"));
require(path.join(root, "assets/p2-security-vendor.js"));
require(path.join(root, "assets/p2-strength-data-a.js"));
require(path.join(root, "assets/p2-strength-data-b.js"));
require(path.join(root, "assets/p2-media-vendor.js"));
const vendor = global.DeveloperToolboxP2SecurityVendor;
const media = global.DeveloperToolboxP2MediaVendor;
test("P2 security RNG token returns expected entropy, never Math.random", () => {
  const a = s.token(32, "hex"),
    b = s.token(32, "hex");
  assert.match(a.token, /^[a-f0-9]{64}$/);
  assert.equal(a.entropyBits, 256);
  assert.notEqual(a.token, b.token);
  assert.match(s.token(16, "base64url").token, /^[A-Za-z0-9_-]+$/);
  assert.throws(() => s.token(1), /8–256/);
});
test("P2 AES-GCM PBKDF2 roundtrip, wrong key and modified ciphertext rejected", async () => {
  const payload = "Xin chào QuangIT 😀";
  const blob = await s.encrypt(payload, "test-only-passphrase123");
  const parsed = JSON.parse(blob);
  assert.equal(parsed.alg, "AES-256-GCM");
  assert.equal(parsed.iterations, 310000);
  assert.equal(await s.decrypt(blob, "test-only-passphrase123"), payload);
  await assert.rejects(s.decrypt(blob, "incorrect-passphrase"), /Decryption failed/);
  const tampered = JSON.stringify({
    ...parsed,
    ciphertext: parsed.ciphertext.slice(0, -1) + (parsed.ciphertext.endsWith("A") ? "B" : "A")
  });
  await assert.rejects(s.decrypt(tampered, "test-only-passphrase123"), /Decryption failed/);
  // Flip a significant Base64URL bit so the decoded ciphertext bytes change.
  const changed = JSON.stringify({
    ...parsed,
    ciphertext: (parsed.ciphertext[0] === "A" ? "B" : "A") + parsed.ciphertext.slice(1)
  });
  await assert.rejects(s.decrypt(changed, "test-only-passphrase123"), /Decryption failed/);
  // A strict decoder also rejects alternate textual encodings of *identical*
  // bytes, a source of nondeterministic test failures on permissive atob().
  const shortBlob = JSON.parse(await s.encrypt("A", "test-only-passphrase123"));
  const b64chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = shortBlob.ciphertext.at(-1);
  const index = b64chars.indexOf(last);
  assert.equal(shortBlob.ciphertext.length % 4, 3, "fixture must have two trailing unused bits");
  assert.equal(index % 4, 0, "canonical Base64URL zeroes unused bits");
  const nonCanonical = JSON.stringify({
    ...shortBlob,
    ciphertext: shortBlob.ciphertext.slice(0, -1) + b64chars[index + 1]
  });
  await assert.rejects(s.decrypt(nonCanonical, "test-only-passphrase123"), /Decryption failed/);
  await assert.rejects(
    s.decrypt(JSON.stringify({ ...parsed, salt: parsed.salt + "=" }), "test-only-passphrase123"),
    /Decryption failed/
  );
});
test("P2 HMAC RFC vectors and AES secret requirements", async () => {
  const signature = await s.hmac("The quick brown fox jumps over the lazy dog", "key", "SHA-256");
  assert.equal(signature.hex, "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  await assert.rejects(s.encrypt("hello", "short"), /Passphrase/);
  await assert.rejects(s.hmac("msg", "", "SHA-256"), /Invalid/);
});
test("P2 RSA-OAEP key export and public-key encryption / private-key decryption", async () => {
  const pair = await s.rsaKeypair(2048);
  assert.match(pair.privateKeyPem, /BEGIN PRIVATE KEY/);
  assert.match(pair.publicKeyPem, /BEGIN PUBLIC KEY/);
  const pubB64 = pair.publicKeyPem.replace(/-----[^-]+-----|\s/g, "");
  const privB64 = pair.privateKeyPem.replace(/-----[^-]+-----|\s/g, "");
  const decode = x => Uint8Array.from(Buffer.from(x, "base64"));
  const publicKey = await crypto.subtle.importKey(
    "spki",
    decode(pubB64),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    decode(privB64),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"]
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    publicKey,
    new TextEncoder().encode("test-only")
  );
  const text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, ciphertext));
  assert.equal(text, "test-only");
});
test("P2 RFC 6238 TOTP SHA1 8 digits at 59 seconds", async () => {
  const secret = s.b32(new TextEncoder().encode("12345678901234567890"));
  const result = await s.totp(secret, 59000, 8, "SHA-1");
  assert.equal(result.code, "94287082");
  assert.equal(result.remainingSeconds, 1);
  assert.match(s.otpSecret().base32, /^[A-Z2-7]+$/);
  await assert.rejects(s.totp("BAD%", Date.now()), /Invalid Base32/);
});
test("P2 Base32 decoding rejects malformed padding, noncanonical discarded bits, and invalid time", async () => {
  assert.deepEqual(s.unb32("MY======"), Uint8Array.from([102]));
  assert.deepEqual(s.unb32("m y"), Uint8Array.from([102]));
  assert.throws(() => s.unb32("MZ======"), /Invalid Base32/);
  assert.throws(() => s.unb32("MY===="), /Invalid Base32/);
  assert.throws(() => s.unb32("MY=Q===="), /Invalid Base32/);
  assert.throws(() => s.unb32("M"), /Invalid Base32/);
  assert.throws(() => s.unb32(null), /Invalid Base32/);
  assert.throws(() => s.unb32("A".repeat(4097)), /Invalid Base32/);
  const secret = s.b32(new TextEncoder().encode("12345678901234567890"));
  await assert.rejects(s.totp(secret, -1), /Invalid TOTP/);
  await assert.rejects(s.totp(secret, 8.64e15 + 1), /Invalid TOTP/);
  assert.equal((await s.totp(secret, 59000, 8, "SHA-1")).code, "94287082");
});

test("P2 PDF signature inspector NEVER reports cryptographic validity", () => {
  const synthetic = new Uint8Array(200).fill(32);
  synthetic.set(new TextEncoder().encode("%PDF-1.7\n/ByteRange [0 10 100 50]"), 0);
  const report = s.pdfSignatureInspect(synthetic);
  assert.equal(report.signatureFieldsFound, 1);
  assert.equal(report.signatures[0].structureValid, true);
  assert.equal(report.cryptographicallyVerified, false);
  assert.match(report.verdict, /UNVERIFIED/);
  assert.throws(() => s.pdfSignatureInspect(new TextEncoder().encode("not a PDF")), /Not a PDF/);
});
test("P2 PDF structural inspector bounds scans of untrusted repeated markers", () => {
  const raw = "%PDF-1.7\n" + "/ByteRange [0 10 100 50]\n".repeat(50000);
  const report = s.pdfSignatureInspect(new TextEncoder().encode(raw));
  assert.equal(report.signatureFieldsFound, 20);
  assert.equal(report.signatures.length, 20);
  assert.equal(report.additionalFieldsOmitted, true);
  assert.equal(report.cryptographicallyVerified, false);
  assert.match(report.verdict, /UNVERIFIED/);
  const limited = s.pdfSignatureInspect(new TextEncoder().encode("%PDF-1.7\n/ByteRange [0 10 100 50]"));
  assert.equal(limited.additionalFieldsOmitted, false);
});

test("P2 bcrypt valid and invalid passwords, ULID and BIP39", async () => {
  const bcrypt = await vendor.hash("example-password-123", 8);
  assert.match(bcrypt, /^\$2b\$08\$/);
  assert.equal(await vendor.compare("example-password-123", bcrypt), true);
  assert.equal(await vendor.compare("wrong", bcrypt), false);
  assert.match(vendor.ulidGenerate(), /^[0-9A-HJKMNP-TV-Z]{26}$/);
  const phrase = vendor.mnemonic(128);
  assert.equal(phrase.split(" ").length, 12);
  assert.equal(vendor.validate(phrase).valid, true);
  assert.equal(
    vendor.validate("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about")
      .valid,
    true
  );
  assert.ok((await vendor.strength("password123")).score <= 1);
});
test("P2 QR and WiFi QR encode locally and phone VN parser is grounded", async () => {
  const svg = await media.qrSvg("https://quangit.pro", { size: 160 });
  assert.match(svg, /<svg/);
  assert.doesNotMatch(svg, /<script/);
  const wifi = media.wifiPayload({ ssid: "QuangIT;Home", password: "a:b", auth: "WPA", hidden: true });
  assert.match(wifi, /QuangIT\\;Home/);
  assert.match(wifi, /a\\:b/);
  const qr = await media.qrSvg(wifi);
  assert.match(qr, /<svg/);
  const result = media.phone("0912345678", "VN");
  assert.equal(result.valid, true);
  assert.equal(result.e164, "+84912345678");
});
test("P2 offline OUI snapshot loads 54k registrations with no API calls", () => {
  const js = fs.readFileSync(path.join(root, "assets/p2-oui-data.js"), "utf8");
  const vm = require("node:vm");
  const ctx = {};
  vm.runInNewContext(js, ctx, { timeout: 1000 });
  const packed = ctx.DeveloperToolboxP2OUIBase64;
  assert.equal(typeof packed, "string");
  const map = JSON.parse(zlib.gunzipSync(Buffer.from(packed, "base64")));
  assert.equal(Object.keys(map).length, 54481);
  assert.ok(map["001B63"] || map["100020"]);
  assert.ok(Object.keys(map).some(x => x.length === 9));
});
test("P2 registry 89 unique entries and 17 new advanced tools", () => {
  const ui = fs.readFileSync(path.join(root, "ui.js"), "utf8");
  const names = [...ui.matchAll(/(?:"id"|\bid)\s*:\s*"([a-z0-9-]+)"/g)]
    .map(x => x[1])
    .filter(x => x !== "developer-toolbox");
  assert.equal(names.length, 89);
  assert.equal(new Set(names).size, 89);
  const advanced = [
    "token-generator",
    "bcrypt-tool",
    "ulid-generator",
    "encryption",
    "bip39",
    "hmac-generator",
    "rsa-keypair",
    "password-strength",
    "pdf-signature-checker",
    "otp-generator",
    "qr-code",
    "wifi-qr",
    "camera-recorder",
    "mac-lookup",
    "chronometer",
    "benchmark-builder",
    "phone-parser"
  ];
  for (const id of advanced) assert.ok(names.includes(id), id);
});
