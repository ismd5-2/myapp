/**
 * Kho cấu hình động của hệ thống (collection `configs`).
 *
 * Toàn bộ cấu hình được nạp vào `globalThis.configs` (đóng băng) lúc khởi động và
 * sau mỗi lần ghi, để phần còn lại của ứng dụng đọc đồng bộ mà không phải truy vấn DB.
 *
 * Cấu hình "public" (`public: true`) được phát ra ngoài qua GET /api/system/config
 * cho khách chưa đăng nhập — vì vậy mọi key nhạy cảm đều bị chặn public (xem isSensitiveKey).
 */
const AppError = require("./appError");
const Config = require("../models/Config");
const cache = require("./cache");
const credentials = require("./credentialProviders");
const localeStore = require("./localeStore");
const { displaySetting } = require("./brand");

const CACHE_NAMESPACE = "config";
cache.configure(CACHE_NAMESPACE, { ttlMs: 0, maxEntries: 2 });

const ALLOWED_TYPES = ["string", "number", "boolean", "array", "object", "null"];

/**
 * Key chứa bí mật: không bao giờ được trả nguyên giá trị ra API quản trị,
 * và không bao giờ được đánh dấu public.
 * Ví dụ: smtp_password, telegram_bot_token, tmproxy_api_key, pusher_secret.
 */
const SENSITIVE_KEY_PATTERN = /(pass(word)?|secret|token|api[_-]?key|private[_-]?key|credential)/i;

function isSensitiveKey(key) {
  return key === "storage_active_target" || credentials.keys.has(key) || SENSITIVE_KEY_PATTERN.test(String(key || ""));
}

/**
 * Che giá trị bí mật trước khi trả về cho giao diện admin.
 * Giao diện chỉ cần biết "đã có giá trị hay chưa" (`hasValue`), không cần giá trị thật.
 */
function maskConfig(item) {
  if (!item || !isSensitiveKey(item.key)) return item;
  const hasValue = item.value !== null && item.value !== undefined && String(item.value) !== "";
  return { ...item, value: "", masked: true, hasValue };
}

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

const studioValues = new Map();
let loadGeneration = 0;
let publishedGeneration = 0;
async function load() {
  const generation = ++loadGeneration;
  const documents = await Config.find({}).lean();
  const imported = localeStore.importLegacy(documents);
  for (const item of imported) await Config.deleteOne({ _id: item._id, value: item.value });
  const configs = {};
  const studio = require("./studioSnapshots");
  const liveStudio = new Set();
  const opened = new Map();
  for (const item of documents) {
    if (localeStore.isLegacyKey(item.key)) continue;
    if (!/^(?:email_template_|document_template_)/.test(item.key) || !studio.isStored(item.value)) {
      configs[item.key] = displaySetting(item.key, item.value);
      continue;
    }
    liveStudio.add(item.key);
    try {
      const cached = studioValues.get(item.key);
      const bundle = item.value.bundle;
      const value = cached?.bundle === bundle ? cached.value : opened.get(bundle) || (await studio.open(item.value));
      opened.set(bundle, value);
      studioValues.set(item.key, { bundle, value });
      configs[item.key] = value;
    } catch (error) {
      require("./logger").warn("layout.studio_config_unavailable", { key: item.key, error });
      configs[item.key] = globalThis.configs?.[item.key] ?? null;
    }
  }
  for (const key of studioValues.keys()) if (!liveStudio.has(key)) studioValues.delete(key);
  const frozen = Object.freeze(configs);
  if (generation >= publishedGeneration) {
    publishedGeneration = generation;
    cache.set(CACHE_NAMESPACE, "all", frozen);
    require("./websiteRevisions").loaded(documents);
    globalThis.configs = frozen;
  }
  return frozen;
}

async function refresh() {
  return load();
}

function get(key, defaultValue = null) {
  const globalConfigs = globalThis.configs;
  const cached = cache.peek(CACHE_NAMESPACE, "all");
  if (globalConfigs && typeof globalConfigs === "object" && globalConfigs !== cached) {
    // Compatibility: legacy/test flows may temporarily replace globalThis.configs.
    // Mirror that replacement into Core Cache instead of serving a stale snapshot.
    cache.set(CACHE_NAMESPACE, "all", globalConfigs);
  }
  const configs = cache.get(CACHE_NAMESPACE, "all", globalConfigs);
  if (!configs || typeof configs !== "object") return defaultValue;
  const value = Object.prototype.hasOwnProperty.call(configs, key) ? configs[key] : defaultValue;
  return credentials.keys.has(key) ? credentials.decode(value) : value;
}

