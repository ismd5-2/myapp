"use strict";
const mongoose = require("mongoose");
const Profile = require("../models/AdminAssistantProfile");
const Settings = require("../models/AdminAssistantSettings");
const secretCrypto = require("./secretCrypto");
const transport = require("./adminAssistantTransport");
const audit = require("./audit");
const operationLock = require("./operationLock");
const AppError = require("./appError");
const knownSecrets = new Set();
const protocols = Object.freeze(["responses", "chat_completions", "anthropic", "gemini", "ollama"]);
const fields = [
  "name",
  "protocol",
  "jsonMode",
  "baseUrl",
  "model",
  "enabled",
  "editorAllowed",
  "network",
  "authMode",
  "timeoutSeconds",
  "maxOutputTokens",
  "maxRepairTokens",
  "temperature",
  "dailyRequests",
  "dailyTokens",
  "inputPrice",
  "outputPrice",
  "apiKey",
  "clearKey",
  "revision"
];
const defaults = {
  editorAllowed: false,
  jsonMode: "schema",
  timeoutSeconds: 60,
  maxOutputTokens: 2200,
  maxRepairTokens: 8192,
  temperature: null,
  dailyRequests: 100,
  dailyTokens: 0,
  inputPrice: null,
  outputPrice: null
};
function assertAdmin(req) {
  if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
}
const notify = () => require("./realtime").emitLocalAdmins("admin:assistant:profiles", {});
function remember(key) {
  if (key) {
    knownSecrets.delete(key);
    knownSecrets.add(key);
    while (knownSecrets.size > 256) knownSecrets.delete(knownSecrets.values().next().value);
  }
  return key;
}
function mask(value) {
  let text = String(value ?? "");
  for (const secret of knownSecrets) text = text.split(secret).join("[REDACTED]");
  return text;
}
function storedKey(value) {
  try {
    return {
      apiKey: remember(value ? secretCrypto.decrypt(value) : ""),
      keyError: false,
      hasStoredKey: Boolean(value)
    };
  } catch {
    return { apiKey: "", keyError: true, hasStoredKey: Boolean(value) };
  }
}
async function refreshSecrets() {
  if (mongoose.connection.readyState !== 1) return;
  const baseline = await Settings.findById("openai").select("+apiKey").lean();
  if (baseline?.apiKey) storedKey(baseline.apiKey);
  const rows = await Profile.find({}).select("+apiKey").limit(30).lean();
  for (const row of rows) if (row.apiKey) storedKey(row.apiKey);
}
async function legacy() {
  const row = await Settings.findById("openai").select("+apiKey").lean();
  const secret = row?.apiKey
    ? storedKey(row.apiKey)
    : { apiKey: remember(process.env.OPENAI_API_KEY || ""), keyError: false, hasStoredKey: false };
  const { apiKey } = secret;
  return {
    ...defaults,
    dailyRequests: 0,
    ...Object.fromEntries(
      Object.keys(defaults)
        .filter(key => row?.[key] !== undefined)
        .map(key => [key, row[key]])
    ),
    id: "legacy",
    name: "OpenAI",
    protocol: "responses",
    baseUrl: "https://api.openai.com/v1",
    model: row?.model || "gpt-6-astra",
    enabled: row?.enabled === true,
    authMode: "key",
    network: "public",
    ...secret,
    revision: row?.revision || 0,
    defaultProfile: row?.defaultProfile || "legacy",
    keySource: row?.apiKey ? "database" : apiKey ? "environment" : "none",
    capabilities: row?.capabilities || { chat: true, tools: true, json: true, stream: true, basis: "legacy_contract" }
  };
}
function publicProfile(profile) {
  const { apiKey, _id, __v, ...result } = profile;
  return {
    ...result,
    id: profile.id || String(_id),
    configured: profile.authMode === "none" || Boolean(apiKey),
    keySource: profile.keySource || (apiKey ? "database" : "none")
  };
}
async function read(value, original) {
  const baseline = original || (await legacy());
  const id = value || baseline.defaultProfile;
  if (id === "legacy") return baseline;
  if (!/^[a-f0-9]{24}$/.test(String(id))) {
    if (!value) return { ...baseline, enabled: false, disabledReason: "default_missing" };
    throw new AppError(404, "errors.not_found");
  }
  const row = await Profile.findById(id).select("+apiKey").lean();
  if (!row) {
    if (!value) return { ...baseline, enabled: false, disabledReason: "default_missing" };
    throw new AppError(404, "errors.not_found");
  }
  return { ...row, id: String(row._id), ...storedKey(row.apiKey) };
}
async function list(req) {
  assertAdmin(req);
  const baseline = await legacy();
  const rows = await Profile.find({}).select("+apiKey").sort({ createdAt: 1 }).limit(20).lean();
  const profiles = [publicProfile(baseline), ...rows.map(row => publicProfile({ ...row, ...storedKey(row.apiKey) }))];
  return {
    defaultProfile: baseline.defaultProfile,
    defaultMissing: !profiles.some(profile => profile.id === baseline.defaultProfile),
    protocols,
    profiles
  };
}
function validate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key)))
    throw new AppError(400, "admin_ai.invalid_settings");
  const result = { ...defaults, network: "public", authMode: "key", ...body };
  if (
    typeof result.name !== "string" ||
    !result.name.trim() ||
    result.name.length > 80 ||
    !protocols.includes(result.protocol) ||
    !["schema", "object", "prompt"].includes(result.jsonMode) ||
    typeof result.enabled !== "boolean" ||
    typeof result.editorAllowed !== "boolean" ||
    !["public", "trusted"].includes(result.network) ||
    !["key", "none"].includes(result.authMode) ||
    typeof result.model !== "string" ||
    !result.model.trim() ||
    result.model.length > 200 ||
    /[\x00-\x20\x7f]/.test(result.model)
  )
    throw new AppError(400, "admin_ai.invalid_settings");
  result.baseUrl = transport.validateUrl(result.baseUrl, result.network).href.replace(/\/+$/, "");
  if (/\/(?:responses|chat\/completions|messages|api\/chat)$/.test(result.baseUrl))
    throw new AppError(400, "admin_ai.base_url_only");
  for (const [key, min, max] of [
    ["timeoutSeconds", 5, 300],
    ["maxOutputTokens", 128, 16384],
    ["maxRepairTokens", 128, 16384],
    ["dailyRequests", 0, 10000],
    ["dailyTokens", 0, 100000000]
  ])
    if (!Number.isSafeInteger(result[key]) || result[key] < min || result[key] > max)
      throw new AppError(400, "admin_ai.invalid_settings");
  for (const [key, max] of [
    ["temperature", 2],
    ["inputPrice", 10000],
    ["outputPrice", 10000]
  ])
    if (
      result[key] !== null &&
      (typeof result[key] !== "number" || !Number.isFinite(result[key]) || result[key] < 0 || result[key] > max)
    )
      throw new AppError(400, "admin_ai.invalid_settings");
  if (
    result.apiKey !== undefined &&
    (typeof result.apiKey !== "string" || result.apiKey.length > 2048 || /[\x00-\x1f\x7f]/.test(result.apiKey))
  )
    throw new AppError(400, "admin_ai.invalid_settings");
  if (result.clearKey !== undefined && typeof result.clearKey !== "boolean")
    throw new AppError(400, "admin_ai.invalid_settings");
  result.name = result.name.trim();
  return result;
}
async function saveProfile(req, id, body, lease) {
  assertAdmin(req);
  const input = validate(body);
  const old = id ? await read(id) : null;
  if (old && (!Number.isSafeInteger(input.revision) || input.revision !== old.revision))
    throw new AppError(409, "admin_ai.profile_conflict");
  if (!old && (await Profile.countDocuments()) >= 20) throw new AppError(409, "admin_ai.profile_limit");
  const changedDestination =
    old &&
    (old.baseUrl !== input.baseUrl ||
      old.protocol !== input.protocol ||
      old.authMode !== input.authMode ||
      old.network !== input.network);
  if (
    changedDestination &&
    (old.apiKey || old.hasStoredKey) &&
    input.authMode === "key" &&
    !input.apiKey?.trim() &&
    !input.clearKey
  )
    throw new AppError(400, "admin_ai.reenter_key");
  if (
    id === "legacy" &&
    (input.baseUrl !== "https://api.openai.com/v1" ||
      input.protocol !== "responses" ||
      input.authMode !== "key" ||
      input.network !== "public")
  )
    throw new AppError(400, "admin_ai.legacy_endpoint");
  const { apiKey, clearKey, revision, ...update } = input;
  if (clearKey || input.authMode === "none") update.apiKey = "";
  else if (apiKey?.trim()) update.apiKey = secretCrypto.encrypt(remember(apiKey.trim()));
  const changedModel =
    !old || changedDestination || old.model !== input.model || old.jsonMode !== input.jsonMode || "apiKey" in update;
  if (changedModel) update.capabilities = {};
  const logged = await audit.record(req, {
    action: "admin_ai.profile_save",
    resource: "admin-assistant",
    target: id || "new",
    metadata: {
      protocol: input.protocol,
      editorAllowed: input.editorAllowed,
      host: new URL(input.baseUrl).host,
      keyChanged: "apiKey" in update
    }
  });
  if (!logged) throw new AppError(503, "admin_ai.audit_unavailable");
  lease.assert();
  let row;
  if (id === "legacy") {
    for (const key of ["name", "protocol", "baseUrl", "network", "authMode"]) delete update[key];
    row = await Settings.findOneAndUpdate(
      {
        _id: "openai",
        ...(revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision })
      },
      { $set: update, $inc: { revision: 1 } },
      { returnDocument: "after", upsert: !(await Settings.exists({ _id: "openai" })), runValidators: true }
    );
  } else if (id)
    row = await Profile.findOneAndUpdate(
      { _id: id, revision },
      { $set: update, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true }
    );
  else row = await Profile.create(update);
  if (!row) throw new AppError(409, "admin_ai.profile_conflict");
  notify();
  return publicProfile(await read(id || String(row._id)));
}
async function selectProfile(req, id, lease) {
  assertAdmin(req);
  const profile = await read(id);
  if (!profile.enabled) throw new AppError(409, "admin_ai.not_configured");
  if (
    !(await audit.record(req, {
      action: "admin_ai.profile_default",
      resource: "admin-assistant",
      target: id,
      metadata: {}
    }))
  )
    throw new AppError(503, "admin_ai.audit_unavailable");
  lease.assert();
  await Settings.findByIdAndUpdate("openai", { $set: { defaultProfile: id } }, { upsert: true });
  notify();
  return list(req);
}
async function removeProfile(req, id, revision, lease) {
  assertAdmin(req);
  const baseline = await legacy();
  if (id === "legacy" || baseline.defaultProfile === id) throw new AppError(409, "admin_ai.profile_in_use");
  if (!Number.isSafeInteger(revision)) throw new AppError(400, "admin_ai.invalid_settings");
  if (
    !(await audit.record(req, {
      action: "admin_ai.profile_delete",
      resource: "admin-assistant",
      target: id,
      metadata: {}
    }))
  )
    throw new AppError(503, "admin_ai.audit_unavailable");
  lease.assert();
  const row = await Profile.deleteOne({ _id: (await read(id)).id, revision });
  if (!row.deletedCount) throw new AppError(409, "admin_ai.profile_conflict");
  notify();
  return { removed: true };
}
async function mutate(req, work) {
  assertAdmin(req);
  try {
    return await operationLock.run("assistant_profiles", work, { key: "assistant-profiles" });
  } catch (error) {
    if (error.i18nKey === "admin.backup_busy") throw new AppError(409, "admin_ai.profile_conflict");
    throw error;
  }
}
const save = (req, id, body) => mutate(req, lease => saveProfile(req, id, body, lease));
const select = (req, id) => mutate(req, lease => selectProfile(req, id, lease));
const remove = (req, id, revision) => mutate(req, lease => removeProfile(req, id, revision, lease));
module.exports = {
  legacy,
  read,
  list,
  validate,
  save,
  select,
  remove,
  publicProfile,
  protocols,
  assertAdmin,
  mask,
  remember,
  refreshSecrets
};
