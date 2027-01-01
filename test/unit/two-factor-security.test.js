const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);

test("TOTP secrets use authenticated encryption and a dedicated key", () => {
  const previous = process.env.TOTP_ENCRYPTION_KEY;
  process.env.TOTP_ENCRYPTION_KEY = "11".repeat(32);
  delete require.cache[require.resolve("../../services/secretCrypto")];
  const cryptoService = require("../../services/secretCrypto");
  const encrypted = cryptoService.encrypt("JBSWY3DPEHPK3PXP");
  assert.match(encrypted, /^v1\./);
  assert.notEqual(encrypted.includes("JBSWY3DPEHPK3PXP"), true);
  assert.equal(cryptoService.decrypt(encrypted), "JBSWY3DPEHPK3PXP");
  if (previous === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
  else process.env.TOTP_ENCRYPTION_KEY = previous;
});

test("2FA service encrypts stored secrets and hashes recovery codes", () => {
  const auth = read("services/auth.js");
  assert.match(auth, /secretCrypto\.encrypt\(secret\)/);
  assert.match(auth, /secretCrypto\.decrypt\(user\.settings\.f2a\.secret\)/);
  assert.match(auth, /recoveryCodeHashes/);
  assert.match(auth, /hash\(normalizeRecoveryCode\(value\)\)/);
  assert.match(auth, /type: "2fa_challenge"/);
  assert.match(auth, /usedAt: null/);
  assert.doesNotMatch(auth, /settings\.f2a\.secret = secret;/);
});

test("settings and login expose the complete 2FA browser flow", () => {
  const settings = read("views/themes/default/account/settings.ejs");
  const login = read("views/themes/default/auth/login.ejs");
  const scripts = read("public/js/auth-forms.js");
  assert.match(settings, /\/api\/auth\/2fa\/setup/);
  assert.match(settings, /\/api\/auth\/2fa\/confirm/);
  assert.match(settings, /\/api\/auth\/2fa\/disable/);
  assert.match(settings, /recoveryCodes/);
  assert.match(settings, /setTimeout\(hideError, 3000\)/);
  assert.match(settings, /retryAfterError\(button\)/);
  assert.match(settings, /data-2fa-copy-recovery/);
  assert.match(settings, /data-2fa-download-recovery/);
  assert.match(settings, /data-2fa-recovery-saved/);
  assert.match(settings, /navigator\.clipboard\.writeText/);
  assert.match(settings, /app-2fa-recovery-codes\.txt/);
  assert.match(settings, /link\.download = "app-2fa-recovery-codes\.txt"/);
  assert.match(login, /data-2fa-login/);
  assert.match(scripts, /\/api\/auth\/login\/2fa/);
  assert.match(scripts, /auth_2fa_challenge/);
});

test("auth session JWTs include a unique jti to prevent duplicate session hashes", () => {
  const auth = read("services/auth.js");
  assert.match(auth, /jti:\s*crypto\.randomUUID\(\)/);
});
