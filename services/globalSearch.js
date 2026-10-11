/**
 * Chỉ mục tìm kiếm nhanh toàn hệ thống.
 * Không tìm dữ liệu riêng tư; chỉ trả về các destination mà tài khoản hiện tại có quyền mở.
 */
const Addon = require("../models/Addon");
const addonManager = require("./addons/manager");
const AppError = require("./appError");
const validation = require("./validation");

const discovery = require("./searchDiscovery");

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
  return discovery.coreItems(user, t);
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
  const items = [...coreItems(user, t), ...(await discovery.customPages(user, t)), ...(await addonItems(user, t))];

  return items
    .map(item => ({ ...item, _score: score(item, query) }))
    .filter(item => item._score > 0)
    .sort((a, b) => b._score - a._score || a.title.localeCompare(b.title))
    .slice(0, max)
    .map(({ keywords, _score, ...item }) => item);
}

module.exports = {
  normalize,
  score,
  coreItems,
  addonItems,
  search
};
