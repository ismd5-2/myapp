/**
 * Chỉ mục tìm kiếm nhanh toàn hệ thống.
 * Không tìm dữ liệu riêng tư; chỉ trả về các destination mà tài khoản hiện tại có quyền mở.
 */
const Addon = require("../models/Addon");
const addonManager = require("./addons/manager");
const AppError = require("./appError");
const validation = require("./validation");

const CORE_ITEMS = Object.freeze([
  {
    id: "home",
    titleKey: "nav.home",
    href: "/",
    kind: "navigation",
    icon: "ki-home",
    keywords: "trang chu home dashboard tong quan"
  },
  {
    id: "profile",
    titleKey: "nav.profile",
    href: "/profile",
    kind: "account",
    icon: "ki-profile-circle",
    keywords: "ho so profile account tai khoan"
  },
  {
    id: "security",
    titleKey: "pages.security",
    href: "/profile?tab=security",
    kind: "account",
    icon: "ki-shield-tick",
    keywords: "bao mat security password mat khau 2fa f2a login dang nhap"
  },
  {
    id: "notifications",
    titleKey: "pages.notifications",
    href: "/profile?tab=notifications",
    kind: "account",
    icon: "ki-notification",
    keywords: "thong bao notification email push in app"
  },
  {
    id: "activity",
    titleKey: "pages.activity",
    href: "/profile?tab=activity",
    kind: "account",
    icon: "ki-time",
    keywords: "hoat dong activity lich su bao mat session phien"
  },
  {
    id: "addons",
    titleKey: "addons.catalog",
    href: "/addons",
    kind: "utility",
    icon: "ki-element-11",
    keywords: "tien ich addon plugin ung dung cong cu"
  },
  {
    id: "addons-manage",
    titleKey: "addons.manage",
    href: "/addons/manage",
    kind: "utility",
    icon: "ki-setting-2",
    keywords: "quan ly tien ich addon plugin bat tat enable disable"
  }
]);

const ADMIN_ITEMS = Object.freeze(
  [
    ["admin", "nav.admin", "/admin", "ki-shield-tick", "quan tri admin dashboard"],
    [
      "analytics",
      "admin.analytics",
      "/admin?tab=analytics",
      "ki-chart-simple",
      "thong ke analytics truy cap visitor traffic"
    ],
    ["users", "admin.users", "/admin?tab=users", "ki-people", "nguoi dung users tai khoan role moderator admin"],
    [
      "site",
      "admin.site_settings",
      "/admin?tab=site",
      "ki-setting-3",
      "website cai dat site smtp theme maintenance bao tri"
    ],
    ["languages", "admin.languages", "/admin?tab=languages", "ki-abstract-26", "ngon ngu language localization dich"],
    ["configs", "admin.configs", "/admin?tab=configs", "ki-code", "cau hinh config key value"],
    ["tasks", "admin.tasks", "/admin?tab=tasks", "ki-check-square", "tac vu task center cleanup job"],
    [
      "updates",
      "search.admin_updates",
      "/admin?tab=updates",
      "ki-update-file",
      "cap nhat update version deploy rollback git github"
    ],
    ["health", "admin.health", "/admin?tab=health", "ki-pulse", "suc khoe he thong health cpu ram disk docker mongo"],
    ["logs", "admin.logs", "/admin?tab=logs", "ki-document", "nhat ky he thong logs error loi"],
    ["ssh", "admin.ssh", "/admin?tab=ssh", "ki-code", "ssh terminal command shell"],
    ["backups", "admin.backups", "/admin?tab=backups", "ki-cloud-download", "sao luu backup restore khoi phuc"],
    ["cron", "admin.cron", "/admin?tab=cron", "ki-calendar-tick", "cron lich task job dinh ky"],
    ["audit", "admin.audit", "/admin?tab=audit", "ki-notepad-edit", "audit nhat ky quan tri hanh dong"],
    ["emails", "admin.emails", "/admin?tab=emails", "ki-sms", "email mail lich su gui"],
    [
      "admin-notifications",
      "admin.notifications",
      "/admin?tab=notifications",
      "ki-notification",
      "gui thong bao notification user"
    ],
    ["admin-addons", "admin.addons", "/admin?tab=addons", "ki-element-11", "quan ly addon tien ich plugin"],
    ["layout", "admin.layout", "/admin?tab=layout", "ki-design", "giao dien layout header footer homepage"]
  ].map(([id, titleKey, href, icon, keywords]) => ({
    id: "admin-" + id,
    titleKey,
    href,
    kind: "admin",
    icon,
    keywords
  }))
);

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9/_?=&.-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function score(item, query) {
  const q = normalize(query);
  if (!q) return 0;
  const title = normalize(item.title);
  const description = normalize(item.description);
  const keywords = normalize(item.keywords);
  const haystack = [title, description, keywords, normalize(item.href)].filter(Boolean).join(" ");

  if (title === q) return 1000;
  if (title.startsWith(q)) return 900;
  if (title.includes(q)) return 800;
  if (keywords.includes(q)) return 700;
  if (description.includes(q)) return 650;

  const tokens = q.split(" ").filter(Boolean);
  if (tokens.length && tokens.every(token => haystack.includes(token))) {
    const titleHits = tokens.filter(token => title.includes(token)).length;
    return 500 + titleHits * 20;
  }
  return 0;
}

function translateItem(item, t) {
  return {
    id: item.id,
    title: item.title || t(item.titleKey),
    description: item.description || "",
    href: item.href,
    kind: item.kind,
    group: t("search.group_" + item.kind),
    icon: item.icon || "ki-magnifier",
    keywords: item.keywords || ""
  };
}

function coreItems(user, t) {
  const items = CORE_ITEMS.map(item => translateItem(item, t));
  if (user?.role === "admin") items.push(...ADMIN_ITEMS.map(item => translateItem(item, t)));
  return items;
}

async function addonItems(user, t) {
  const docs = await Addon.find({ enabled: true }).select("_id manifest access presentation enabled").lean();
  return docs
    .filter(doc => addonManager.allowed(doc, user))
    .map(doc => {
      const display = addonManager.display(doc);
      return {
        id: "addon-" + doc._id,
        title: display.name,
        description: display.description || "",
        href: "/addons/" + encodeURIComponent(doc._id),
        kind: "addon",
        group: t("search.group_addon"),
        icon: "ki-element-11",
        keywords: [doc._id, doc.manifest?.name, doc.manifest?.description].filter(Boolean).join(" ")
      };
    });
}

async function search(user, t, rawQuery, { limit = 12 } = {}) {
  const query = validation.text(rawQuery, { min: 1, max: 80 });
  if (!query) throw new AppError(400, "errors.validation");
  if (!user) throw new AppError(401, "errors.unauthorized");

  const max = validation.integer(limit, { min: 1, max: 20, fallback: 12 });
  const items = [...coreItems(user, t), ...(await addonItems(user, t))];

  return items
    .map(item => ({ ...item, _score: score(item, query) }))
    .filter(item => item._score > 0)
    .sort((a, b) => b._score - a._score || a.title.localeCompare(b.title))
    .slice(0, max)
    .map(({ keywords, _score, ...item }) => item);
}

module.exports = {
  CORE_ITEMS,
  ADMIN_ITEMS,
  normalize,
  score,
  coreItems,
  addonItems,
  search
};
