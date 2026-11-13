#!/usr/bin/env node
"use strict";
// Local operator utility. Key bytes are never written to stdout or to Git.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const args = process.argv.slice(2),
  option = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
function persist(file, data, initialize = false) {
  const directory = path.dirname(file),
    temporary = file + "." + crypto.randomUUID() + ".tmp";
  let descriptor;
  try {
    descriptor = fs.openSync(
      temporary,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
      0o600
    );
    fs.writeFileSync(descriptor, JSON.stringify(data));
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    // Link publishes initialization without overwriting an existing keyring.
    if (initialize) fs.linkSync(temporary, file);
    else fs.renameSync(temporary, file);
    fs.rmSync(temporary, { force: true });
    const parent = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      fs.fsyncSync(parent);
    } finally {
      fs.closeSync(parent);
    }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}
function main() {
  const file = option("--file"),
    purpose = option("--purpose") || "secrets",
    command = args[0];
  if (!file || !path.isAbsolute(file) || !["secrets", "backup"].includes(purpose))
    throw new Error("Provide an absolute --file and --purpose secrets|backup");
  if (!["initialize", "add", "activate", "status"].includes(command))
    throw new Error("Use initialize, add, activate or status; key deletion is deliberately unsupported");
  const envName = purpose === "backup" ? "BACKUP_KEYRING_FILE" : "SECRET_KEYRING_FILE";
  process.env[envName] = file;
  const keyring = require("../services/secretKeyring");
  if (command === "initialize") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Serialize operator writes so a stale add cannot discard a concurrently activated key.
  const release = command === "status" ? null : require("proper-lockfile").lockSync(file, { realpath: false });
  try {
    if (command === "initialize") {
      if (fs.existsSync(file)) throw new Error("Keyring already exists");
      const raw =
        purpose === "backup"
          ? process.env.BACKUP_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY
          : process.env.TOTP_ENCRYPTION_KEY;
      if (!/^[a-f0-9]{64}$/i.test(raw || ""))
        throw new Error("The legacy environment key must be available for escrow");
      persist(file, { purpose, active: "legacy", legacyKeyId: "initial", keys: { initial: raw } }, true);
    } else if (command !== "status") {
      const data = keyring.ring(purpose),
        id = option("--id");
      if (!keyring.validId(id) || id === "legacy") throw new Error("Choose a key ID other than legacy");
      if (command === "add") {
        if (Object.hasOwn(data.keys, id) || Object.keys(data.keys).length >= 32)
          throw new Error("Key ID already exists or ring is full");
        data.keys[id] = crypto.randomBytes(32).toString("hex");
      } else {
        if (!Object.hasOwn(data.keys, id)) throw new Error("Key ID not found");
        data.active = id;
      }
      persist(file, data);
    }
    const status = keyring.status(purpose);
    delete status.fingerprint;
    process.stdout.write(JSON.stringify(status) + "\n");
  } finally {
    release?.();
  }
}
try {
  main();
} catch (error) {
  process.stderr.write(String(error.message) + "\n");
  process.exitCode = 1;
}
