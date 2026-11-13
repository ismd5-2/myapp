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
  if (command === "initialize") {
    if (fs.existsSync(file)) throw new Error("Keyring already exists");
    const raw =
      purpose === "backup"
        ? process.env.BACKUP_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY
        : process.env.TOTP_ENCRYPTION_KEY;
    if (!/^[a-f0-9]{64}$/i.test(raw || "")) throw new Error("The legacy environment key must be available for escrow");
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      file,
      JSON.stringify({ purpose, active: "legacy", legacyKeyId: "initial", keys: { initial: raw } }),
      { flag: "wx", mode: 0o600 }
    );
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
    const temporary = file + "." + crypto.randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temporary, JSON.stringify(data), { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  const status = keyring.status(purpose);
  delete status.fingerprint;
  process.stdout.write(JSON.stringify(status) + "\n");
}
try {
  main();
} catch (error) {
  process.stderr.write(String(error.message) + "\n");
  process.exitCode = 1;
}
