const AppError = require("./appError");
const Config = require("../models/Config");

const ALLOWED_TYPES = ["string", "number", "boolean", "array", "object", "null"];

function normalizeKey(key) {
  return String(key || "").trim();
}

function normalizeValue(value, type) {
  if (!ALLOWED_TYPES.includes(type)) {
    throw new AppError(400, "config.invalid_type");
  }

  if (type === "null") return null;
  if (type === "string") return value == null ? "" : String(value);

  if (type === "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new AppError(400, "config.number_required");
    }
    return number;
  }

  if (type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === 1 || value === "1") return true;
    if (value === "false" || value === 0 || value === "0") return false;
    throw new AppError(400, "config.boolean_required");
  }

  if (type === "array") {
    if (Array.isArray(value)) return value;
    throw new AppError(400, "config.array_required");
  }

  if (type === "object") {
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    throw new AppError(400, "config.object_required");
  }

  return value;
}

async function load() {
  const documents = await Config.find({}).lean();
  const configs = {};
  for (const item of documents) configs[item.key] = item.value;
  globalThis.configs = Object.freeze(configs);
  return configs;
}

async function refresh() { return load(); }

function get(key, defaultValue = null) {
  if (!globalThis.configs || typeof globalThis.configs !== "object") return defaultValue;
  return Object.prototype.hasOwnProperty.call(globalThis.configs, key)
    ? globalThis.configs[key]
    : defaultValue;
}

function getPublic() {
  return Config.find({ public: true })
    .select("key value type description -_id")
    .sort({ key: 1 })
    .lean();
}

async function set(key, value, type = "string", description = "", isPublic = false) {
  const normalizedKey = normalizeKey(key);
  if (!normalizedKey) {
    throw new AppError(400, "config.key_required");
  }

  const normalizedValue = normalizeValue(value, type);
  const config = await Config.findOneAndUpdate(
    { key: normalizedKey },
    { $set: { value: normalizedValue, type, description, public: Boolean(isPublic) } },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
  );
  await refresh();
  return config;
}

async function setMany(entries = []) {
  const normalized = [];
  for (const item of entries) {
    const key = normalizeKey(item.key);
    if (!key) throw new AppError(400, "config.key_required");
    const type = item.type || "string";
    normalized.push({
      key,
      value: normalizeValue(item.value, type),
      type,
      description: item.description || "",
      public: Boolean(item.public)
    });
  }
  if (!normalized.length) return [];
  await Config.bulkWrite(normalized.map(item => ({
    updateOne: {
      filter: { key: item.key },
      update: { $set: { value: item.value, type: item.type, description: item.description, public: item.public } },
      upsert: true
    }
  })));
  await refresh();
  return Config.find({ key: { $in: normalized.map(item => item.key) } }).lean();
}

async function remove(key) {
  const result = await Config.deleteOne({ key: normalizeKey(key) });
  await refresh();
  return result;
}

module.exports = {
  ALLOWED_TYPES,
  load,
  refresh,
  get,
  getPublic,
  set,
  setMany,
  remove,
  normalizeValue
};