/**
 * Danh sách cấu hình công khai. Lọc thêm một lần nữa theo tên key (defense in depth):
 * kể cả khi một bản ghi nhạy cảm bị gắn nhầm public: true trong DB, nó vẫn không lọt ra ngoài.
 */
async function getPublic() {
  const items = await Config.find({ public: true }).select("key value type description -_id").sort({ key: 1 }).lean();
  return items
    .filter(item => !isSensitiveKey(item.key))
    .map(item => ({ ...item, value: displaySetting(item.key, item.value) }));
}

async function set(key, value, type = "string", description = "", isPublic = false) {
  const normalizedKey = normalizeKey(key);
  if (localeStore.isLegacyKey(normalizedKey)) throw new AppError(400, "languages.invalid");
  if (!normalizedKey) {
    throw new AppError(400, "config.key_required");
  }

  if (isPublic && isSensitiveKey(normalizedKey)) {
    throw new AppError(400, "config.sensitive_not_public");
  }

  const normalizedValue = credentials.keys.has(normalizedKey)
    ? credentials.encode(normalizeValue(value, type))
    : normalizeValue(value, type);
  if (normalizedKey === "maintenance" && normalizedValue !== true) await require("./recoveryDispatch").assertReleased();
  const config = await Config.findOneAndUpdate(
    { key: normalizedKey },
    { $set: { value: normalizedValue, type, description, public: Boolean(isPublic) }, $inc: { revision: 1 } },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true, runValidators: true }
  );
  await refresh();
  notifyCredentials([normalizedKey]);
  return config;
}

async function setMany(entries = [], tx = null) {
  const normalized = [];
  for (const item of entries) {
    const key = normalizeKey(item.key);
    if (localeStore.isLegacyKey(key)) throw new AppError(400, "languages.invalid");
    if (!key) throw new AppError(400, "config.key_required");
    const type = item.type || "string";
    if (item.public && isSensitiveKey(key)) throw new AppError(400, "config.sensitive_not_public");
    normalized.push({
      key,
      value: credentials.keys.has(key)
        ? credentials.encode(normalizeValue(item.value, type))
        : normalizeValue(item.value, type),
      type,
      description: item.description || "",
      public: Boolean(item.public)
    });
  }
  if (!normalized.length) return [];
  if (normalized.some(item => item.key === "maintenance" && item.value !== true))
    await require("./recoveryDispatch").assertReleased();
  await Config.bulkWrite(
    normalized.map(item => ({
      updateOne: {
        filter: { key: item.key },
        update: {
          $set: { value: item.value, type: item.type, description: item.description, public: item.public },
          $inc: { revision: 1 }
        },
        upsert: true
      }
    })),
    tx ? { session: tx.session } : {}
  );
  const publish = async () => {
    await refresh();
    notifyCredentials(normalized.map(item => item.key));
  };
  if (tx) {
    tx.afterCommit(publish);
    return;
  }
  await publish();
  return Config.find({ key: { $in: normalized.map(item => item.key) } }).lean();
}

async function remove(key) {
  if (normalizeKey(key) === "maintenance") await require("./recoveryDispatch").assertReleased();
  const result = await Config.deleteOne({ key: normalizeKey(key) });
  await refresh();
  notifyCredentials([normalizeKey(key)]);
  return result;
}

function notifyCredentials(keys) {
  if (keys.some(key => /^smtp_/.test(key))) require("./smtpHealth").configurationChanged();
  if (keys.some(key => credentials.keys.has(key) || /^(smtp_|backup_s3_|pusher_)/.test(key))) {
    // Lazy import avoids the config/realtime initialization cycle. Payload has no credential data.
    require("./realtime").emitLocalPermission("secrets.read", "admin:credentials", {});
  }
}

cache.registerRebuilder(CACHE_NAMESPACE, refresh, 10);
module.exports = {
  notifyCredentials,
  ALLOWED_TYPES,
  SENSITIVE_KEY_PATTERN,
  isSensitiveKey,
  maskConfig,
  load,
  refresh,
  get,
  getPublic,
  set,
  setMany,
  remove,
  normalizeValue
};
