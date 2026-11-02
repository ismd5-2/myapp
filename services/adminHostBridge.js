"use strict";
const { Client } = require("ssh2");
const { keypair } = require("./sshKeys");
const crypto = require("node:crypto");
const Host = require("../models/AdminOperationHost");
const secretCrypto = require("./secretCrypto");
const AppError = require("./appError");
const ACTIONS = new Set([
  "snapshot",
  "capacity-reserve",
  "capacity-release",
  "cleanup-preview",
  "cleanup-execute",
  "branches",
  "compare",
  "staging-start",
  "staging-state",
  "staging-stop",
  "staging-list",
  "dependency-scan"
]);
function normalize(input) {
  if (
    !input ||
    typeof input !== "object" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(input.address || "") ||
    !/^[a-z_][a-z0-9_-]{0,31}$/.test(input.username || "root") ||
    !/^SHA256:[a-zA-Z0-9+/]{43}$/.test(input.fingerprint || "") ||
    !Number.isInteger(Number(input.port || 22)) ||
    input.port < 1 ||
    input.port > 65535
  )
    throw new AppError(400, "errors.validation");
  const list = value => (Array.isArray(value) ? value.slice(0, 12).map(x => String(x).slice(0, 60)) : []);
  return {
    address: input.address,
    port: Number(input.port || 22),
    username: input.username || "root",
    fingerprint: input.fingerprint,
    label: String(input.label || input.address)
      .trim()
      .slice(0, 120),
    environment: ["production", "test", "staging"].includes(input.environment) ? input.environment : "production",
    roles: list(input.roles),
    tags: list(input.tags),
    enabled: input.enabled !== false
  };
}
async function list() {
  const records = await Host.find().sort({ slot: 1 }).lean().maxTimeMS(2000);
  return [
    {
      id: "primary",
      slot: 0,
      label: "VPS1",
      environment: "production",
      roles: ["runtime"],
      source: "updater",
      configured: await require("./systemUpdates").available(),
      enabled: true
    },
    ...records.map(({ keyEncrypted, publicKey, ...record }) => ({
      ...record,
      id: String(record._id),
      configured: true,
      source: "ssh"
    }))
  ];
}
async function create(input) {
  const fields = normalize(input),
    used = new Set((await Host.find().select("slot").lean()).map(x => x.slot));
  const slot = Array.from({ length: 7 }, (_, i) => i + 1).find(x => !used.has(x));
  if (!slot) throw new AppError(409, "errors.validation");
  const keys = keypair();
  const record = await Host.create({
    ...fields,
    slot,
    keyEncrypted: secretCrypto.encrypt(keys.privateKey),
    publicKey: keys.publicKey
  });
  return { id: String(record._id), publicKey: record.publicKey, slot, fingerprint: fields.fingerprint };
}
async function update(id, input) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new AppError(400, "errors.validation");
  const fields = normalize(input);
  const result = await Host.findOneAndUpdate(
    { _id: id, revision: input.revision },
    { $set: fields, $inc: { revision: 1 } },
    { new: true }
  );
  if (!result) throw new AppError(409, "errors.validation");
  return { id, revision: result.revision };
}
async function run(id, action, input = {}) {
  if (!ACTIONS.has(action)) throw new AppError(400, "errors.validation");
  const command = "admin-operations " + action;
  const body = JSON.stringify(input);
  const outputLimit = action === "compare" && require("./adminEditorPolicy").unlimited() ? Infinity : 262144;
  if (Buffer.byteLength(body) > 196608) throw new AppError(400, "errors.validation");
  if (id === "primary") return require("./systemUpdates").run(command, body);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new AppError(400, "errors.validation");
  const host = await Host.findOne({ _id: id, enabled: true }).select("+keyEncrypted").lean();
  if (!host) throw new AppError(404, "errors.not_found");
  return new Promise((resolve, reject) => {
    const client = new Client();
    let finished = false,
      output = "";
    const end = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      client.destroy();
      error ? reject(error) : resolve(result);
    };
    const timeout = setTimeout(
      () => end(new AppError(504, "errors.timeout")),
      action === "staging-start" ? 30000 : 15000
    );
    client.on("error", () => end(new AppError(503, "errors.service_unavailable")));
    client.on("ready", () =>
      client.exec(command, (error, stream) => {
        if (error) return end(new AppError(503, "errors.service_unavailable"));
        stream.end(body);
        stream.on("data", chunk => {
          output += chunk.toString();
          if (Buffer.byteLength(output) > outputLimit) end(new AppError(502, "errors.service_unavailable"));
        });
        stream.on("close", code => {
          try {
            const result = JSON.parse(output.trim());
            if (code || result.error)
              return end(
                new AppError(result.conflict ? 409 : 503, "errors.service_unavailable", {
                  reason: String(result.error || "host_failed").slice(0, 80)
                })
              );
            end(null, result);
          } catch {
            end(new AppError(502, "errors.service_unavailable"));
          }
        });
      })
    );
    client.connect({
      host: host.address,
      port: host.port,
      username: host.username,
      privateKey: secretCrypto.decrypt(host.keyEncrypted),
      readyTimeout: 10000,
      hostVerifier: key =>
        "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "") === host.fingerprint
    });
  });
}
module.exports = { list, create, update, run, normalize, ACTIONS };
