/**
 * Thiết lập website (tên, logo, theme, ngôn ngữ, bảo trì, thông báo chung).
 */
const fs = require("fs/promises");
const path = require("path");
const config = require("./config");
const AppError = require("./appError");

const THEMES = ["light", "dark", "system"];

function value(key, fallback) {
  return config.get(key, fallback);
}

function normalizeTheme(input) {
  const theme = String(input || "")
    .trim()
    .toLowerCase();
  return THEMES.includes(theme) ? theme : "system";
}

function normalizeLanguage(input) {
  return require("./i18n").normalize(input);
}

function get() {
  const appName = String(value("app_name", process.env.APP_NAME || "Application") || "").trim() || "Application";
  return {
    appName,
    description: String(value("siteDescription", value("site_description", appName)) || ""),
    logo: String(value("site_logo", "/media/logos/logo-2.svg") || "/media/logos/logo-2.svg"),
    favicon: String(value("site_shortcut_icon", "/media/logos/favicon.ico") || "/media/logos/favicon.ico"),
    pwa: {
      icon192: String(value("pwa_icon_192", "/pwa/icon-192.png") || "/pwa/icon-192.png"),
      icon512: String(value("pwa_icon_512", "/pwa/icon-512.png") || "/pwa/icon-512.png"),
      appleIcon: String(value("pwa_apple_icon", "/pwa/apple-touch-icon.png") || "/pwa/apple-touch-icon.png"),
      version: Number(value("pwa_icon_version", 1)) || 1
    },
    theme: normalizeTheme(value("site_theme", "system")),
    language: normalizeLanguage(value("site_language", "vi")),
    maintenance: value("maintenance", false) === true,
    requireEmailVerification: value("require_email_verification", false) === true,
    singleLoginSession: require("./sessionPolicy").singleSession(),
    announcement: {
      enabled: value("site_announcement_enabled", false) === true,
      title: String(value("site_announcement_title", "") || ""),
      content: String(value("site_announcement_content", "") || ""),
      version: Number(value("site_announcement_version", 1)) || 1
    }
  };
}

async function update(input = {}) {
  const current = get();
  const appName = String(input.appName ?? current.appName).trim();
  if (!appName || appName.length > 120) throw new AppError(400, "admin.site_settings_invalid");

  const description = String(input.description ?? current.description).trim();
  if (description.length > 500) throw new AppError(400, "admin.site_settings_invalid");

  const theme = normalizeTheme(input.theme ?? current.theme);
  const language = normalizeLanguage(input.language ?? current.language);
  const maintenance = input.maintenance === undefined ? current.maintenance : input.maintenance === true;
  const requireEmailVerification =
    input.requireEmailVerification === undefined
      ? current.requireEmailVerification
      : input.requireEmailVerification === true;

  if (input.singleLoginSession !== undefined && typeof input.singleLoginSession !== "boolean")
    throw new AppError(400, "admin.site_settings_invalid");
  const singleLoginSession = input.singleLoginSession ?? current.singleLoginSession;
  // Trước khi tắt, thu hồi những phiên vốn đã mất hiệu lực trong chế độ một phiên.

  const announcementEnabled =
    input.announcementEnabled === undefined ? current.announcement.enabled : input.announcementEnabled === true;
  const announcementTitle = String(input.announcementTitle ?? current.announcement.title).trim();
  const announcementContent = String(input.announcementContent ?? current.announcement.content).trim();
  if (announcementTitle.length > 160 || announcementContent.length > 5000) {
    throw new AppError(400, "admin.site_announcement_invalid");
  }

  const announcementChanged =
    announcementEnabled !== current.announcement.enabled ||
    announcementTitle !== current.announcement.title ||
    announcementContent !== current.announcement.content;
  const announcementVersion = announcementChanged ? Date.now() : current.announcement.version;

  if (current.singleLoginSession && !singleLoginSession) await require("./sessionPolicy").enforce(true);
  await config.setMany([
    { key: "app_name", value: appName, type: "string", description: "Application display name" },
    { key: "site_title", value: appName, type: "string", description: "Site title" },
    { key: "siteDescription", value: description, type: "string", description: "Site description" },
    { key: "site_theme", value: theme, type: "string", description: "Default site theme" },
    { key: "site_language", value: language, type: "string", description: "Default site language" },
    { key: "maintenance", value: maintenance, type: "boolean", description: "Maintenance mode" },
    {
      key: "single_login_session",
      value: singleLoginSession,
      type: "boolean",
      description: "Only one active login session per account"
    },
    {
      key: "require_email_verification",
      value: requireEmailVerification,
      type: "boolean",
      description: "Require email verification for newly registered accounts"
    },
    {
      key: "site_announcement_enabled",
      value: announcementEnabled,
      type: "boolean",
      description: "Visitor announcement enabled",
      public: true
    },
    {
      key: "site_announcement_title",
      value: announcementTitle,
      type: "string",
      description: "Visitor announcement title",
      public: true
    },
    {
      key: "site_announcement_content",
      value: announcementContent,
      type: "string",
      description: "Visitor announcement content",
      public: true
    },
    {
      key: "site_announcement_version",
      value: announcementVersion,
      type: "number",
      description: "Visitor announcement version",
      public: true
    }
  ]);

  if (!current.singleLoginSession && singleLoginSession) await require("./sessionPolicy").enforce();
  return get();
}

