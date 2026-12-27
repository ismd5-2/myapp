const editorPolicy = require("./adminEditorPolicy");
/**
 * Thiết lập website (tên, logo, theme, ngôn ngữ, bảo trì, thông báo chung).
 */
const config = require("./config");
const siteTime = require("./siteTime");
const AppError = require("./appError");
const storage = require("./storage");
const announcementTemplate = require("./announcementTemplate");
const registration = require("./registrationPolicy");

const THEMES = ["light", "dark", "system"];
const PAGE_LOADERS = ["metronic", "skeleton"];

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

function publicContactEmail(input) {
  if (typeof input !== "string") return "";
  const email = input.trim();
  return email.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email) ? email : "";
}

function get() {
  const appName = String(value("app_name", process.env.APP_NAME || "ISMD5") || "").trim() || "Application";
  return {
    appName,
    ...siteTime.settings(),
    description: String(value("siteDescription", value("site_description", appName)) || ""),
    contactEmail: publicContactEmail(value("site_public_contact_email", "")),
    logo: String(value("site_logo", "/media/logos/logo-2.svg") || "/media/logos/logo-2.svg"),
    favicon: String(value("site_shortcut_icon", "/media/logos/favicon.ico") || "/media/logos/favicon.ico"),
    pwa: {
      icon192: String(value("pwa_icon_192", "/pwa/icon-192.png") || "/pwa/icon-192.png"),
      icon512: String(value("pwa_icon_512", "/pwa/icon-512.png") || "/pwa/icon-512.png"),
      appleIcon: String(value("pwa_apple_icon", "/pwa/apple-touch-icon.png") || "/pwa/apple-touch-icon.png"),
      version: Number(value("pwa_icon_version", 1)) || 1
    },
    theme: normalizeTheme(value("site_theme", "system")),
    pageLoader: PAGE_LOADERS.includes(value("site_page_loader", "skeleton"))
      ? value("site_page_loader", "skeleton")
      : "skeleton",
    language: normalizeLanguage(value("site_language", "vi")),
    languages: require("./i18n")
      .languages()
      .map(({ code, name }) => ({ code, name })),
    maintenance: value("maintenance", false) === true,
    registrationEnabled: registration.enabled(),
    requireEmailVerification: value("require_email_verification", false) === true,
    singleLoginSession: require("./sessionPolicy").singleSession(),
    loginMethods: require("./loginMethodsSettings").adminSettings(),
    announcement: {
      enabled: value("site_announcement_enabled", false) === true,
      title: String(value("site_announcement_title", "") || ""),
      content: String(value("site_announcement_content", "") || ""),
      format: value("site_announcement_format", "text") === "template" ? "template" : "text",
      version: Number(value("site_announcement_version", 1)) || 1
    }
  };
}

