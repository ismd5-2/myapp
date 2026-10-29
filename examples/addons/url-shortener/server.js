/** URL Shortener v1: per-user custom links backed by host-managed public shares. */
const crypto = require("node:crypto");

const INDEX_KEY = "index";
const LINK_PREFIX = "link_";
const MAX_LINKS = globalThis.addonLimits?.links === 0 ? Infinity : (globalThis.addonLimits?.links ?? 100);

function now() {
  return new Date().toISOString();
}

function linkId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) throw new Error("INVALID_LINK");
  return value;
}

function linkKey(id) {
  return LINK_PREFIX + linkId(id);
}

function slug(value) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(value)) throw new Error("INVALID_SHARE_SLUG");
  return value;
}

function title(value) {
  if (typeof value !== "string" || value.trim().length > 120) throw new Error("INVALID_TITLE");
  return value.trim();
}

function targetUrl(value) {
  if (typeof value !== "string" || value.length > 2000) throw new Error("INVALID_URL");
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("INVALID_URL");
    return url.toString();
  } catch {
    throw new Error("INVALID_URL");
  }
}

function cleanIndex(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(item => item && /^[a-f0-9]{32}$/.test(item.id || ""))
    .map(item => ({
      id: item.id,
      title: typeof item.title === "string" ? item.title.slice(0, 120) : "",
      targetUrl: typeof item.targetUrl === "string" ? item.targetUrl.slice(0, 2000) : "",
      slug: typeof item.slug === "string" ? item.slug : "",
      passwordProtected: item.passwordProtected === true,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function loadIndex(api) {
  return cleanIndex(await api.data.get(INDEX_KEY));
}

async function getRecord(api, id) {
  const record = await api.data.get(linkKey(id));
  if (!record || typeof record !== "object") throw new Error("LINK_NOT_FOUND");
  return record;
}

function meta(record) {
  return {
    id: record.id,
    title: record.title,
    targetUrl: record.targetUrl,
    slug: record.slug,
    passwordProtected: record.passwordProtected === true,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

async function persistIndex(api, index, record) {
  await api.data.set(
    INDEX_KEY,
    [meta(record), ...index.filter(item => item.id !== record.id)].sort((a, b) =>
      String(b.updatedAt).localeCompare(String(a.updatedAt))
    )
  );
}

async function save(request, api) {
  const body = request.body || {};
  const index = await loadIndex(api);
  const existingId = body.id ? linkId(body.id) : "";
  const existing = existingId ? await getRecord(api, existingId) : null;
  if (!existing && index.length >= MAX_LINKS) throw new Error("LINK_LIMIT");

  const nextSlug = slug(body.slug);
  const nextTarget = targetUrl(body.targetUrl);
  const nextTitle = title(body.title || "");
  const passwordMode = ["keep", "set", "remove"].includes(body.passwordMode) ? body.passwordMode : "keep";
  const id = existingId || crypto.randomUUID().replace(/-/g, "");
  const timestamp = now();

  await api.publicShare.set(
    nextSlug,
    id,
    { kind: "url", title: nextTitle, targetUrl: nextTarget },
    {
      passwordMode,
      password: body.password,
      allowEdit: false
    }
  );

  if (existing?.slug && existing.slug !== nextSlug) await api.publicShare.remove(existing.slug, id);

  const record = {
    id,
    title: nextTitle,
    targetUrl: nextTarget,
    slug: nextSlug,
    passwordProtected:
      passwordMode === "set" ? true : passwordMode === "remove" ? false : existing?.passwordProtected === true,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp
  };
  await api.data.set(linkKey(id), record);
  await persistIndex(api, index, record);
  return meta(record);
}

async function remove(request, api) {
  const id = linkId(request.body.id);
  const record = await getRecord(api, id);
  if (record.slug) await api.publicShare.remove(record.slug, id);
  const index = await loadIndex(api);
  await api.data.set(
    INDEX_KEY,
    index.filter(item => item.id !== id)
  );
  await api.data.remove(linkKey(id));
  return { id, deleted: true };
}

const USER_ERRORS = new Set([
  "INVALID_LINK",
  "LINK_NOT_FOUND",
  "INVALID_TITLE",
  "INVALID_URL",
  "INVALID_SHARE_SLUG",
  "INVALID_SHARE_PASSWORD",
  "SHARE_SLUG_TAKEN",
  "INVALID_SHARE_DATA",
  "LINK_LIMIT",
  "UNSUPPORTED_ACTION"
]);

async function handle(request, api) {
  const action = request.body?.action;
  if (action === "list") return { heading: request.settings.heading, links: await loadIndex(api) };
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
