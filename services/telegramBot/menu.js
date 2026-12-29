"use strict";
const { z, ref, id, sensitive } = require("../zaloBot/common");
const label = n =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine(t => !sensitive.test(t) && !t.includes("\0"));
const pair = n => z.strictObject({ vi: label(n), en: label(n) });
const key = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);
const actions = [
  "page",
  "catalog",
  "orders",
  "profile",
  "wallet",
  "support",
  "language",
  "back",
  "home",
  "clear",
  "watchlist",
  "alerts",
  "referral",
  "terms",
  "privacy",
  "ai",
  "url"
];
const button = z.strictObject({
  title: pair(60),
  action: z.enum(actions),
  dest: z.string().max(300).default(""),
  style: z.enum(["", "primary", "success", "danger"]).default(""),
  linked: z.boolean().default(false),
  icon: z
    .string()
    .regex(/^(?:\d{1,24})?$/)
    .default("")
});
const page = z.strictObject({ key, text: pair(1800), rows: z.array(z.array(button).min(1).max(3)).min(1).max(10) });
const sku = z.string().trim().min(1).max(60);
const config = z.strictObject({
  pages: z.array(page).min(1).max(15),
  offers: z.array(z.strictObject({ sku, stars: z.number().int().min(0).max(10000) })).max(80),
  terms: pair(1500),
  privacy: pair(1500),
  faq: pair(1500),
  support: z
    .string()
    .regex(/^[a-zA-Z0-9_]{5,32}$/)
    .or(z.literal("")),
  sales: z.boolean(),
  wallet: z.boolean(),
  tickets: z.boolean(),
  campaigns: z.boolean(),
  ai: z.boolean(),
  source: z
    .string()
    .regex(/^(?:[a-f0-9]{24})?$/)
    .optional(),
  stock: z.boolean(),
  tracking: z.boolean()
});
function renderText(text, language, count) {
  return text.replaceAll("{language}", language).replaceAll("{count}", String(count));
}
function validate(input, origin) {
  const parsed = config.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].path.join(".") || "menu" };
  const data = parsed.data;
  if (Buffer.byteLength(JSON.stringify(data)) > 48000) return { error: "menu.size" };
  const pages = new Map(data.pages.map(p => [p.key, p]));
  if (!pages.has("home") || pages.size !== data.pages.length) return { error: "pages.home" };
  if (new Set(data.offers.map(o => o.sku)).size !== data.offers.length) return { error: "offers.sku" };
  if (
    data.sales &&
    (!data.support ||
      !data.offers.some(o => o.stars) ||
      data.terms.vi === defaults().terms.vi ||
      data.terms.en === defaults().terms.en)
  )
    return { error: "sales.support" };
  const seen = new Set(["home"]);
  for (const k of seen) {
    const p = pages.get(k);
    for (const language of ["en", "vi"]) {
      if (/[{}]/.test(renderText(p.text[language], language, data.offers.length)))
        return { error: k + ".text." + language };
    }
    for (const [i, row] of p.rows.entries())
      for (const [j, b] of row.entries()) {
        const path = k + "." + i + "." + j;
        if (b.action === "url" && b.linked) return { error: path };
        if (b.action === "page") {
          if (!pages.has(b.dest)) return { error: path };
          seen.add(b.dest);
        } else if (b.action === "url") {
          try {
            const u = new URL(b.dest);
            if (
              u.protocol !== "https:" ||
              u.origin !== origin ||
              u.username ||
              u.password ||
              u.search ||
              u.hash ||
              !/^\/(?:support|profile|privacy|terms|about)(?:\/)?$/.test(u.pathname)
            )
              return { error: path };
          } catch {
            return { error: path };
          }
        }
      }
  }
  for (const k of pages.keys()) if (!seen.has(k)) return { error: k + ".unreachable" };
  return { data };
}
function defaults() {
  const make = (vi, en, action, style = "") => ({
    title: { vi, en },
    action,
    style,
    dest: "",
    linked: false,
    icon: ""
  });
  return {
    pages: [
      {
        key: "home",
        text: { vi: "Chào bạn! Bạn muốn làm gì hôm nay?", en: "Welcome! How can we help today?" },
        rows: [
          [make("🛍 Mua nhanh", "🛍 Shop", "catalog", "success"), make("📦 Đơn mua", "📦 Orders", "orders")],
          [make("👤 Hồ sơ", "👤 Profile", "profile"), make("🌐 Ngôn ngữ", "🌐 Language", "language")],
          [make("💬 Hỗ trợ", "💬 Support", "support", "primary"), make("🔔 Thông báo", "🔔 Alerts", "alerts")],
          [make("📜 Điều khoản", "📜 Terms", "terms"), make("🔒 Riêng tư", "🔒 Privacy", "privacy")]
        ]
      }
    ],
    offers: [],
    terms: { vi: "Liên hệ hỗ trợ để biết điều kiện sử dụng.", en: "Contact support for service terms." },
    privacy: {
      vi: "Chỉ chia sẻ dữ liệu cần thiết. Dùng /stop để ngừng nhận tin.",
      en: "Only share necessary information. Use /stop to unsubscribe."
    },
    faq: { vi: "Xem Hồ sơ để liên kết tài khoản.", en: "Open Profile to link your account." },
    support: "",
    sales: false,
    wallet: false,
    tickets: false,
    campaigns: false,
    stock: false,
    ai: false,
    tracking: false
  };
}
function makeKeyboard(rows, state, lang) {
  state.actions = {};
  return {
    inline_keyboard: rows.map(row =>
      row.map(b => {
        const basic = {
          text: b.title ? b.title[lang] : b.text,
          ...(b.style && { style: b.style }),
          ...(b.icon && { icon_custom_emoji_id: b.icon })
        };
        if (b.action === "url") return { ...basic, url: b.dest };
        const code = "m1_" + id();
        state.actions[code] = {
          action: b.action,
          dest: b.dest || "",
          linked: !!b.linked,
          ...(b.search && { search: b.search })
        };
        return { ...basic, callback_data: code };
      })
    )
  };
}
function resolve(state, query, revision, release, now = Date.now()) {
  if (
    !state ||
    state.revision !== revision ||
    state.release !== release ||
    state.until <= now ||
    state.mid !== query.message?.message_id ||
    !/^m1_[\w-]{24}$/.test(query.data)
  )
    return null;
  return state.actions?.[query.data] || null;
}
const change = z.strictObject({
  bot: ref,
  version: z.number().int().nonnegative(),
  op: z.enum([
    "draft",
    "publish",
    "restore",
    "pause",
    "resume",
    "test",
    "campaign",
    "cancel",
    "refund",
    "reconcile",
    "inventory",
    "resolve"
  ]),
  menu: z.unknown().optional(),
  ref: z.string().max(80).optional(),
  reason: label(500).optional(),
  text: label(1200).optional(),
  when: z.number().int().optional(),
  offset: z.number().int().min(0).max(2147483547).optional(),
  quantity: z.number().int().min(0).max(1000000).optional()
});
module.exports = { renderText, defaults, validate, makeKeyboard, resolve, change, actions };
