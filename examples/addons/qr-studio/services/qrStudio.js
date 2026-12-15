module.exports = host => {
  /** Core support for QR Studio: dynamic QR data, file hosting, transfer and scan analytics. */
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const QRCode = host.libraries.qrcode;
  const { AddonQrCode, AddonQrScan, AddonQrFile, User } = host.models;

  const { AppError } = host.services;
  const { analytics } = host.middleware;

  const ADDON_ID = "qr-studio";
  const TYPES = [
    "link",
    "pdf",
    "image",
    "pdf-menu",
    "google-docs",
    "google-drive",
    "google-forms",
    "google-sheets",
    "google-reviews",
    "instagram",
    "facebook",
    "telegram",
    "tiktok",
    "x",
    "youtube",
    "spotify",
    "linkedin",
    "paypal",
    "map",
    "text",
    "wifi",
    "whatsapp",
    "application",
    "audio",
    "pptx",
    "phone",
    "email",
    "sms",
    "vcard",
    "event",
    "video"
  ];

  const URL_TYPES = new Set([
    "link",
    "google-docs",
    "google-drive",
    "google-forms",
    "google-sheets",
    "google-reviews",
    "instagram",
    "facebook",
    "telegram",
    "tiktok",
    "x",
    "youtube",
    "spotify",
    "linkedin",
    "paypal"
  ]);

  const FILE_RULES = {
    pdf: {
      get maxBytes() {
        return host.limits?.upper("qrPdfBytes", 31457280) ?? 31457280;
      },
      mimes: ["application/pdf"]
    },
    image: {
      get maxBytes() {
        return host.limits?.upper("qrImageBytes", 5242880) ?? 5242880;
      },
      mimes: ["image/jpeg", "image/png", "image/webp", "image/gif"]
    },
    audio: {
      get maxBytes() {
        return host.limits?.upper("qrAudioBytes", 20971520) ?? 20971520;
      },
      prefix: "audio/"
    },
    pptx: {
      get maxBytes() {
        return host.limits?.upper("qrPptxBytes", 20971520) ?? 20971520;
      },
      mimes: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"]
    },
    video: {
      get maxBytes() {
        return host.limits?.upper("qrVideoBytes", 31457280) ?? 31457280;
      },
      prefix: "video/"
    },
    logo: {
      get maxBytes() {
        return host.limits?.upper("qrLogoBytes", 1048576) ?? 1048576;
      },
      mimes: ["image/jpeg", "image/png", "image/webp"]
    }
  };

  const root = () => path.join(host.dataRoot, "qr-studio-files");

  function fail(code = "errors.validation", status = 400) {
    throw new AppError(status, code);
  }

  function cleanText(value, max, { required = false } = {}) {
    if (typeof value !== "string") {
      if (!required && (value === undefined || value === null)) return "";
      fail();
    }
    const result = value.trim();
    if ((required && !result) || result.length > max) fail();
    return result;
  }

  function optionalText(value, max) {
    return cleanText(value ?? "", max);
  }

  function normalizeSlug(value) {
    if (value === undefined || value === null || value === "") return "";
    const raw = cleanText(value, 160);
    if (!raw) return "";

    const slug = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/[-_]{2,}/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "")
      .slice(0, 64)
      .replace(/^[-_]+|[-_]+$/g, "");

    if (slug.length < 3 || !/^[a-z0-9][a-z0-9_-]*[a-z0-9]$/.test(slug)) {
      fail("addons.qr_custom_url_invalid");
    }
    return slug;
  }

  function publicKey(item) {
    return item.customSlug || item.publicId;
  }

  async function ensureSlugAvailable(slug, excludeId = null) {
    if (!slug) return;
    const filter = { $or: [{ customSlug: slug }, { publicId: slug }] };
    if (excludeId) filter._id = { $ne: excludeId };
    if (await AddonQrCode.exists(filter)) fail("addons.qr_custom_url_exists", 409);
  }

  function safeUrl(value, { required = true } = {}) {
    const raw = cleanText(value ?? "", 3000, { required });
    if (!raw && !required) return "";
    try {
      const url = new URL(raw);
      if (!["http:", "https:"].includes(url.protocol)) fail("addons.qr_invalid_url");
      return url.toString();
    } catch (error) {
      if (error instanceof AppError) throw error;
      fail("addons.qr_invalid_url");
    }
  }

  function phone(value, required = true) {
    const raw = cleanText(value ?? "", 40, { required });
    if (!raw && !required) return "";
    if (!/^\+?[0-9 ()-]{5,40}$/.test(raw)) fail();
    return raw;
  }

  function email(value, required = true) {
    const raw = cleanText(value ?? "", 320, { required }).toLowerCase();
    if (!raw && !required) return "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) fail();
    return raw;
  }

  function fileId(value) {
    if (typeof value !== "string" || !/^[a-f0-9-]{36}$/.test(value)) fail("addons.qr_file_invalid");
    return value;
  }

  function dateValue(value) {
    if (value === undefined || value === null || value === "") return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) fail();
    return date;
  }

  function design(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail();
    const color = (value, fallback) =>
      typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
    const enumValue = (value, values, fallback) => (values.includes(value) ? value : fallback);
    const logoMode = enumValue(input.logoMode, ["none", "type", "custom"], "none");
    return {
      foreground: color(input.foreground, "#000000"),
      background: color(input.background, "#ffffff"),
      pattern: enumValue(input.pattern, ["square", "rounded", "dots"], "rounded"),
      eye: enumValue(input.eye, ["square", "rounded", "circle"], "rounded"),
      frame: enumValue(input.frame, ["none", "simple", "rounded", "label", "badge"], "none"),
      frameText: optionalText(input.frameText, 60),
      logoMode,
      logoFileId: logoMode === "custom" && input.logoFileId ? fileId(input.logoFileId) : "",
      logoScale:
        Number.isFinite(Number(input.logoScale)) && Number(input.logoScale) >= 0.12 && Number(input.logoScale) <= 0.28
          ? Number(input.logoScale)
          : 0.2
    };
  }

  function schedule(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail();
    const startsAt = dateValue(input.startsAt);
    const expiresAt = dateValue(input.expiresAt);
    if (startsAt && expiresAt && startsAt >= expiresAt) fail();
    let maxScans = null;
    if (input.maxScans !== undefined && input.maxScans !== null && input.maxScans !== "") {
      maxScans = Number(input.maxScans);
      if (!Number.isInteger(maxScans) || maxScans < 1 || maxScans > 1_000_000_000) fail();
    }
    return { startsAt, expiresAt, maxScans };
  }

  function contentFor(type, input = {}) {
    if (!TYPES.includes(type) || !input || typeof input !== "object" || Array.isArray(input)) fail();

    if (URL_TYPES.has(type)) return { url: safeUrl(input.url) };
    if (["pdf", "pdf-menu", "audio", "pptx", "video"].includes(type)) return { fileId: fileId(input.fileId) };
    if (type === "image") {
      if (!Array.isArray(input.fileIds) || !input.fileIds.length || input.fileIds.length > 5) fail();
      return { fileIds: input.fileIds.map(fileId) };
    }
    if (type === "map") return { query: cleanText(input.query, 500, { required: true }) };
    if (type === "text") return { text: cleanText(input.text, 10000, { required: true }) };
    if (type === "wifi") {
      const encryption = ["WPA", "WEP", "nopass"].includes(input.encryption) ? input.encryption : "WPA";
      return {
        ssid: cleanText(input.ssid, 128, { required: true }),
        password: encryption === "nopass" ? "" : optionalText(input.password, 256),
        encryption,
        hidden: input.hidden === true
      };
    }
    if (type === "whatsapp") return { phone: phone(input.phone), message: optionalText(input.message, 1500) };
    if (type === "application")
      return {
        appStore: safeUrl(input.appStore, { required: false }),
        googlePlay: safeUrl(input.googlePlay, { required: false }),
        other: safeUrl(input.other, { required: false })
      };
    if (type === "phone") return { phone: phone(input.phone), message: optionalText(input.message, 1000) };
    if (type === "email")
      return {
        email: email(input.email),
        subject: optionalText(input.subject, 200),
        body: optionalText(input.body, 3000)
      };
    if (type === "sms") return { phone: phone(input.phone), message: optionalText(input.message, 1500) };
    if (type === "vcard")
      return {
        name: cleanText(input.name, 160, { required: true }),
        company: optionalText(input.company, 160),
        phone: phone(input.phone, false),
        email: email(input.email, false),
        website: safeUrl(input.website, { required: false }),
        address: optionalText(input.address, 500),
        note: optionalText(input.note, 1500)
      };
    if (type === "event") {
      const startsAt = dateValue(input.startsAt);
      const endsAt = dateValue(input.endsAt);
      if (!startsAt || (endsAt && endsAt <= startsAt)) fail();
      return {
        title: cleanText(input.title, 200, { required: true }),
        location: optionalText(input.location, 500),
        startsAt,
        endsAt,
        description: optionalText(input.description, 3000),
        url: safeUrl(input.url, { required: false })
      };
    }

    fail();
  }

  function fileIdsFor(type, value, qrDesign) {
    const ids = [];
    if (["pdf", "pdf-menu", "audio", "pptx", "video"].includes(type)) ids.push(value.fileId);
    if (type === "image") ids.push(...value.fileIds);
    if (qrDesign.logoMode === "custom" && qrDesign.logoFileId) ids.push(qrDesign.logoFileId);
    return [...new Set(ids)];
  }

  function expectedKinds(type) {
    if (type === "pdf" || type === "pdf-menu") return ["pdf"];
    if (type === "image") return ["image"];
    if (type === "audio") return ["audio"];
    if (type === "pptx") return ["pptx"];
    if (type === "video") return ["video"];
    return [];
  }

  async function validateFiles(owner, type, value, qrDesign) {
    const ids = fileIdsFor(type, value, qrDesign);
    if (!ids.length) return [];
    const items = await AddonQrFile.find({ _id: { $in: ids }, owner }).lean();
    if (items.length !== ids.length) fail("addons.qr_file_invalid");
    const map = new Map(items.map(item => [item._id, item]));
    const kinds = expectedKinds(type);
    const contentIds =
      type === "image"
        ? value.fileIds
        : ["pdf", "pdf-menu", "audio", "pptx", "video"].includes(type)
          ? [value.fileId]
          : [];
    for (const id of contentIds) if (!kinds.includes(map.get(id)?.kind)) fail("addons.qr_file_invalid");
    if (qrDesign.logoMode === "custom" && map.get(qrDesign.logoFileId)?.kind !== "logo") fail("addons.qr_file_invalid");
    return ids;
  }

  function searchText(title, folder, type, value, customSlug = "") {
    const values = [];
    const walk = item => {
      if (typeof item === "string") values.push(item);
      else if (Array.isArray(item)) item.forEach(walk);
      else if (item && typeof item === "object") Object.values(item).forEach(walk);
    };
    walk(value);
    return [title, folder, customSlug, type, ...values].join(" ").slice(0, 8000);
  }

  async function get(owner, id) {
    if (!id || typeof id !== "string") fail();
    const item = await AddonQrCode.findOne({ _id: id, owner });
    if (!item) fail("addons.qr_not_found", 404);
    return item;
  }

  async function attachFiles(owner, qr, nextIds) {
    const previous = new Set(qr.fileIds || []);
    const next = new Set(nextIds);
    if (next.size) {
      const result = await AddonQrFile.updateMany(
        { _id: { $in: [...next] }, owner, $or: [{ qr: null }, { qr: qr._id }] },
        { $set: { qr: qr._id } }
      );
      if (result.matchedCount !== next.size) fail("addons.qr_file_invalid");
    }

    const removed = [...previous].filter(id => !next.has(id));
    qr.fileIds = [...next];
    if (removed.length) await removeFiles(owner, removed, qr._id);
  }

  async function create(owner, input = {}) {
    const type = TYPES.includes(input.type) ? input.type : fail();
    const title = cleanText(input.title, 160, { required: true });
    const folder = optionalText(input.folder, 120);
    const customSlug = normalizeSlug(input.customSlug);
    await ensureSlugAvailable(customSlug);
    const value = contentFor(type, input.content);
    const qrDesign = design(input.design);
    const timing = schedule(input);
    const ids = await validateFiles(owner, type, value, qrDesign);

    let item;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        item = await AddonQrCode.create({
          addon: ADDON_ID,
          owner,
          publicId: crypto.randomBytes(12).toString("hex"),
          ...(customSlug ? { customSlug } : {}),
          title,
          folder,
          type,
          content: value,
          searchText: searchText(title, folder, type, value, customSlug),
          design: qrDesign,
          active: input.active !== false,
          ...timing
        });
        break;
      } catch (error) {
        if (error?.code === 11000 && customSlug) fail("addons.qr_custom_url_exists", 409);
        if (error?.code !== 11000 || attempt === 4) throw error;
      }
    }
    await attachFiles(owner, item, ids);
    await item.save();
    return item.toObject();
  }

  async function batchCreate(owner, input = {}) {
    const type = ["link", "text"].includes(input.type) ? input.type : fail();
    const lines = Array.isArray(input.lines)
      ? input.lines.map(value => cleanText(value, type === "link" ? 3000 : 10000)).filter(Boolean)
      : [];
    if (!lines.length || lines.length > 25) fail();

    const folder = optionalText(input.folder, 120);
    const titlePrefix = optionalText(input.titlePrefix, 120) || (type === "link" ? "Link" : "Text");
    const slugPrefix = normalizeSlug(input.slugPrefix);
    const created = [];

    try {
      for (let index = 0; index < lines.length; index++) {
        const value = lines[index];
        const item = await create(owner, {
          title: `${titlePrefix} ${index + 1}`,
          folder,
          customSlug: slugPrefix ? `${slugPrefix}-${index + 1}` : "",
          type,
          content: type === "link" ? { url: value } : { text: value },
          design: input.design || {},
          active: input.active !== false
        });
        created.push(item);
      }
      return { count: created.length, items: created };
    } catch (error) {
      for (const item of created.reverse()) await remove(owner, item._id).catch(() => {});
      throw error;
    }
  }

  async function update(owner, id, input = {}) {
    const item = await get(owner, id);
    const type = input.type === undefined ? item.type : TYPES.includes(input.type) ? input.type : fail();
    const title = input.title === undefined ? item.title : cleanText(input.title, 160, { required: true });
    const folder = input.folder === undefined ? item.folder : optionalText(input.folder, 120);
    const customSlug = input.customSlug === undefined ? item.customSlug || "" : normalizeSlug(input.customSlug);
    if (input.customSlug !== undefined && customSlug !== (item.customSlug || "")) {
      await ensureSlugAvailable(customSlug, item._id);
    }
    const value = input.content === undefined ? item.content : contentFor(type, input.content);
    const qrDesign = input.design === undefined ? design(item.design) : design(input.design);
    const timing =
      input.startsAt === undefined && input.expiresAt === undefined && input.maxScans === undefined
        ? { startsAt: item.startsAt, expiresAt: item.expiresAt, maxScans: item.maxScans }
        : schedule({
            startsAt: input.startsAt === undefined ? item.startsAt : input.startsAt,
            expiresAt: input.expiresAt === undefined ? item.expiresAt : input.expiresAt,
            maxScans: input.maxScans === undefined ? item.maxScans : input.maxScans
          });
    const ids = await validateFiles(owner, type, value, qrDesign);

    item.title = title;
    item.folder = folder;
    if (customSlug) item.customSlug = customSlug;
    else item.customSlug = undefined;
    item.type = type;
    item.content = value;
    item.searchText = searchText(title, folder, type, value, customSlug);
    item.design = qrDesign;
    item.startsAt = timing.startsAt;
    item.expiresAt = timing.expiresAt;
    item.maxScans = timing.maxScans;
    if (typeof input.active === "boolean") item.active = input.active;
    await attachFiles(owner, item, ids);
    try {
      await item.save();
    } catch (error) {
      if (error?.code === 11000 && customSlug) fail("addons.qr_custom_url_exists", 409);
      throw error;
    }
    return item.toObject();
  }

  async function list(owner, query = {}) {
    const page = Math.max(1, Math.min(100000, Number.parseInt(query.page, 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(query.limit, 10) || 24));
    const filter = { owner };
    if (TYPES.includes(query.type)) filter.type = query.type;
    if (typeof query.folder === "string" && query.folder.trim()) filter.folder = query.folder.trim().slice(0, 120);
    if (typeof query.q === "string" && query.q.trim()) {
      const safe = query.q
        .trim()
        .slice(0, 120)
        .replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
      filter.searchText = new RegExp(safe, "i");
    }
    const [items, total, folders] = await Promise.all([
      AddonQrCode.find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AddonQrCode.countDocuments(filter),
      AddonQrCode.distinct("folder", { owner, folder: { $ne: "" } })
    ]);
    return { items, page, limit, total, folders: folders.sort((a, b) => a.localeCompare(b)) };
  }

  async function remove(owner, id) {
    const item = await get(owner, id);
    await Promise.all([
      AddonQrScan.deleteMany({ qr: item._id }),
      removeFiles(owner, item.fileIds || [], item._id),
      AddonQrCode.deleteOne({ _id: item._id, owner })
    ]);
    return { deleted: true, id: String(item._id) };
  }

  async function toggle(owner, id, active) {
    if (typeof active !== "boolean") fail();
    const item = await get(owner, id);
    item.active = active;
    await item.save();
    return item.toObject();
  }

  async function clone(owner, id) {
    const source = await get(owner, id);
    const map = new Map();
    for (const originalId of source.fileIds || []) {
      const original = await AddonQrFile.findOne({ _id: originalId, owner }).lean();
      if (!original) continue;
      const data = await fs.readFile(path.join(root(), original._id));
      const copied = await upload(owner, {
        kind: original.kind,
        name: original.name,
        mime: original.mime,
        buffer: data
      });
      map.set(originalId, copied._id);
    }
    const nextContent = JSON.parse(JSON.stringify(source.content || {}));
    if (nextContent.fileId && map.has(nextContent.fileId)) nextContent.fileId = map.get(nextContent.fileId);
    if (Array.isArray(nextContent.fileIds))
      nextContent.fileIds = nextContent.fileIds.map(value => map.get(value)).filter(Boolean);
    const nextDesign = JSON.parse(JSON.stringify(source.design || {}));
    if (nextDesign.logoFileId && map.has(nextDesign.logoFileId)) nextDesign.logoFileId = map.get(nextDesign.logoFileId);
    return create(owner, {
      title: source.title + " (copy)",
      folder: source.folder,
      type: source.type,
      content: nextContent,
      design: nextDesign,
      active: false,
      startsAt: source.startsAt,
      expiresAt: source.expiresAt,
      maxScans: source.maxScans
    });
  }

  async function transfer(owner, id, targetIdentifier) {
    const item = await get(owner, id);
    const target = cleanText(targetIdentifier, 320, { required: true }).toLowerCase();
    const user = await User.findOne({ $or: [{ email: target }, { username: target }] }).select(
      "_id email username active status"
    );
    if (!user || !user.active || user.status !== "active") fail("addons.qr_transfer_user_not_found", 404);
    if (String(user._id) === String(owner)) fail();

    await Promise.all([
      AddonQrFile.updateMany({ qr: item._id, owner }, { $set: { owner: user._id } }),
      AddonQrScan.updateMany({ qr: item._id, owner }, { $set: { owner: user._id } })
    ]);
    item.owner = user._id;
    await item.save();
    return { id: String(item._id), transferredTo: user.username || user.email };
  }

  function fileRule(kind, mime, buffer) {
    const rule = FILE_RULES[kind];
    if (!rule || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > rule.maxBytes)
      fail("addons.qr_file_invalid");
    const validMime = rule.prefix ? mime.startsWith(rule.prefix) : rule.mimes.includes(mime);
    if (!validMime) fail("addons.qr_file_invalid");
    return rule;
  }

  async function upload(owner, { kind, name, mime, buffer }) {
    const safeName = cleanText(name, 240, { required: true }).replace(/[\x00-\x1f\x7f/\\]/g, "_");
    const safeMime = cleanText(mime, 160, { required: true }).toLowerCase();
    fileRule(kind, safeMime, buffer);

    const id = crypto.randomUUID();
    await fs.mkdir(root(), { recursive: true });
    const target = path.join(root(), id);
    const digest = crypto.createHash("sha256").update(buffer).digest("hex");
    await fs.writeFile(target, buffer, { flag: "wx", mode: 0o600 });
    try {
      return (
        await AddonQrFile.create({
          _id: id,
          addon: ADDON_ID,
          owner,
          kind,
          name: safeName,
          mime: safeMime,
          bytes: buffer.length,
          sha256: digest
        })
      ).toObject();
    } catch (error) {
      await fs.rm(target, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function readFile(id, owner = null) {
    fileId(id);
    const filter = { _id: id };
    if (owner) filter.owner = owner;
    const item = await AddonQrFile.findOne(filter).lean();
    if (!item) fail("addons.qr_file_not_found", 404);
    return { item, path: path.join(root(), item._id) };
  }

  async function removeFiles(owner, ids, qr = null) {
    if (!ids?.length) return;
    const filter = { _id: { $in: ids }, owner };
    if (qr) filter.qr = qr;
    const items = await AddonQrFile.find(filter).lean();
    await Promise.all(items.map(item => fs.rm(path.join(root(), item._id), { force: true }).catch(() => {})));
    if (items.length) await AddonQrFile.deleteMany({ _id: { $in: items.map(item => item._id) } });
  }

  async function fileDataUrl(owner, id) {
    if (!id) return "";
    const { item, path: filePath } = await readFile(id, owner);
    if (item.kind !== "logo" || item.bytes > FILE_RULES.logo.maxBytes) return "";
    const data = await fs.readFile(filePath);
    return `data:${item.mime};base64,${data.toString("base64")}`;
  }

  function publicUrl(req, item) {
    return `${req.protocol}://${req.get("host")}/share/qr/${publicKey(item)}`;
  }

  function matrix(value) {
    const text = cleanText(value, 3000, { required: true });
    const code = QRCode.create(text, { errorCorrectionLevel: "H" });
    return { size: code.modules.size, data: Array.from(code.modules.data, cell => (cell ? 1 : 0)) };
  }

  async function renderData(owner, id, req) {
    const item = await get(owner, id);
    const value = publicUrl(req, item);
    const code = QRCode.create(value, { errorCorrectionLevel: "H" });
    return {
      id: String(item._id),
      publicId: item.publicId,
      customSlug: item.customSlug || "",
      publicKey: publicKey(item),
      url: value,
      title: item.title,
      type: item.type,
      design: item.design,
      matrix: { size: code.modules.size, data: Array.from(code.modules.data, cell => (cell ? 1 : 0)) },
      logoData:
        item.design?.logoMode === "custom" && item.design?.logoFileId
          ? await fileDataUrl(owner, item.design.logoFileId)
          : ""
    };
  }

  function state(item, now = new Date()) {
    if (!item.active) return "disabled";
    if (item.startsAt && new Date(item.startsAt) > now) return "scheduled";
    if (item.expiresAt && new Date(item.expiresAt) <= now) return "expired";
    if (item.maxScans && item.scanCount >= item.maxScans) return "exhausted";
    return "active";
  }

  async function resolve(publicId, req, { track = true } = {}) {
    if (
      typeof publicId !== "string" ||
      (!/^[a-f0-9]{24}$/.test(publicId) && !/^[a-z0-9][a-z0-9_-]{1,62}[a-z0-9]$/.test(publicId))
    )
      return null;
    const item = await AddonQrCode.findOne({ $or: [{ publicId }, { customSlug: publicId }] }).lean();
    if (!item) return null;
    const currentState = state(item);
    if (!track || currentState !== "active") return { item, state: currentState };

    const userAgent = String(req.get("user-agent") || "").slice(0, 2000);
    const visitorHash = crypto
      .createHash("sha256")
      .update([req.ip || "", userAgent, req.get("accept-language") || ""].join("|"))
      .digest("hex");
    const unique = !(await AddonQrScan.exists({ qr: item._id, visitorHash }));
    const now = new Date();
    const gate = {
      _id: item._id,
      active: true,
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: [{ maxScans: null }, { $expr: { $lt: ["$scanCount", "$maxScans"] } }] }
      ]
    };
    const updated = await AddonQrCode.findOneAndUpdate(
      gate,
      {
        $inc: { scanCount: 1, uniqueScanCount: unique ? 1 : 0 },
        $set: { lastScanAt: now }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      const fresh = await AddonQrCode.findById(item._id).lean();
      return { item: fresh || item, state: fresh ? state(fresh) : "disabled" };
    }

    const browser = analytics.browserInfo(userAgent);
    const os = analytics.osInfo(userAgent);
    await AddonQrScan.create({
      qr: item._id,
      owner: item.owner,
      visitorHash,
      ip: String(req.ip || "").slice(0, 128),
      userAgent,
      browser: browser.name,
      os: os.name,
      device: analytics.getDevice(userAgent),
      language: String(req.get("accept-language") || "").slice(0, 300),
      referer: String(req.get("referer") || "").slice(0, 2000)
    });

    return { item: updated, state: "active" };
  }

  async function publicPayload(item) {
    const value = JSON.parse(JSON.stringify(item.content || {}));
    const files = item.fileIds?.length
      ? await AddonQrFile.find({ _id: { $in: item.fileIds }, qr: item._id })
          .select("_id kind name mime bytes")
          .lean()
      : [];
    const fileMap = new Map(files.map(file => [file._id, file]));
    const fileInfo = id => {
      const file = fileMap.get(id);
      return file
        ? {
            id: file._id,
            kind: file.kind,
            name: file.name,
            mime: file.mime,
            bytes: file.bytes,
            url: `/share/qr/${publicKey(item)}/file/${file._id}`
          }
        : null;
    };

    if (value.fileId) value.file = fileInfo(value.fileId);
    if (Array.isArray(value.fileIds)) value.files = value.fileIds.map(fileInfo).filter(Boolean);
    delete value.fileId;
    delete value.fileIds;

    return {
      publicId: item.publicId,
      customSlug: item.customSlug || "",
      publicKey: publicKey(item),
      title: item.title,
      type: item.type,
      content: value,
      state: state(item)
    };
  }

  async function publicFile(item, id) {
    if (!item.fileIds?.includes(id)) fail("addons.qr_file_not_found", 404);
    const result = await readFile(id);
    if (String(result.item.qr) !== String(item._id)) fail("addons.qr_file_not_found", 404);
    return result;
  }

  async function recentScans(owner, id, input = {}) {
    const item = await get(owner, id);
    const { q = "", page, cursor, limit = "50" } = input;
    if (
      typeof q !== "string" ||
      q.length > 100 ||
      typeof limit !== "string" ||
      !/^[1-9][0-9]{0,2}$/.test(limit) ||
      Number(limit) > 100 ||
      (page !== undefined && (typeof page !== "string" || !/^[1-9][0-9]{0,4}$/.test(page) || cursor !== undefined)) ||
      (cursor !== undefined && (typeof cursor !== "string" || !/^\d{1,7}$/.test(cursor)))
    )
      fail("errors.validation");
    const size = Number(limit);
    const offset = page === undefined ? Number(cursor || 0) : (Number(page) - 1) * size;
    const filter = { qr: item._id };
    const term = q.trim();
    if (term) {
      const regex = new RegExp(term.replace(/[.*+?^\[\]{}()|\\$]/g, "\\$&"), "i");
      filter.$or = ["browser", "os", "device", "referer"].map(key => ({ [key]: regex }));
    }
    const [items, total] = await Promise.all([
      AddonQrScan.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(size)
        .select("createdAt browser os device referer -_id")
        .lean(),
      AddonQrScan.countDocuments(filter)
    ]);
    return { items, total, hasMore: offset + size < total };
  }

  async function stats(owner, id, days = 30) {
    const item = await get(owner, id);
    const countDays = Math.max(1, Math.min(365, Number.parseInt(days, 10) || 30));
    const from = new Date(Date.now() - (countDays - 1) * 86400000);
    from.setUTCHours(0, 0, 0, 0);

    const [daily, browsers, operatingSystems, devices, recent] = await Promise.all([
      AddonQrScan.aggregate([
        { $match: { qr: item._id, createdAt: { $gte: from } } },
        {
          $group: {
            _id: {
              date: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "+07:00" } },
              visitor: "$visitorHash"
            },
            scans: { $sum: 1 }
          }
        },
        { $group: { _id: "$_id.date", total: { $sum: "$scans" }, unique: { $sum: 1 } } },
        { $sort: { _id: 1 } }
      ]),
      AddonQrScan.aggregate([
        { $match: { qr: item._id } },
        { $group: { _id: "$browser", value: { $sum: 1 } } },
        { $sort: { value: -1 } },
        { $limit: 12 }
      ]),
      AddonQrScan.aggregate([
        { $match: { qr: item._id } },
        { $group: { _id: "$os", value: { $sum: 1 } } },
        { $sort: { value: -1 } },
        { $limit: 12 }
      ]),
      AddonQrScan.aggregate([
        { $match: { qr: item._id } },
        { $group: { _id: "$device", value: { $sum: 1 } } },
        { $sort: { value: -1 } }
      ]),
      AddonQrScan.find({ qr: item._id }).sort({ createdAt: -1 }).limit(50).lean()
    ]);

    return {
      summary: {
        total: item.scanCount,
        unique: item.uniqueScanCount,
        lastScanAt: item.lastScanAt,
        active: item.active,
        startsAt: item.startsAt,
        expiresAt: item.expiresAt,
        maxScans: item.maxScans
      },
      daily: daily.map(row => ({ date: row._id, total: row.total, unique: row.unique })),
      browsers: browsers.map(row => ({ name: row._id || "Other", value: row.value })),
      operatingSystems: operatingSystems.map(row => ({ name: row._id || "Other", value: row.value })),
      devices: devices.map(row => ({ name: row._id || "Other", value: row.value })),
      recent: recent.map(row => ({
        createdAt: row.createdAt,
        browser: row.browser,
        os: row.os,
        device: row.device,
        language: row.language,
        referer: row.referer
      }))
    };
  }

  async function removeAddon() {
    const files = await AddonQrFile.find({ addon: ADDON_ID }).select("_id").lean();
    await Promise.all([
      AddonQrScan.deleteMany({}),
      AddonQrCode.deleteMany({ addon: ADDON_ID }),
      AddonQrFile.deleteMany({ addon: ADDON_ID }),
      ...files.map(file => fs.rm(path.join(root(), file._id), { force: true }).catch(() => {}))
    ]);
    return true;
  }

  return {
    ADDON_ID,
    TYPES,
    FILE_RULES,
    root,
    create,
    batchCreate,
    update,
    list,
    get,
    remove,
    toggle,
    clone,
    transfer,
    upload,
    readFile,
    removeFiles,
    normalizeSlug,
    publicKey,
    matrix,
    renderData,
    resolve,
    publicPayload,
    publicFile,
    stats,
    recentScans,
    removeAddon,
    state
  };
};
