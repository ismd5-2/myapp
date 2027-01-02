"use strict";
const crypto = require("node:crypto");
const { utils } = require("ssh2");
const PLANS = {
  add: [
    ["preflight", 5],
    ["cluster", 10],
    ["bootstrap", 15],
    ["artifact", 20],
    ["network", 10],
    ["configure", 10],
    ["deploy", 10],
    ["verify", 10],
    ["join", 10]
  ],
  rebuild: [
    ["preflight", 5],
    ["bootstrap", 5],
    ["artifact", 20],
    ["network", 10],
    ["drain", 10],
    ["configure", 10],
    ["deploy", 15],
    ["verify", 15],
    ["join", 10]
  ],
  remove: [
    ["preflight", 5],
    ["artifact", 10],
    ["drain", 15],
    ["leave", 15],
    ["data", 20],
    ["cleanup", 20],
    ["revoke", 15]
  ],
  inspect: [
    ["connection", 20],
    ["inventory", 30],
    ["dependencies", 30],
    ["routing", 20]
  ],
  drain: [
    ["preflight", 20],
    ["drain", 80]
  ],
  resume: [
    ["preflight", 5],
    ["bootstrap", 5],
    ["artifact", 20],
    ["network", 10],
    ["drain", 10],
    ["configure", 10],
    ["deploy", 15],
    ["verify", 15],
    ["join", 10]
  ],
  rollout: [
    ["preflight", 5],
    ["artifact", 15],
    ["members", 70],
    ["verify", 10]
  ]
};
const terminal = new Set(["succeeded", "failed", "cancelled"]);
const id = value => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const invalid = (code, i18nKey = "errors.validation") =>
  Object.assign(new Error(code), { code, statusCode: 400, i18nKey });
const fingerprint = value => typeof value === "string" && /^SHA256:[a-zA-Z0-9+/]{43}$/.test(value);
function plan(action) {
  if (!PLANS[action]) throw invalid("invalid_action");
  return PLANS[action].map(([id, weight]) => ({ id, weight, state: "pending" }));
}
function executionSteps(action, steps) {
  const ordered = [...steps];
  if (
    action === "remove" &&
    !ordered.some(x => x.id === "artifact") &&
    ordered.some(x => ["drain", "data", "cleanup"].includes(x.id) && x.state !== "done")
  ) {
    const position = ordered.findIndex(x => x.id === "preflight");
    ordered.splice(position + 1, 0, { id: "artifact", weight: 10, state: "pending" });
    for (const step of ordered) {
      if (step.id === "drain") step.weight = 15;
      if (step.id === "cleanup") step.weight = 20;
    }
  }
  if (["add", "rebuild", "resume"].includes(action)) {
    const artifact = ordered.findIndex(x => x.id === "artifact"),
      network = ordered.findIndex(x => x.id === "network");
    if (network >= 0 && artifact > network) ordered.splice(network, 0, ordered.splice(artifact, 1)[0]);
  }
  return ordered;
}
function progress(steps) {
  return Math.min(
    99,
    steps.reduce((sum, step) => sum + (step.state === "done" ? step.weight : 0), 0)
  );
}
const TUNNEL_LISTENERS = ["mongo", "redis", "storage"];
function tunnelReady(listeners) {
  return TUNNEL_LISTENERS.every(name => listeners?.[name] === true);
}
function redact(value, secrets = []) {
  let text = String(value ?? "")
    .replace(/-----BEGIN[\s\S]*?-----END[^\n]*-----/g, "[REDACTED]")
    .replace(/((?:authorization|set-cookie|cookie)\s*[:=])[^\r\n]*/gi, "$1 [REDACTED]")
    .replace(/(?:mongodb(?:\+srv)?|redis|https?):\/\/[^\s@/]+:[^\s@/]+@/gi, "[REDACTED]@")
    .replace(
      /((?:password|passphrase|token|secret|authorization|cookie|private[_-]?key)\s*[:=]\s*)[^\s,;]+/gi,
      "$1[REDACTED]"
    );
  for (const secret of secrets.filter(x => typeof x === "string" && x.length >= 4).sort((a, b) => b.length - a.length))
    text = text.split(secret).join("[REDACTED]");
  return text.slice(-4096);
}
function connection(input) {
  const address = String(input?.address || "").trim(),
    port = Number(input?.port ?? 22),
    username = String(input?.username || "root");
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(address) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^[a-z_][a-z0-9_-]{0,31}$/.test(username)
  )
    throw invalid("invalid_connection", "vps.errors.invalid_connection");
  if (!fingerprint(input?.fingerprint)) throw invalid("invalid_connection", "vps.errors.invalid_fingerprint");
  return { address, port, username, fingerprint: input.fingerprint };
}
function credential(input) {
  const password = typeof input?.password === "string" ? input.password : "",
    privateKey = typeof input?.privateKey === "string" ? input.privateKey : "",
    passphrase = typeof input?.passphrase === "string" ? input.passphrase : "",
    sudoPassword = typeof input?.sudoPassword === "string" ? input.sudoPassword : "";
  if (
    (!password && !privateKey) ||
    (password && privateKey) ||
    Buffer.byteLength(password + privateKey + passphrase + sudoPassword) > 65536
  )
    throw invalid("bootstrap_credential_required", "vps.errors.bootstrap_credential_required");
  if (privateKey) {
    const parsed = utils.parseKey(privateKey, passphrase || undefined);
    const key = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!key?.isPrivateKey?.()) throw invalid("invalid_private_key", "vps.errors.invalid_private_key");
  }
  return {
    ...(password ? { password } : { privateKey, ...(passphrase ? { passphrase } : {}) }),
    ...(sudoPassword ? { sudoPassword } : {})
  };
}
function requestKey(actor, action, key) {
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw invalid("idempotency_key_required");
  return crypto
    .createHash("sha256")
    .update(String(actor) + ":" + action + ":" + key)
    .digest("hex");
}
function eta(operation, history = [], now = Date.now()) {
  const comparable = history
    .filter(x => x.action === operation.action && x.state === "succeeded" && x.startedAt && x.finishedAt)
    .map(x => new Date(x.finishedAt) - new Date(x.startedAt))
    .filter(x => x > 0)
    .sort((a, b) => a - b);
  const elapsedMs = operation.startedAt ? Math.max(0, now - new Date(operation.startedAt)) : 0;
  if (comparable.length < 3 || operation.state !== "running")
    return { elapsedMs, remainingMs: null, basis: "insufficient_history" };
  return {
    elapsedMs,
    remainingMs: {
      low: Math.max(0, comparable[Math.floor((comparable.length - 1) * 0.25)] - elapsedMs),
      high: Math.max(0, comparable[Math.ceil((comparable.length - 1) * 0.9)] - elapsedMs)
    },
    basis: "same_action_observed_duration",
    samples: comparable.length
  };
}
module.exports = {
  plan,
  executionSteps,
  progress,
  tunnelReady,
  redact,
  connection,
  credential,
  requestKey,
  eta,
  terminal,
  id,
  sha,
  fingerprint
};
