#!/usr/bin/env node
"use strict";
/** Offline key escrow. Run from trusted operator tooling, never from an uploaded backup. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const keyring = require("../services/secretKeyring"),
  env = require("../services/env");
const FORMAT = "app-recovery-key-escrow-v1",
  DIGEST = /^[a-f0-9]{64}$/;
const allowed = ["JWT_SECRET", "TOTP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY"];
function privateRead(file, max = 262144) {
  if (!path.isAbsolute(file || "")) throw Error("private_path_required");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > max ||
      stat.mode & 0o077 ||
      (process.getuid && ![0, process.getuid()].includes(stat.uid))
    )
      throw Error("private_file_required");
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function write(file, value) {
  const fd = fs.openSync(
    file,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
    0o600
  );
  try {
    fs.writeFileSync(fd, value);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function rsa(value, privateKey = false) {
  const key = privateKey ? crypto.createPrivateKey(value) : crypto.createPublicKey(value);
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 3072)
    throw Error("rsa_3072_recipient_required");
  return key;
}
const fingerprint = key =>
  crypto
    .createHash("sha256")
    .update((key.type === "public" ? key : crypto.createPublicKey(key)).export({ type: "spki", format: "der" }))
    .digest("hex");
function validate(material) {
  const values = material.environment;
  if (
    !values ||
    Object.keys(values).some(key => !allowed.includes(key)) ||
    Object.values(values).some(v => typeof v !== "string" || v.length > 4096 || /[\r\n\0]/.test(v)) ||
    env.isWeakSecret(values.JWT_SECRET)
  )
    throw Error("invalid_escrow_environment");
  for (const key of ["TOTP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY"])
    if (values[key] && !env.isValidTotpKey(values[key])) throw Error("invalid_escrow_encryption_key");
  if (!values.TOTP_ENCRYPTION_KEY && !material.keyrings?.secrets?.legacyKeyId)
    throw Error("legacy_decryption_key_required");
  if (Object.keys(material.keyrings || {}).some(key => !["secrets", "backup"].includes(key)))
    throw Error("invalid_keyring_purpose");
  for (const [purpose, data] of Object.entries(material.keyrings || {})) {
    if (
      data.purpose !== purpose ||
      !keyring.validId(data.active) ||
      !data.keys ||
      typeof data.keys !== "object" ||
      Array.isArray(data.keys) ||
      Object.keys(data.keys).length > 32 ||
      Object.entries(data.keys).some(([id, value]) => !keyring.validId(id) || !/^[a-f0-9]{64}$/i.test(value)) ||
      (data.active !== "legacy" && !Object.hasOwn(data.keys, data.active)) ||
      (data.legacyKeyId && !Object.hasOwn(data.keys, data.legacyKeyId))
    )
      throw Error("invalid_escrow_keyring");
  }
  return material;
}
function seal({ input, recipient, output, backupDigest }) {
  if (!DIGEST.test(backupDigest || "") || !path.isAbsolute(output || ""))
    throw Error("backup_digest_and_new_absolute_output_required");
  const source = JSON.parse(privateRead(input)),
    material = { format: "app-recovery-key-material-v1", environment: source.environment, keyrings: {} };
  for (const [purpose, file] of Object.entries(source.keyrings || {})) {
    if (!["secrets", "backup"].includes(purpose)) throw Error("invalid_keyring_purpose");
    material.keyrings[purpose] = keyring.ring(purpose, file);
  }
  validate(material);
  const key = rsa(fs.readFileSync(recipient)),
    contentKey = crypto.randomBytes(32),
    iv = crypto.randomBytes(12);
  const header = {
    format: FORMAT,
    recipientSha256: fingerprint(key),
    backupDigest,
    createdAt: new Date().toISOString()
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", contentKey, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(header)));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(material)), cipher.final()]);
  const envelope = {
    header,
    wrappedKey: crypto
      .publicEncrypt({ key, oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, contentKey)
      .toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
  contentKey.fill(0);
  write(output, JSON.stringify(envelope) + "\n");
  return {
    format: FORMAT,
    backupDigest,
    recipientSha256: header.recipientSha256,
    cipherSha256: crypto.createHash("sha256").update(fs.readFileSync(output)).digest("hex")
  };
}
function open({ input, privateKey, directory, backupDigest }) {
  if (!DIGEST.test(backupDigest || "") || !path.isAbsolute(directory || ""))
    throw Error("backup_digest_and_new_absolute_directory_required");
  const bytes = privateRead(input, 1048576),
    envelope = JSON.parse(bytes),
    key = rsa(privateRead(privateKey, 65536), true);
  if (
    envelope.header?.format !== FORMAT ||
    envelope.header.backupDigest !== backupDigest ||
    envelope.header.recipientSha256 !== fingerprint(key)
  )
    throw Error("escrow_identity_mismatch");
  const contentKey = crypto.privateDecrypt(
    { key, oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING },
    Buffer.from(envelope.wrappedKey, "base64")
  );
  const iv = Buffer.from(envelope.iv, "base64"),
    tag = Buffer.from(envelope.tag, "base64");
  if (contentKey.length !== 32 || iv.length !== 12 || tag.length !== 16) throw Error("escrow_envelope_invalid");
  let material;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", contentKey, iv);
    decipher.setAAD(Buffer.from(JSON.stringify(envelope.header)));
    decipher.setAuthTag(tag);
    material = validate(
      JSON.parse(
        Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]).toString("utf8")
      )
    );
  } finally {
    contentKey.fill(0);
  }
  if (material.format !== "app-recovery-key-material-v1") throw Error("escrow_material_invalid");
  fs.mkdirSync(directory, { mode: 0o700 });
  try {
    const values = { ...material.environment };
    for (const [purpose, data] of Object.entries(material.keyrings)) {
      const file = path.join(directory, purpose + "-keyring.json");
      write(file, JSON.stringify(data) + "\n");
      values[purpose === "secrets" ? "SECRET_KEYRING_FILE" : "BACKUP_KEYRING_FILE"] = file;
    }
    write(path.join(directory, "environment.json"), JSON.stringify(values) + "\n");
    const receipt = {
      format: FORMAT,
      backupDigest,
      recipientSha256: envelope.header.recipientSha256,
      cipherSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      openedAt: new Date().toISOString()
    };
    write(path.join(directory, "receipt.json"), JSON.stringify(receipt) + "\n");
    return receipt;
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
function cli() {
  const [action, ...argv] = process.argv.slice(2),
    options = {};
  const names = {
    "--input": "input",
    "--recipient": "recipient",
    "--output": "output",
    "--private-key": "privateKey",
    "--directory": "directory",
    "--backup-digest": "backupDigest"
  };
  for (let i = 0; i < argv.length; i += 2) {
    const key = names[argv[i]];
    if (!key || !argv[i + 1] || Object.hasOwn(options, key)) throw Error("invalid_arguments");
    options[key] = argv[i + 1];
  }
  if (!["seal", "open"].includes(action)) throw Error("use_seal_or_open_with_explicit_paths");
  process.stdout.write(JSON.stringify((action === "seal" ? seal : open)(options)) + "\n");
}
if (require.main === module) {
  try {
    cli();
  } catch (error) {
    process.stderr.write("Escrow blocked: " + error.message.replace(/[\r\n]/g, " ").slice(0, 180) + "\n");
    process.exitCode = 1;
  }
}
module.exports = { seal, open, validate };
