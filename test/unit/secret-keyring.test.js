const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("../../services/secretCrypto");
const ring = require("../../services/secretKeyring");
const offsite = require("../../services/backupOffsite");
test("versioned envelopes retain v1 reads, authenticate key IDs and protect private key files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nc-keyring-"));
  const previous = {
    TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY,
    SECRET_KEYRING_FILE: process.env.SECRET_KEYRING_FILE,
    BACKUP_KEYRING_FILE: process.env.BACKUP_KEYRING_FILE,
    BACKUP_ENCRYPTION_KEY: process.env.BACKUP_ENCRYPTION_KEY
  };
  try {
    delete process.env.SECRET_KEYRING_FILE;
    delete process.env.BACKUP_KEYRING_FILE;
    delete process.env.BACKUP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY = "11".repeat(32);
    const old = crypto.encrypt("fixture-secret");
    assert.match(old, /^v1\./);
    const file = path.join(root, "keys.json");
    await fs.writeFile(
      file,
      JSON.stringify({
        purpose: "secrets",
        active: "next",
        legacyKeyId: "initial",
        keys: { initial: "11".repeat(32), next: "22".repeat(32), alias: "22".repeat(32) }
      }),
      { mode: 0o600 }
    );
    process.env.SECRET_KEYRING_FILE = file;
    process.env.TOTP_ENCRYPTION_KEY = "33".repeat(32);
    assert.equal(crypto.decrypt(old), "fixture-secret");
    const value = crypto.encrypt("fixture-secret");
    assert.match(value, /^v2\.next\./);
    assert.equal(crypto.decrypt(value), "fixture-secret");
    assert.equal(crypto.inspect(old).needsRotation, true);
    assert.equal(crypto.inspect(value).needsRotation, false);
    assert.throws(
      () => crypto.decrypt(value.replace(".next.", ".alias.")),
      "key ID is authenticated even when two IDs have the same key"
    );
    assert.throws(() => crypto.decrypt(value.replace(".next.", ".unknown.")));
    const exposed = JSON.stringify(ring.status());
    assert.doesNotMatch(exposed, /1111111111111111|2222222222222222|fixture-secret/);
    await fs.chmod(file, 0o644);
    assert.throws(() => crypto.encrypt("fixture"), /keyring_permissions_invalid/);
    await fs.chmod(file, 0o600);
    const link = path.join(root, "link.json");
    await fs.symlink(file, link);
    process.env.SECRET_KEYRING_FILE = link;
    assert.throws(() => crypto.encrypt("fixture"), /keyring_unavailable/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("streamed offsite backups read QITB1/QITB2, reject tampering and preserve existing output files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nc-backup-keyring-"));
  const previous = {
    BACKUP_ENCRYPTION_KEY: process.env.BACKUP_ENCRYPTION_KEY,
    BACKUP_KEYRING_FILE: process.env.BACKUP_KEYRING_FILE
  };
  try {
    process.env.BACKUP_ENCRYPTION_KEY = "44".repeat(32);
    delete process.env.BACKUP_KEYRING_FILE;
    const source = path.join(root, "source"),
      legacy = path.join(root, "old.enc"),
      next = path.join(root, "new.enc");
    await fs.writeFile(source, Buffer.alloc(1048593, 123));
    await offsite.encrypt(source, legacy);
    const file = path.join(root, "keys.json");
    await fs.writeFile(
      file,
      JSON.stringify({
        purpose: "backup",
        active: "next",
        legacyKeyId: "initial",
        keys: { initial: "44".repeat(32), next: "55".repeat(32) }
      }),
      { mode: 0o600 }
    );
    process.env.BACKUP_KEYRING_FILE = file;
    process.env.BACKUP_ENCRYPTION_KEY = "66".repeat(32);
    await offsite.decrypt(legacy, path.join(root, "old.out"));
    await offsite.encrypt(source, next);
    await offsite.decrypt(next, path.join(root, "new.out"));
    assert.deepEqual(await fs.readFile(path.join(root, "new.out")), await fs.readFile(source));
    assert.deepEqual(await fs.readFile(path.join(root, "old.out")), await fs.readFile(source));
    const existing = path.join(root, "existing");
    await fs.writeFile(existing, "keep");
    await assert.rejects(offsite.decrypt(next, existing));
    assert.equal(await fs.readFile(existing, "utf8"), "keep");
    const bytes = await fs.readFile(next);
    bytes[bytes.length - 1] ^= 1;
    await fs.writeFile(next, bytes);
    const failed = path.join(root, "failed");
    await assert.rejects(offsite.decrypt(next, failed));
    await assert.rejects(fs.stat(failed), { code: "ENOENT" });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
