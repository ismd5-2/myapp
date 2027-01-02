const crypto = require("crypto");
const Config = require("../models/Config");
const CredentialCheck = require("../models/CredentialCheck");
const PushConfig = require("../models/PushConfig");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const config = require("./config");
const providers = require("./credentialProviders");
const permissions = require("./permissionEngine");
const email = require("./email");
const audit = require("./audit");
const realtime = require("./realtime");
const AppError = require("./appError");
const operationLock = require("./operationLock");

const contexts = {
  smtp_password: ["smtp_host", "smtp_port", "smtp_username", "smtp_secure", "smtp_from_email", "smtp_from"],
  backup_s3_access_key: ["backup_s3_secret_key", "backup_s3_endpoint", "backup_s3_bucket", "backup_s3_region"],
  backup_s3_secret_key: ["backup_s3_access_key", "backup_s3_endpoint", "backup_s3_bucket", "backup_s3_region"],
  pusher_secret: ["pusher_app_id", "pusher_key", "pusher_cluster"]
};
const contextEnvs = {
  smtp_password: ["SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_FROM_EMAIL", "SMTP_FROM"],
  backup_s3_access_key: ["BACKUP_S3_SECRET_KEY", "BACKUP_S3_ENDPOINT", "BACKUP_S3_BUCKET", "BACKUP_S3_REGION"],
  backup_s3_secret_key: ["BACKUP_S3_ACCESS_KEY", "BACKUP_S3_ENDPOINT", "BACKUP_S3_BUCKET", "BACKUP_S3_REGION"],
  pusher_secret: ["PUSHER_APP_ID", "PUSHER_KEY", "PUSHER_CLUSTER"]
};
// Opaque revision tokens, never a public hash of a low-entropy legacy password.
const bootKey = crypto.randomBytes(32);
function revision(value) {
  return crypto
    .createHmac("sha256", process.env.TOTP_ENCRYPTION_KEY || process.env.JWT_SECRET || bootKey)
    .update(JSON.stringify(value))
    .digest("hex");
}
function requireGrant(req, grant) {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
function provider(id) {
  const item = providers.PROVIDERS.find(item => item.id === id);
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}
async function snapshots() {
  const ids = [...new Set([...providers.keys, ...Object.values(contexts).flat()])];
  const documents = await Config.find({ key: { $in: [...ids, "storage_active_target"] } }).lean();
  const byKey = new Map(documents.map(item => [item.key, item]));
  return providers.PROVIDERS.map(item => {
    const active = byKey.get("storage_active_target");
    const field = { storage_s3_access_key: "accessKey", storage_s3_secret_key: "secretKey" }[item.id];
    const managedTarget = Boolean(active && field);
    const doc = managedTarget ? { ...active, value: active.value[field] } : byKey.get(item.id);
    const raw = doc ? doc.value : (item.env ? process.env[item.env] : "") || "";
    const dependencies = (contexts[item.id] || []).map(key => [key, byKey.get(key)?.value, byKey.get(key)?.updatedAt]);
    const envs = (contextEnvs[item.id] || []).map(key => [key, process.env[key]]);
    return { item, doc, raw, managedTarget, version: revision([item.id, raw, doc?.updatedAt, dependencies, envs]) };
  });
}
function safe(snapshot, check, canOperate) {
  const { item, doc, raw, version } = snapshot;
  const configured = raw !== null && raw !== undefined && String(raw) !== "";
  const source = doc ? "config" : configured ? "environment" : "missing";
  const storage = !configured
    ? "missing"
    : source === "environment"
      ? "environment"
      : /^v[12]\./.test(String(raw))
        ? "encrypted"
        : "legacy";
  const current = check?.fingerprint === version;
  return {
    id: item.id,
    provider: item.provider,
    module: item.module,
    label: item.label,
    configured,
    mask: configured ? "••••••••" : "—",
    source,
    storage,
    updatedAt: doc?.updatedAt || null,
    editable: !snapshot.managedTarget && canOperate,
    canProtect: !snapshot.managedTarget && canOperate && storage === "legacy",
    canValidate: canOperate && configured,
    version,
    validationMode: item.mode,
    validation: {
      status: check ? (current ? check.status : "stale") : "unverified",
      checkedAt: current ? check.checkedAt : null
    }
  };
}
const scopes = {
  configured: item => item.configured,
  missing: item => !item.configured,
  legacy: item => item.storage === "legacy",
  needsCheck: item => item.configured && ["unverified", "stale", "invalid"].includes(item.validation.status)
};
async function list(req, query = {}) {
  requireGrant(req, "secrets.read");
  const { scope = "", storage = "", validation = "" } = query;
  if (
    (scope !== "" && !Object.keys(scopes).includes(scope)) ||
    !["", "encrypted", "environment", "legacy", "missing"].includes(storage) ||
    !["", "valid", "invalid", "stale", "unverified", "managed"].includes(validation)
  )
    throw new AppError(400, "errors.validation");
  const [all, checks, push, webhook] = await Promise.all([
    snapshots(),
    CredentialCheck.find({}).select("+fingerprint").lean(),
    PushConfig.findById("webpush").select("updatedAt").lean(),
    WebhookEndpoint.aggregate([{ $group: { _id: null, count: { $sum: 1 }, updatedAt: { $max: "$updatedAt" } } }])
  ]);
  const byId = new Map(checks.map(item => [item._id, item]));
  const encryptionReady = providers.encryptionReady();
  const canOperate = permissions.can(req.user, "secrets.write") && encryptionReady;
  let items = all.map(snapshot => safe(snapshot, byId.get(snapshot.item.id), canOperate));
  for (const [id, label, env] of [
    ["env.jwt", "JWT signing key", "JWT_SECRET"],
    ["env.encryption", "Credential / TOTP encryption key", "TOTP_ENCRYPTION_KEY"],
    ["env.backup", "Backup encryption key override", "BACKUP_ENCRYPTION_KEY"],
    ["env.mongo", "MongoDB connection", "MONGO_URI"]
  ]) {
    const configured = Boolean(process.env[env]);
    items.push({
      id,
      provider: "Server",
      module: "runtime",
      label,
      configured,
      mask: configured ? "••••••••" : "—",
      source: "environment",
      storage: configured ? "environment" : "missing",
      updatedAt: null,
      editable: false,
      canValidate: false,
      validationMode: "managed",
      validation: { status: "managed", checkedAt: null }
    });
  }
  for (const [id, label, module, configured, updatedAt] of [
    ["managed.push", "VAPID private key", "notifications", Boolean(push), push?.updatedAt],
    ["managed.webhooks", "Webhook signing keys", "webhooks", Boolean(webhook[0]?.count), webhook[0]?.updatedAt]
  ])
    items.push({
      id,
      provider: module === "webhooks" ? "Webhooks" : "Web Push",
      module,
      label,
      configured,
      mask: configured ? "••••••••" : "—",
      source: "module",
      storage: configured ? "encrypted" : "missing",
      updatedAt: updatedAt || null,
      editable: false,
      canValidate: false,
      validationMode: "managed",
      validation: { status: "managed", checkedAt: null }
    });
  const fold = value => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  const search = fold(
    String(query.search || "")
      .trim()
      .slice(0, 100)
  );
  const matchesSearch = item => {
    const fields = [item.id, item.provider, item.module, item.label];
    if (req.t)
      fields.push(
        req.t("frontend.credentials.modules." + item.module),
        req.t("frontend.credentials.labels." + item.id.replaceAll(".", "_"))
      );
    return fields.some(value => fold(value).includes(search));
  };
  const group = String(query.provider || "");
  const availableProviders = [...new Set(items.map(item => item.provider))];
  const summary = { total: items.length };
  for (const [key, matches] of Object.entries(scopes)) summary[key] = items.filter(matches).length;
  items = items.filter(
    item =>
      (!scope || scopes[scope](item)) &&
      (!storage || item.storage === storage) &&
      (!validation || item.validation.status === validation) &&
      (!group || item.provider === group) &&
      (!search || matchesSearch(item))
  );
  const total = items.length;
  const page = Math.max(1, Math.min(10000, Math.floor(Number(query.page) || 1)));
  const limit = require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 10 });
  return {
    items: items.slice((page - 1) * limit, page * limit),
    total,
    page,
    limit,
    summary,
    providers: availableProviders,
    encryptionReady
  };
}
async function snapshot(id, expectedVersion) {
  provider(id);
  if (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion))
    throw new AppError(400, "errors.validation");
  const current = (await snapshots()).find(value => value.item.id === id);
  if (current.version !== expectedVersion) throw new AppError(409, "credentials.changed");
  return current;
}
function validateValue(id, value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 1000 ||
    /[\x00\r\n]/.test(value) ||
    /^v[12]\./.test(value)
  )
    throw new AppError(400, "errors.validation");
  if (id !== "smtp_password" && /\s/.test(value)) throw new AppError(400, "errors.validation");
  if (id === "telegram_bot_token" && !/^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/.test(value))
    throw new AppError(400, "errors.validation");
  return value;
}
async function persist(req, current, value, action) {
  if (current.managedTarget) throw new AppError(409, "storage.credentials_managed");
  if (current.item.id === "telegram_bot_token") await require("./telegramBot/ownership").reserve("login", value);
  const encrypted = providers.encode(value);
  const filter = current.doc
    ? { _id: current.doc._id, value: current.doc.value, updatedAt: current.doc.updatedAt }
    : { key: current.item.id, _id: { $exists: false } };
  try {
    if (current.doc) {
      const result = await Config.updateOne(filter, { $set: { value: encrypted, type: "string", public: false } });
      if (result.matchedCount !== 1) throw new AppError(409, "credentials.changed");
    } else {
      // Unique Config.key rejects races; never upsert over a newer credential.
      await Config.create({ key: current.item.id, value: encrypted, type: "string", public: false });
    }
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "credentials.changed");
    throw error;
  }
  await config.refresh();
  await audit.record(req, {
    action,
    resource: "credential",
    target: current.item.id,
    metadata: { provider: current.item.provider, storage: "encrypted" }
  });
  realtime.emitLocalPermission("secrets.read", "admin:credentials", {});
  return { updated: true };
}
async function storageCredential(id, work) {
  if (!["storage_s3_access_key", "storage_s3_secret_key"].includes(id)) return work();
  return operationLock.run(
    "storage-credential",
    async () => {
      await config.load();
      await require("./storageLifecycle").assertNoTransition();
      return work();
    },
    { key: "storage" }
  );
}
async function update(req, id, input = {}) {
  requireGrant(req, "secrets.write");
  const value = validateValue(id, input.value);
  return storageCredential(id, async () => persist(req, await snapshot(id, input.version), value, "credential.update"));
}
async function protect(req, id, input = {}) {
  requireGrant(req, "secrets.write");
  return storageCredential(id, async () => {
    const current = await snapshot(id, input.version);
    if (!current.doc || !current.raw || /^v[12]\./.test(String(current.raw)))
      throw new AppError(409, "errors.validation");
    return persist(req, current, providers.decode(current.raw), "credential.protect");
  });
}
async function providerJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Provider rejected credential");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16384) throw new Error("Provider response too large");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function checkProvider(current) {
  const value = providers.decode(current.raw);
  validateValue(current.item.id, value);
  if (current.item.id === "smtp_password") {
    await email.verify({ timeoutMs: 5000 });
  } else if (current.item.id === "security_cloudflare_api_token") {
    const data = await providerJson("https://api.cloudflare.com/client/v4/user/tokens/verify", {
      headers: { authorization: "Bearer " + value }
    });
    if (data.success !== true || data.result?.status !== "active") throw new Error("Invalid token");
  } else if (current.item.id === "telegram_bot_token") {
    const data = await providerJson("https://api.telegram.org/bot" + value + "/getMe");
    if (data.ok !== true || data.result?.is_bot !== true) throw new Error("Invalid token");
  }
  // Local checks establish readability / format only, never remote connectivity.
}
async function validate(req, id, input = {}) {
  requireGrant(req, "secrets.write");
  const current = await snapshot(id, input.version);
  if (!current.raw) throw new AppError(400, "errors.validation");
  // Sync cache from DB for SMTP; plaintext is never persisted in metadata/errors.
  await config.refresh();
  let status = "valid";
  try {
    await checkProvider(current);
  } catch {
    status = "invalid";
  }
  await snapshot(id, current.version); // Rotation/config edits during a provider request invalidate its result.
  const checkedAt = new Date();
  await CredentialCheck.findByIdAndUpdate(
    id,
    { $set: { fingerprint: current.version, status, mode: current.item.mode, checkedAt } },
    { upsert: true, runValidators: true }
  );
  await audit.record(req, {
    action: "credential.validate",
    resource: "credential",
    target: id,
    metadata: { provider: current.item.provider, status, mode: current.item.mode }
  });
  realtime.emitLocalPermission("secrets.read", "admin:credentials", {});
  return { status, mode: current.item.mode, checkedAt };
}
module.exports = { list, update, protect, validate };
