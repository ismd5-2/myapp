/** Personal Notes v2.2: encrypted notes, ten images and configurable public sharing. */
const crypto = require("node:crypto");

const INDEX_KEY = "index";
const NOTE_PREFIX = "note_";
const MAX_NOTES = globalThis.addonLimits?.notes === 0 ? Infinity : (globalThis.addonLimits?.notes ?? 40);
const MAX_TITLE =
  globalThis.addonLimits?.noteTitleChars === 0 ? Infinity : (globalThis.addonLimits?.noteTitleChars ?? 120);
const MAX_BODY =
  globalThis.addonLimits?.noteBodyChars === 0 ? Infinity : (globalThis.addonLimits?.noteBodyChars ?? 10000);
const MAX_PASSWORD = 128;
const MAX_IMAGES = globalThis.addonLimits?.noteImages === 0 ? Infinity : (globalThis.addonLimits?.noteImages ?? 10);
const MAX_IMAGE_CHARS =
  globalThis.addonLimits?.noteImageChars === 0 ? Infinity : (globalThis.addonLimits?.noteImageChars ?? 81920);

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
  if (
    typeof value !== "string" ||
    value.length > MAX_IMAGE_CHARS ||
    !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    throw new Error("INVALID_IMAGE");
  return value;
}

function images(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_IMAGES) throw new Error("IMAGE_LIMIT");
  return value.map(image);
}

function shareSlug(value) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(value)) throw new Error("INVALID_SHARE_SLUG");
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

function normalizeImages(value) {
  if (Array.isArray(value?.images)) return images(value.images);
  if (typeof value?.image === "string" && value.image) return [image(value.image)];
  return [];
}

