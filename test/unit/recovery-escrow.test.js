"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const escrow = require("../../scripts/recovery-escrow.cjs"),
  cipher = require("../../services/secretCrypto");
test("recipient-bound escrow preserves old and active keys, rejects substitution and never writes plaintext to its envelope", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "app-escrow-")),
    previous = Object.fromEntries(
      ["JWT_SECRET", "TOTP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY", "SECRET_KEYRING_FILE"].map(key => [
        key,
        process.env[key]
      ])
    );
  const put = (name, value) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, value, { mode: 0o600 });
    return file;
  };
  try {
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 3072 }),
      recipient = put("recipient.pem", pair.publicKey.export({ type: "spki", format: "pem" })),
      privateKey = put("private.pem", pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    const old = crypto.randomBytes(32).toString("hex"),
      a = crypto.randomBytes(32).toString("hex"),
      b = crypto.randomBytes(32).toString("hex"),
      jwt = crypto.randomBytes(48).toString("base64url");
    delete process.env.SECRET_KEYRING_FILE;
    process.env.TOTP_ENCRYPTION_KEY = old;
    const legacy = cipher.encrypt("retained legacy value");
    const ring = put(
      "ring.json",
      JSON.stringify({ purpose: "secrets", active: "a", legacyKeyId: "old", keys: { old, a, b } })
    );
    process.env.SECRET_KEYRING_FILE = ring;
    const v2 = cipher.encrypt("retained versioned value");
    fs.writeFileSync(
      ring,
      JSON.stringify({ purpose: "secrets", active: "b", legacyKeyId: "old", keys: { old, a, b } }),
      { mode: 0o600 }
    );
    const latest = cipher.encrypt("active value"),
      source = put(
        "source.json",
        JSON.stringify({ environment: { JWT_SECRET: jwt, TOTP_ENCRYPTION_KEY: old }, keyrings: { secrets: ring } })
      ),
      output = path.join(root, "escrow.json"),
      digest = crypto.createHash("sha256").update("backup fixture").digest("hex");
    const sealed = escrow.seal({ input: source, recipient, output, backupDigest: digest });
    const text = fs.readFileSync(output, "utf8");
    for (const value of [old, a, b, jwt]) assert.ok(!text.includes(value));
    assert.equal(fs.statSync(output).mode & 0o777, 0o600);
    assert.throws(() =>
      escrow.open({ input: output, privateKey, directory: path.join(root, "wrong"), backupDigest: "f".repeat(64) })
    );
    assert.ok(!fs.existsSync(path.join(root, "wrong")));
    const parsed = JSON.parse(text);
    parsed.header.createdAt = "tampered";
    const tampered = put("tampered.json", JSON.stringify(parsed));
    assert.throws(() =>
      escrow.open({ input: tampered, privateKey, directory: path.join(root, "tampered"), backupDigest: digest })
    );
    const restored = path.join(root, "restored"),
      receipt = escrow.open({ input: output, privateKey, directory: restored, backupDigest: digest });
    assert.equal(receipt.cipherSha256, sealed.cipherSha256);
    const values = JSON.parse(fs.readFileSync(path.join(restored, "environment.json")));
    Object.assign(process.env, values);
    assert.equal(cipher.decrypt(legacy), "retained legacy value");
    assert.equal(cipher.decrypt(v2), "retained versioned value");
    assert.equal(cipher.decrypt(latest), "active value");
    assert.match(cipher.encrypt("next"), /^v2\.b\./);
    fs.chmodSync(source, 0o644);
    assert.throws(
      () => escrow.seal({ input: source, recipient, output: path.join(root, "unsafe"), backupDigest: digest }),
      /private_file_required/
    );
    fs.symlinkSync(privateKey, path.join(root, "link"));
    assert.throws(() =>
      escrow.open({
        input: output,
        privateKey: path.join(root, "link"),
        directory: path.join(root, "linked"),
        backupDigest: digest
      })
    );
  } finally {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