function imageExtension(buffer, mime) {
  if (mime === "image/jpeg" && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return "jpg";
  if (
    mime === "image/png" &&
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "png";
  if (
    mime === "image/webp" &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "webp";
  return null;
}

async function updateLogo(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) throw new AppError(400, "admin.site_logo_invalid");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw new AppError(400, "admin.site_logo_too_large");
  const extension = imageExtension(buffer, match[1]);
  if (!extension) throw new AppError(400, "admin.site_logo_invalid");

  const directory = path.join(__dirname, "..", "public", "uploads", "site");
  await fs.mkdir(directory, { recursive: true });
  const filename = "logo-" + Date.now() + "." + extension;
  const target = path.join(directory, filename);
  await fs.writeFile(target, buffer);

  const oldLogo = String(config.get("site_logo", "") || "");
  try {
    await config.set("site_logo", "/uploads/site/" + filename, "string", "Site logo", true);
  } catch (error) {
    await fs.rm(target, { force: true }).catch(() => {});
    throw error;
  }

  if (oldLogo.startsWith("/uploads/site/")) {
    await fs.rm(path.join(directory, path.basename(oldLogo)), { force: true }).catch(() => {});
  }
  return get();
}

function isIco(buffer) {
  return (
    buffer.length >= 6 && buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 1 && buffer.readUInt16LE(4) > 0
  );
}

function pngBuffer(dataUrl, size) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) throw new AppError(400, "admin.site_favicon_invalid");
  const buffer = Buffer.from(match[1], "base64");
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (
    !buffer.length ||
    buffer.length > 2 * 1024 * 1024 ||
    buffer.length < 24 ||
    !buffer.subarray(0, 8).equals(signature) ||
    buffer.subarray(12, 16).toString("ascii") !== "IHDR" ||
    buffer.readUInt32BE(16) !== size ||
    buffer.readUInt32BE(20) !== size
  )
    throw new AppError(400, "admin.site_favicon_invalid");
  return buffer;
}

async function updateFavicon(dataUrl, pwa = {}) {
  const match =
    /^data:(?:image\/(?:x-icon|vnd\.microsoft\.icon)|application\/octet-stream)?;base64,([A-Za-z0-9+/=]+)$/.exec(
      String(dataUrl || "")
    );
  if (!match) throw new AppError(400, "admin.site_favicon_invalid");

  const buffer = Buffer.from(match[1], "base64");
  if (!buffer.length || buffer.length > 512 * 1024) throw new AppError(400, "admin.site_favicon_too_large");
  if (!isIco(buffer)) throw new AppError(400, "admin.site_favicon_invalid");

  const icons = {
    icon192: pngBuffer(pwa.icon192, 192),
    icon512: pngBuffer(pwa.icon512, 512),
    appleIcon: pngBuffer(pwa.appleIcon, 180)
  };
  const directory = path.join(__dirname, "..", "public", "uploads", "site");
  await fs.mkdir(directory, { recursive: true });

  const version = Date.now();
  const files = {
    favicon: "favicon-" + version + ".ico",
    icon192: "pwa-icon-192-" + version + ".png",
    icon512: "pwa-icon-512-" + version + ".png",
    appleIcon: "pwa-apple-180-" + version + ".png"
  };
  const written = [];
  try {
    for (const [key, filename] of Object.entries(files)) {
      await fs.writeFile(path.join(directory, filename), key === "favicon" ? buffer : icons[key]);
      written.push(filename);
    }

    const previous = get();
    await config.setMany([
      {
        key: "site_shortcut_icon",
        value: "/uploads/site/" + files.favicon,
        type: "string",
        description: "Site favicon",
        public: true
      },
      {
        key: "pwa_icon_192",
        value: "/uploads/site/" + files.icon192,
        type: "string",
        description: "PWA 192x192 icon",
        public: true
      },
      {
        key: "pwa_icon_512",
        value: "/uploads/site/" + files.icon512,
        type: "string",
        description: "PWA 512x512 icon",
        public: true
      },
      {
        key: "pwa_apple_icon",
        value: "/uploads/site/" + files.appleIcon,
        type: "string",
        description: "Apple touch icon",
        public: true
      },
      {
        key: "pwa_icon_version",
        value: version,
        type: "number",
        description: "PWA icon cache version",
        public: true
      }
    ]);

    const oldFiles = [previous.favicon, previous.pwa.icon192, previous.pwa.icon512, previous.pwa.appleIcon]
      .filter(item => String(item || "").startsWith("/uploads/site/"))
      .map(item => path.basename(item));
    await Promise.all(oldFiles.map(filename => fs.rm(path.join(directory, filename), { force: true }).catch(() => {})));
  } catch (error) {
    await Promise.all(written.map(filename => fs.rm(path.join(directory, filename), { force: true }).catch(() => {})));
    throw error;
  }
  return get();
}

module.exports = {
  THEMES,
  get LANGUAGES() {
    return require("./i18n")
      .languages()
      .map(item => item.code);
  },
  get,
  update,
  updateLogo,
  updateFavicon,
  normalizeTheme,
  normalizeLanguage
};
