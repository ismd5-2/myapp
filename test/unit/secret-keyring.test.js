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

test("operator keyring writes preserve old keys, reject concurrent writers and do not publish a failed durable write", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nc-keyring-cli-"));
  const previous = {
    TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY,
    SECRET_KEYRING_FILE: process.env.SECRET_KEYRING_FILE
  };
  const file = path.join(root, "keys.json"),
    script = path.resolve(__dirname, "../../scripts/secret-keyring.cjs");
  const { spawnSync } = require("node:child_process");
  const run = (command, id, preload) =>
    spawnSync(
      process.execPath,
      [
        ...(preload ? ["--require", preload] : []),
        script,
        command,
        "--file",
        file,
        "--purpose",
        "secrets",
        ...(id ? ["--id", id] : [])
      ],
      { env: process.env, encoding: "utf8" }
    );
  let release;
  try {
    delete process.env.SECRET_KEYRING_FILE;
    process.env.TOTP_ENCRYPTION_KEY = "77".repeat(32);
    const legacy = crypto.encrypt("old-fixture");
    let result = run("initialize");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).activeId, "legacy");
    assert.doesNotMatch(result.stdout, /[a-f0-9]{64}/);
    const original = await fs.readFile(file, "utf8");
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    result = run("initialize");
    assert.notEqual(result.status, 0);
    assert.equal(await fs.readFile(file, "utf8"), original);
    release = require("proper-lockfile").lockSync(file, { realpath: false });
    result = run("add", "blocked");
    assert.notEqual(result.status, 0, "another operator owns the writer lease");
    assert.equal(await fs.readFile(file, "utf8"), original);
    release();
    release = null;
    const fault = path.join(root, "sync-fault.cjs");
    await fs.writeFile(
      fault,
      'const fs = require("node:fs"); const sync = fs.fsyncSync; fs.fsyncSync = fd => { if (fs.fstatSync(fd).isFile()) throw Error("fixture_sync_failure"); return sync(fd); };'
    );
    result = run("add", "unpublished", fault);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fixture_sync_failure/);
    assert.equal(
      await fs.readFile(file, "utf8"),
      original,
      "old durable keyring remains byte-identical before publication"
    );
    assert.equal((await fs.readdir(root)).filter(name => name.endsWith(".tmp")).length, 0);
    result = run("add", "next");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).activeId, "legacy", "add must not activate");
    result = run("activate", "next");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).activeId, "next");
    assert.doesNotMatch(result.stdout, /[a-f0-9]{64}/);
    process.env.SECRET_KEYRING_FILE = file;
    process.env.TOTP_ENCRYPTION_KEY = "88".repeat(32);
    assert.equal(crypto.decrypt(legacy), "old-fixture", "retained original key survives the operator transition");
    const current = crypto.encrypt("new-fixture");
    assert.match(current, /^v2\.next\./);
    assert.equal(crypto.decrypt(current), "new-fixture");
  } finally {
    release?.();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
