/** Personal Notes v2: per-user multi-note storage with optional password encryption. */
const crypto = require("node:crypto");

const INDEX_KEY = "index";
const NOTE_PREFIX = "note_";
const MAX_NOTES = 40;
const MAX_TITLE = 120;
const MAX_BODY = 20000;
const MAX_PASSWORD = 128;
const MAX_IMAGE_CHARS = 96 * 1024;

function now() {
  return new Date().toISOString();
}

function noteId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) throw new Error("INVALID_NOTE");
  return value;
}

function noteKey(id) {
  return NOTE_PREFIX + noteId(id);
}

function text(value, max, code, allowEmpty = true) {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) throw new Error(code);
  return value;
}

function password(value, required = false) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new Error("PASSWORD_REQUIRED");
    return "";
  }
  if (typeof value !== "string" || value.length < 4 || value.length > MAX_PASSWORD) throw new Error("INVALID_PASSWORD");
  return value;
}

function image(value) {
  if (value === undefined || value === null || value === "") return "";
  if (
    typeof value !== "string" ||
    value.length > MAX_IMAGE_CHARS ||
    !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    throw new Error("INVALID_IMAGE");
  return value;
}

function encrypt(payload, pass) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return {
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64")
  };
}

function decrypt(secret, pass) {
  password(pass, true);
  try {
    const salt = Buffer.from(secret.salt, "base64");
    const iv = Buffer.from(secret.iv, "base64");
    const tag = Buffer.from(secret.tag, "base64");
    const encrypted = Buffer.from(secret.data, "base64");
    const key = crypto.scryptSync(pass, salt, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
  } catch {
    throw new Error("PASSWORD_INVALID");
  }
}

function cleanIndex(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(item => item && typeof item === "object" && /^[a-f0-9]{32}$/.test(item.id || ""))
    .slice(0, MAX_NOTES)
    .map(item => ({
      id: item.id,
      title: typeof item.title === "string" ? item.title.slice(0, MAX_TITLE) : "",
      locked: item.locked === true,
      hasImage: item.hasImage === true,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : now(),
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now()
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function loadIndex(api, heading) {
  const stored = await api.data.get(INDEX_KEY);
  if (Array.isArray(stored)) return cleanIndex(stored);

  // Migrate the v1 single-note key without dropping the user's existing text.
  const legacy = await api.data.get("note");
  if (typeof legacy === "string" && legacy.length) {
    const id = crypto.randomUUID().replace(/-/g, "");
    const timestamp = now();
    const title = String(heading || "Ghi chú cũ").slice(0, MAX_TITLE) || "Ghi chú cũ";
    const record = {
      id,
      title,
      locked: false,
      body: legacy.slice(0, MAX_BODY),
      image: "",
      createdAt: timestamp,
      updatedAt: timestamp
    };
    const index = [{ id, title, locked: false, hasImage: false, createdAt: timestamp, updatedAt: timestamp }];
    await api.data.set(noteKey(id), record);
    await api.data.set(INDEX_KEY, index);
    await api.data.remove("note");
    return index;
  }

  await api.data.set(INDEX_KEY, []);
  return [];
}

async function getRecord(api, id) {
  const record = await api.data.get(noteKey(id));
  if (!record || typeof record !== "object") throw new Error("NOTE_NOT_FOUND");
  return record;
}

function payload(record, pass) {
  if (!record.locked) return { body: record.body || "", image: record.image || "" };
  const value = decrypt(record.secret || {}, pass);
  return { body: String(value.body || ""), image: String(value.image || "") };
}

function meta(record) {
  return {
    id: record.id,
    title: record.title,
    locked: record.locked === true,
    hasImage: record.locked ? record.hasImage === true : Boolean(record.image),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

async function save(request, api) {
  const body = request.body || {};
  const index = await loadIndex(api, request.settings.heading);
  const title = text(body.title, MAX_TITLE, "INVALID_TITLE", false).trim();
  const noteBody = text(body.text ?? "", MAX_BODY, "INVALID_TEXT");
  const noteImage = image(body.image ?? "");
  const timestamp = now();
  const existingId = body.id ? noteId(body.id) : "";
  let existing = null;
  let createdAt = timestamp;
  let currentPassword = "";

  if (existingId) {
    existing = await getRecord(api, existingId);
    createdAt = existing.createdAt || timestamp;
    if (existing.locked) {
      currentPassword = password(body.currentPassword, true);
      decrypt(existing.secret || {}, currentPassword);
    }
  } else if (index.length >= MAX_NOTES) {
    throw new Error("NOTE_LIMIT");
  }

  const mode = ["keep", "set", "remove"].includes(body.passwordMode) ? body.passwordMode : "keep";
  const newPassword = mode === "set" ? password(body.newPassword, true) : "";
  const id = existingId || crypto.randomUUID().replace(/-/g, "");
  const base = { id, title, createdAt, updatedAt: timestamp };
  let record;

  if (mode === "set") {
    record = {
      ...base,
      locked: true,
      hasImage: Boolean(noteImage),
      secret: encrypt({ body: noteBody, image: noteImage }, newPassword)
    };
  } else if (existing?.locked && mode === "keep") {
    record = {
      ...base,
      locked: true,
      hasImage: Boolean(noteImage),
      secret: encrypt({ body: noteBody, image: noteImage }, currentPassword)
    };
  } else {
    record = { ...base, locked: false, body: noteBody, image: noteImage };
  }

  await api.data.set(noteKey(id), record);
  const nextIndex = [meta(record), ...index.filter(item => item.id !== id)]
    .slice(0, MAX_NOTES)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  await api.data.set(INDEX_KEY, nextIndex);
  return meta(record);
}

async function remove(request, api) {
  const id = noteId(request.body.id);
  const record = await getRecord(api, id);
  if (record.locked) decrypt(record.secret || {}, request.body.password);
  const index = await loadIndex(api, request.settings.heading);
  await api.data.set(
    INDEX_KEY,
    index.filter(item => item.id !== id)
  );
  await api.data.remove(noteKey(id));
  return { id, deleted: true };
}

const USER_ERRORS = new Set([
  "INVALID_NOTE",
  "NOTE_NOT_FOUND",
  "INVALID_TITLE",
  "INVALID_TEXT",
  "INVALID_PASSWORD",
  "PASSWORD_REQUIRED",
  "PASSWORD_INVALID",
  "INVALID_IMAGE",
  "NOTE_LIMIT",
  "UNSUPPORTED_ACTION"
]);

async function handle(request, api) {
  const action = request.body?.action;

  if (action === "list") {
    return { heading: request.settings.heading, notes: await loadIndex(api, request.settings.heading) };
  }

  if (action === "get") {
    const record = await getRecord(api, noteId(request.body.id));
    return { ...meta(record), ...payload(record, request.body.password) };
  }

  if (action === "save") return save(request, api);
  if (action === "delete") return remove(request, api);

  throw new Error("UNSUPPORTED_ACTION");
}

exports.handle = async (request, api) => {
  try {
    return await handle(request, api);
  } catch (error) {
    if (USER_ERRORS.has(error.message)) return { error: error.message };
    throw error;
  }
};