async function update(input = {}, tx = null) {
  const current = get();
  const { timeZone = current.timeZone, dateTimeFormat = current.dateTimeFormat } = input;
  if (!siteTime.validZone(timeZone) || !siteTime.formats.includes(dateTimeFormat))
    throw new AppError(400, "admin.site_settings_invalid");
  const timeRecords = [];
  if (!tx || input.timeZone !== undefined)
    timeRecords.push({ key: "site_time_zone", value: timeZone, type: "string", description: "Website time zone" });
  if (!tx || input.dateTimeFormat !== undefined)
    timeRecords.push({
      key: "site_date_time_format",
      value: dateTimeFormat,
      type: "string",
      description: "Website date and time format"
    });
  // Both forms share the general revision. A time-only save must not rewrite unrelated website keys.
  if (
    tx?.scope === "general" &&
    timeRecords.length &&
    Object.keys(input).every(key => ["websiteRevision", "timeZone", "dateTimeFormat"].includes(key))
  ) {
    await config.setMany(timeRecords, tx);
    return get();
  }

  const appName = String(input.appName ?? current.appName).trim();
  if (!appName || appName.length > editorPolicy.cap(120)) throw new AppError(400, "admin.site_settings_invalid");

  const description = String(input.description ?? current.description).trim();
  if (description.length > editorPolicy.cap(500)) throw new AppError(400, "admin.site_settings_invalid");
  let contactRecord = [];
  if (input.contactEmail !== undefined) {
    if (
      typeof input.contactEmail !== "string" ||
      (input.contactEmail.trim() && !publicContactEmail(input.contactEmail))
    )
      throw new AppError(400, "admin.site_settings_invalid");
    contactRecord = [
      {
        key: "site_public_contact_email",
        value: publicContactEmail(input.contactEmail),
        type: "string",
        description: "Public contact email"
      }
    ];
  }

  const theme = normalizeTheme(input.theme ?? current.theme);
  const pageLoader = input.pageLoader ?? current.pageLoader;
  if (typeof pageLoader !== "string" || !PAGE_LOADERS.includes(pageLoader))
    throw new AppError(400, "admin.site_settings_invalid");
  const language = normalizeLanguage(input.language ?? current.language);
  const maintenance = input.maintenance === undefined ? current.maintenance : input.maintenance === true;
  if (input.registrationEnabled !== undefined && typeof input.registrationEnabled !== "boolean")
    throw new AppError(400, "admin.site_settings_invalid");
  const registrationEnabled = input.registrationEnabled ?? current.registrationEnabled;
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
  const announcementFormat = input.announcementFormat ?? current.announcement.format;
  if (!["text", "template"].includes(announcementFormat)) throw new AppError(400, "admin.site_announcement_invalid");
  if (announcementFormat === "template") await announcementTemplate.render(announcementContent, language);
  if (
    announcementTitle.length > editorPolicy.cap(160) ||
    announcementContent.length >
      editorPolicy.cap(announcementFormat === "template" ? announcementTemplate.MAX_CONTENT : 5000)
  ) {
    throw new AppError(400, "admin.site_announcement_invalid");
  }

  if (
    (input.announcementEnabled !== undefined && typeof input.announcementEnabled !== "boolean") ||
    (input.announcementReshow !== undefined && typeof input.announcementReshow !== "boolean") ||
    (announcementEnabled && !announcementContent)
  )
    throw new AppError(400, "admin.site_announcement_invalid");

  // Editing text preserves visitors' snooze choice. Re-enable or explicit republish resets it.
  const announcementChanged = announcementEnabled !== current.announcement.enabled || input.announcementReshow === true;
  const announcementVersion = announcementChanged
    ? Math.max(Date.now(), current.announcement.version + 1)
    : current.announcement.version;

  const loginRecords =
    input.loginMethods === undefined ? [] : require("./loginMethodsSettings").records(input.loginMethods);
  const telegramKey = loginRecords.find(record => record.key === "telegram_bot_token");
  if (telegramKey && (!tx || require("./websiteRevisions").scopeOf(telegramKey.key) === tx.scope)) {
    const ownership = require("./telegramBot/ownership");
    if (ownership.account(telegramKey.value)) await ownership.reserve("login", telegramKey.value);
  }
  const policy = !tx || tx.scope === "general";
  if (policy && current.singleLoginSession && !singleLoginSession) await require("./sessionPolicy").enforce(true);
  const records = [
    ...loginRecords,
    ...contactRecord,
    { key: "app_name", value: appName, type: "string", description: "Application display name" },
    { key: "site_title", value: appName, type: "string", description: "Site title" },
    { key: "siteDescription", value: description, type: "string", description: "Site description" },
    { key: "site_theme", value: theme, type: "string", description: "Default site theme" },
    { key: "site_page_loader", value: pageLoader, type: "string", description: "Global page loading effect" },
    ...timeRecords,
    { key: "site_language", value: language, type: "string", description: "Default site language" },
    { key: "maintenance", value: maintenance, type: "boolean", description: "Maintenance mode" },
    {
      key: "single_login_session",
      value: singleLoginSession,
      type: "boolean",
      description: "Only one active login session per account"
    },
    {
      key: "registration_enabled",
      value: registrationEnabled,
      type: "boolean",
      description: "Allow new member registration",
      public: true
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
    { key: "site_announcement_format", value: announcementFormat, type: "string", description: "Announcement format" },
    {
      key: "site_announcement_version",
      value: announcementVersion,
      type: "number",
      description: "Visitor announcement version",
      public: true
    }
  ];
  if (tx)
    await config.setMany(
      records.filter(item => require("./websiteRevisions").scopeOf(item.key) === tx.scope),
      tx
    );
  else await config.setMany(records);
  if (policy && !current.singleLoginSession && singleLoginSession) {
    const enforce = () => require("./sessionPolicy").enforce();
    if (tx) tx.afterCommit(enforce);
    else await enforce();
  }
  return get();
}

async function updateLogo(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) throw new AppError(400, "admin.site_logo_invalid");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > editorPolicy.cap(2 * 1024 * 1024))
    throw new AppError(400, "admin.site_logo_too_large");
  const extension = storage.imageExtension(buffer, match[1]);
  if (!extension) throw new AppError(400, "admin.site_logo_invalid");

  const stored = await storage.save("site", buffer, {
    name: "logo-" + Date.now() + "." + extension,
    maxBytes: 2 * 1024 * 1024
  });
  const oldLogo = String(config.get("site_logo", "") || "");
  try {
    await config.set("site_logo", stored.url, "string", "Site logo", true);
  } catch (error) {
    await storage.remove(stored.url, { namespace: "site" }).catch(() => {});
    throw error;
  }

  if (oldLogo.startsWith("/uploads/site/")) {
    await storage.remove(oldLogo, { namespace: "site" }).catch(() => {});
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
    buffer.length > editorPolicy.cap(2 * 1024 * 1024) ||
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
  if (!buffer.length || buffer.length > editorPolicy.cap(512 * 1024))
    throw new AppError(400, "admin.site_favicon_too_large");
  if (!isIco(buffer)) throw new AppError(400, "admin.site_favicon_invalid");

  const icons = {
    icon192: pngBuffer(pwa.icon192, 192),
    icon512: pngBuffer(pwa.icon512, 512),
    appleIcon: pngBuffer(pwa.appleIcon, 180)
  };
  const version = Date.now();
  const files = {
    favicon: "favicon-" + version + ".ico",
    icon192: "pwa-icon-192-" + version + ".png",
    icon512: "pwa-icon-512-" + version + ".png",
    appleIcon: "pwa-apple-180-" + version + ".png"
  };
  const stored = [];
  try {
    for (const [key, name] of Object.entries(files)) {
      stored.push(
        await storage.save("site", key === "favicon" ? buffer : icons[key], {
          name,
          maxBytes: 2 * 1024 * 1024
        })
      );
    }

    const byName = Object.fromEntries(stored.map(item => [item.name, item.url]));
    const previous = get();
    await config.setMany([
      {
        key: "site_shortcut_icon",
        value: byName[files.favicon],
        type: "string",
        description: "Site favicon",
        public: true
      },
      {
        key: "pwa_icon_192",
        value: byName[files.icon192],
        type: "string",
        description: "PWA 192x192 icon",
        public: true
      },
      {
        key: "pwa_icon_512",
        value: byName[files.icon512],
        type: "string",
        description: "PWA 512x512 icon",
        public: true
      },
      {
        key: "pwa_apple_icon",
        value: byName[files.appleIcon],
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

    const oldFiles = [previous.favicon, previous.pwa.icon192, previous.pwa.icon512, previous.pwa.appleIcon].filter(
      item => String(item || "").startsWith("/uploads/site/")
    );
    await Promise.all(oldFiles.map(item => storage.remove(item, { namespace: "site" }).catch(() => {})));
  } catch (error) {
    await Promise.all(stored.map(item => storage.remove(item.url, { namespace: "site" }).catch(() => {})));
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
  publicContactEmail,
  update,
  updateLogo,
  updateFavicon,
  normalizeTheme,
  normalizeLanguage
};