function cleanIndex(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(item => item && typeof item === "object" && /^[a-f0-9]{32}$/.test(item.id || ""))
    .map(item => ({
      id: item.id,
      title: typeof item.title === "string" ? item.title.slice(0, MAX_TITLE) : "",
      locked: item.locked === true,
      hasImage: item.hasImage === true || Number(item.imageCount || 0) > 0,
      imageCount: Math.min(MAX_IMAGES, Math.max(0, Number(item.imageCount || (item.hasImage ? 1 : 0)) || 0)),
      shareSlug:
        typeof item.shareSlug === "string" && /^[a-z0-9][a-z0-9-]{2,63}$/.test(item.shareSlug) ? item.shareSlug : "",
      shareProtected: item.shareProtected === true,
      shareAllowEdit: item.shareAllowEdit === true,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : now(),
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now()
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function loadIndex(api, heading) {
  const stored = await api.data.get(INDEX_KEY);
  if (Array.isArray(stored)) return cleanIndex(stored);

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
      images: [],
      shareSlug: "",
      shareProtected: false,
      shareAllowEdit: false,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    await api.data.set(noteKey(id), record);
    await api.data.set(INDEX_KEY, [meta(record)]);
    await api.data.remove("note");
    return [meta(record)];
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
  const value = record.locked ? decrypt(record.secret || {}, pass) : record;
  return { text: String(value.body || ""), html: value.html || "", images: normalizeImages(value) };
}

function meta(record) {
  const count = record.locked
    ? Math.min(MAX_IMAGES, Math.max(0, Number(record.imageCount || (record.hasImage ? 1 : 0)) || 0))
    : normalizeImages(record).length;
  return {
    id: record.id,
    title: record.title,
    locked: record.locked === true,
    hasImage: count > 0,
    imageCount: count,
    shareSlug: typeof record.shareSlug === "string" ? record.shareSlug : "",
    shareProtected: record.shareProtected === true,
    shareAllowEdit: record.shareAllowEdit === true,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

function publicSnapshot(record, notePayload) {
  return {
    kind: "note",
    title: record.title,
    text: notePayload.text,
    html: notePayload.html,
    images: notePayload.images,
    noteUpdatedAt: record.updatedAt
  };
}

async function persistIndex(api, index, record) {
  const next = [meta(record), ...index.filter(item => item.id !== record.id)].sort((a, b) =>
    String(b.updatedAt).localeCompare(String(a.updatedAt))
  );
  await api.data.set(INDEX_KEY, next);
}

async function syncShare(api, record, notePayload) {
  if (!record.shareSlug) return;
  await api.publicShare.set(record.shareSlug, record.id, publicSnapshot(record, notePayload), {
    passwordMode: "keep",
    allowEdit: record.shareAllowEdit === true
  });
}

async function noteContent(input, api) {
  if (input.html !== undefined) return api.content.note(input.html);
  return { text: text(input.text ?? "", MAX_BODY, "INVALID_TEXT"), html: "" };
}

async function save(request, api) {
  const body = request.body || {};
  const index = await loadIndex(api, request.settings.heading);
  const title = text(body.title, MAX_TITLE, "INVALID_TITLE", false).trim();
  const { text: noteBody, html } = await noteContent(body, api);
  const noteImages = images(body.images ?? (body.image ? [body.image] : []));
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
  const base = {
    id,
    title,
    shareSlug: typeof existing?.shareSlug === "string" ? existing.shareSlug : "",
    shareProtected: existing?.shareProtected === true,
    shareAllowEdit: existing?.shareAllowEdit === true,
    createdAt,
    updatedAt: timestamp
  };
  let record;

  if (mode === "set") {
    record = {
      ...base,
      locked: true,
      shareAllowEdit: false,
      hasImage: noteImages.length > 0,
      imageCount: noteImages.length,
      secret: encrypt({ body: noteBody, html, images: noteImages }, newPassword)
    };
  } else if (existing?.locked && mode === "keep") {
    record = {
      ...base,
      locked: true,
      shareAllowEdit: false,
      hasImage: noteImages.length > 0,
      imageCount: noteImages.length,
      secret: encrypt({ body: noteBody, html, images: noteImages }, currentPassword)
    };
  } else {
    record = { ...base, locked: false, body: noteBody, html, images: noteImages };
  }

  await api.data.set(noteKey(id), record);
  await persistIndex(api, index, record);
  await syncShare(api, record, { text: noteBody, html, images: noteImages });
  return meta(record);
}

async function share(request, api) {
  const id = noteId(request.body.id);
  const record = await getRecord(api, id);
  const notePayload = payload(record, request.body.password);
  const nextSlug = shareSlug(request.body.slug);
  const previousSlug = typeof record.shareSlug === "string" ? record.shareSlug : "";
  const allowEdit = request.body.allowEdit === true;

  if (record.locked && allowEdit) throw new Error("SHARE_EDIT_LOCKED_NOTE");

  const passwordMode = ["keep", "set", "remove"].includes(request.body.sharePasswordMode)
    ? request.body.sharePasswordMode
    : "keep";
  await api.publicShare.set(nextSlug, record.id, publicSnapshot(record, notePayload), {
    passwordMode,
    password: request.body.sharePassword,
    allowEdit
  });
  if (previousSlug && previousSlug !== nextSlug) await api.publicShare.remove(previousSlug, record.id);

  record.shareSlug = nextSlug;
  record.shareProtected =
    passwordMode === "set" ? true : passwordMode === "remove" ? false : record.shareProtected === true;
  record.shareAllowEdit = allowEdit;
  record.updatedAt = now();
  await api.data.set(noteKey(id), record);
  const index = await loadIndex(api, request.settings.heading);
  await persistIndex(api, index, record);
  return {
    id,
    slug: nextSlug,
    shared: true,
    shareProtected: record.shareProtected,
    shareAllowEdit: record.shareAllowEdit
  };
}

async function unshare(request, api) {
  const id = noteId(request.body.id);
  const record = await getRecord(api, id);
  if (record.locked) payload(record, request.body.password);

  const currentSlug = typeof record.shareSlug === "string" ? record.shareSlug : "";
  if (currentSlug) await api.publicShare.remove(currentSlug, record.id);
  record.shareSlug = "";
  record.shareProtected = false;
  record.shareAllowEdit = false;
  record.updatedAt = now();
  await api.data.set(noteKey(id), record);
  const index = await loadIndex(api, request.settings.heading);
  await persistIndex(api, index, record);
  return { id, shared: false };
}

async function publicEdit(request, api) {
  const id = noteId(request.body.id);
  const record = await getRecord(api, id);
  if (record.locked) throw new Error("SHARE_EDIT_LOCKED_NOTE");
  if (!record.shareAllowEdit || record.shareSlug !== request.body.slug) throw new Error("SHARE_EDIT_DISABLED");

  const title = text(request.body.title, MAX_TITLE, "INVALID_TITLE", false).trim();
  const { text: noteBody, html } = await noteContent(request.body, api);
  const noteImages = images(request.body.images);
  record.title = title;
  record.body = noteBody;
  record.html = html;
  record.images = noteImages;
  record.updatedAt = now();

  await api.data.set(noteKey(id), record);
  const index = await loadIndex(api, request.settings.heading);
  await persistIndex(api, index, record);
  await syncShare(api, record, { text: noteBody, html, images: noteImages });
  return { ...meta(record), text: noteBody, html, images: noteImages };
}

async function remove(request, api) {
  const id = noteId(request.body.id);
  const record = await getRecord(api, id);
  if (record.locked) payload(record, request.body.password);
  if (record.shareSlug) await api.publicShare.remove(record.shareSlug, record.id);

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
  "IMAGE_LIMIT",
  "NOTE_LIMIT",
  "INVALID_SHARE_SLUG",
  "INVALID_SHARE_PASSWORD",
  "SHARE_SLUG_TAKEN",
  "SHARE_TOO_LARGE",
  "INVALID_SHARE_DATA",
  "SHARE_EDIT_LOCKED_NOTE",
  "SHARE_EDIT_DISABLED",
  "UNSUPPORTED_ACTION"
]);

async function handle(request, api) {
  const action = request.body?.action;

  if (action === "list")
    return { heading: request.settings.heading, notes: await loadIndex(api, request.settings.heading) };
  if (action === "get") {
    const record = await getRecord(api, noteId(request.body.id));
    return { ...meta(record), ...payload(record, request.body.password) };
  }
  if (action === "save") return save(request, api);
  if (action === "share") return share(request, api);
  if (action === "unshare") return unshare(request, api);
  if (action === "publicEdit") return publicEdit(request, api);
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
