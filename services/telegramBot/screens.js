"use strict";
const { hash, day, sensitive } = require("../zaloBot/common");
const { Target } = require("../../models/TelegramBot");
const { Thread, Watch } = require("../../models/TelegramStore");
const Product = require("../../models/CommerceProduct");
const Order = require("../../models/CommerceOrder");
const Wallet = require("../../models/Wallet");
const Ticket = require("../../models/SupportTicket");
const support = require("../support/tickets");
const settings = require("../support/settings");
const stars = require("./stars");
const { renderText } = require("./menu");
const { can } = require("../adminPermissions");
const { user: actor } = require("./access");
const needs = new Set([
  "wallet",
  "orders",
  "checkout",
  "buy",
  "enroll",
  "watch",
  "watchlist",
  "unwatch",
  "referral",
  "confirmTicket"
]);
const btn = (text, action, dest = "", style = "") => ({ text, action, dest, style });
const choice = (vi, en) => ({ vi, en });
const labels = { home: choice("Trang chủ", "Home"), back: choice("Quay lại", "Back"), more: choice("Tiếp", "Next") };
async function ticket(bot, target, user, state, key, lang) {
  const existing = await Thread.findById(target._id).lean();
  const input = { text: state.draft, requestKey: hash(key).slice(0, 36) };
  const active =
    existing &&
    (await Ticket.findOne({
      _id: existing.ticket,
      owner: user._id,
      status: { $nin: ["closed", "resolved"] },
      mergedInto: null
    })
      .select("_id")
      .lean());
  let row;
  if (active) row = await support.reply({ user }, String(active._id), input);
  else {
    const category = (await settings.get()).categories[0]?.id;
    row = await support.create(
      { user },
      { ...input, category, subject: "Telegram · " + (lang === "vi" ? "Yêu cầu hỗ trợ" : "Support request") },
      lang
    );
    await Thread.updateOne(
      { _id: target._id },
      {
        $set: {
          ticket: row.id,
          bot: bot._id,
          target: target._id,
          cursor: new Date(0),
          expires: new Date(Date.now() + 30 * day)
        }
      },
      { upsert: true }
    );
  }
  return row.code;
}
async function render(ctx, cmd) {
  const { bot, chat, target, user, state, key } = ctx;
  const store = bot.store,
    c = store.live;
  const lang = state.lang === "en" ? "en" : "vi";
  const t = (vi, en) => (lang === "vi" ? vi : en);
  const link = t(
    "Mở Hồ sơ → Thông báo → Telegram trên website để liên kết và xác nhận tài khoản.",
    "Open Profile → Notifications → Telegram on the website to link and verify your account."
  );
  const back = [btn("‹ " + labels.back[lang], "back"), btn("⌂ " + labels.home[lang], "home")];
  let { action, dest = "" } = cmd;
  let text = t("Tính năng chưa khả dụng.", "Unavailable."),
    rows = [];
  const owner = await actor(bot.owner);
  const commerce = can(owner, "commerce.read");
  const filter = {
    active: true,
    kind: { $in: ["digital", "service"] },
    _trash: { $exists: false },
    sku: { $in: c.offers.map(o => o.sku) }
  };
  if (action === "wallet" && !can(owner, "wallets.read")) return { text, rows: [back] };
  if (["compose", "previewTicket", "confirmTicket"].includes(action) && !can(owner, "support.write"))
    return { text, rows: [back] };
  if ((needs.has(action) || cmd.linked) && !target) return { text: link, rows: [back] };
  if (action === "language") {
    state.lang = lang === "vi" ? "en" : "vi";
    if (target) await Target.updateOne({ _id: target._id }, { $set: { storeLanguage: state.lang } });
    return render(ctx, { action: "home" });
  }
  if (action === "home" || action === "page") {
    const page = c.pages.find(p => p.key === (action === "home" ? "home" : dest));
    if (page) {
      text = renderText(page.text[lang], lang, c.offers.length);
      rows = page.rows
        .map(row =>
          row.filter(
            b =>
              !(["wallet", "ai", "referral"].includes(b.action) && !c[b.action === "referral" ? "tracking" : b.action])
          )
        )
        .filter(row => row.length);
    }
  } else if (action === "catalog" && commerce) {
    const index = Number(dest) || 0;
    const products = await Product.find(filter).select("sku name availableUnits holds stockUntil").limit(80).lean();
    const term = (cmd.search || "").trim().toLowerCase();
    const list = c.offers
      .map(o => products.find(p => p.sku === o.sku))
      .filter(p => p && (!term || (p.sku + " " + p.name).toLowerCase().includes(term)));
    text =
      t("🛍 Danh mục", "🛍 Catalog") + " · " + list.length + t("\nTìm bằng /shop từ khóa", "\nSearch with /shop keyword");
    rows = list
      .slice(index, index + 6)
      .map(p => [btn(p.name.slice(0, 52) + (stars.available(p) < 1 ? " · ⏳" : ""), "detail", String(p._id))]);
    if (index + 6 < list.length)
      rows.push([{ ...btn(labels.more[lang] + " ›", "catalog", String(index + 6)), search: term }]);
  } else if (["detail", "checkout", "buy", "watch"].includes(action) && commerce) {
    const [pid, revision] = dest.split(".");
    const p = await Product.findOne({ ...filter, _id: pid }).lean();
    if (p && (!revision || String(p.revision) === revision)) {
      const amount = stars.eligible(store, p);
      text = (p.name + "\n" + p.description).slice(0, 1800);
      if (stars.available(p) < 1) {
        text += "\n" + t("Tạm hết hàng", "Out of stock");
        if (c.stock && action === "watch") {
          await Watch.updateOne(
            { _id: hash(target._id, pid) },
            { $set: { bot: bot._id, target: target._id, product: p._id, expires: new Date(Date.now() + 30 * day) } },
            { upsert: true }
          );
          text += " ✓";
        } else if (c.stock) rows.push([btn(t("Báo khi có hàng", "Notify me"), "watch", pid)]);
      } else if (amount && can(owner, "commerce.write")) {
        text += "\n⭐ " + amount + " XTR";
        if (action === "checkout") {
          text += "\n\n" + c.terms[lang];
          rows.push([btn(t("Đồng ý và nhận hóa đơn", "Agree and get invoice"), "buy", dest, "success")]);
        } else if (action === "buy") {
          const ok = await stars.invoice(bot, chat, target, p, amount, key.slice(0, 32));
          text = ok
            ? t("Kiểm tra hóa đơn bên dưới.", "Check your invoice below.")
            : t("Kiểm tra hóa đơn trước khi thử lại.", "Check for an invoice before retrying.");
        } else rows.push([btn(t("Thanh toán", "Checkout"), "checkout", pid + "." + p.revision, "primary")]);
      }
    }
  } else if (action === "orders" && commerce) {
    const items = await Order.find({ user: user._id, ...(dest && { _id: { $lt: dest } }) })
      .select("reference status total currency")
      .sort({ _id: -1 })
      .limit(6)
      .lean();
    text =
      t("Đơn mua", "Orders") +
      "\n" +
      (items
        .slice(0, 5)
        .map(o => o.reference.slice(-8) + " · " + o.total + " " + o.currency + " · " + o.status)
        .join("\n") || "—");
    if (items.length > 5) rows.push([btn(labels.more[lang], "orders", String(items[4]._id))]);
  } else if (action === "profile") {
    text = target
      ? t(
          "Đã liên kết tài khoản. Hủy liên kết trong Hồ sơ trên website.",
          "Account linked. Unlink in your profile on the website."
        )
      : link;
    if (c.wallet && target) rows.push([btn(t("Hiện số dư", "Show balance"), "wallet")]);
  } else if (action === "wallet" && c.wallet && !target.topics.includes("wallet"))
    text = t(
      "Bật chủ đề Ví trong Hồ sơ → Thông báo → Telegram trước.",
      "Enable the Wallet topic in Profile → Notifications → Telegram first."
    );
  else if (action === "wallet" && c.wallet && target.topics.includes("wallet")) {
    const wallet = await Wallet.findOne({ user: user._id }).select("balance").lean();
    text = t("Ví cá nhân", "Personal wallet") + " · " + (wallet?.balance || 0) + " VND";
  } else if (action === "faq") text = c.faq[lang];
  else if (action === "terms" || action === "privacy") text = c[action][lang];
  else if (action === "support" || action === "paysupport") {
    text = c.faq[lang] + (c.support ? "\n@" + c.support : "");
    if (!target) text += "\n" + link;
    if (c.tickets && target) rows.push([btn(t("Nhắn nhân viên", "Contact staff"), "compose")]);
    if (c.ai && bot.mcp) rows.push([btn("AI", "ai")]);
  } else if (action === "ai" && c.ai && bot.mcp) {
    text = t(
      "Dùng /ai on để đồng ý gửi tin nhắn tiếp theo cho ứng dụng AI hỗ trợ. Dùng /ai off để dừng. Không gửi thông tin bí mật.",
      "Use /ai on to consent to forwarding subsequent messages to the AI support app. Use /ai off to stop. Do not send secrets."
    );
  } else if (action === "compose" && c.tickets && target) {
    state.compose = true;
    text = t(
      "Nhập tin nhắn để xem trước. Không gửi mã đăng nhập. /cancel để hủy.",
      "Type a message to preview. Never send login codes. /cancel to cancel."
    );
  } else if (action === "previewTicket" && c.tickets && target) {
    if (dest && !sensitive.test(dest)) {
      state.draft = dest;
      text = t("Gửi nội dung này đến nhân viên?", "Send to support?") + "\n" + dest;
      rows.push([btn(t("Xác nhận", "Confirm"), "confirmTicket", "", "success")]);
    }
  } else if (action === "confirmTicket" && c.tickets && state.draft) {
    text = "✓ #" + (await ticket(bot, target, user, state, key, lang));
    delete state.draft;
  } else if (["alerts", "enroll"].includes(action) && c.campaigns) {
    if (action === "enroll") {
      const on = dest === "on";
      await Target.updateOne(
        { _id: target._id, state: "active" },
        { $set: { storeAlerts: on, storeConsentAt: new Date() } }
      );
      target.storeAlerts = on;
    }
    text = t(
      "Nhận tin từ cửa hàng này? Dừng bất cứ lúc nào bằng /stop.",
      "Receive news from this shop? Unsubscribe with /stop."
    );
    rows.push([
      target?.storeAlerts
        ? btn(t("Hủy nhận", "Unsubscribe"), "enroll", "off")
        : btn(t("Đồng ý nhận tin", "Subscribe"), "enroll", "on")
    ]);
  } else if (action === "referral" && c.tracking) {
    const code = hash("invite", target._id).slice(0, 24);
    await Target.updateOne({ _id: target._id }, { $set: { storeCode: code } });
    text = "https://t.me/" + bot.username + "?start=r_" + code;
  } else if (["watchlist", "unwatch"].includes(action)) {
    if (dest) await Watch.deleteOne({ _id: dest, target: target._id });
    const list = await Watch.find({ target: target._id }).limit(8).lean();
    text = t("Chọn để bỏ theo dõi", "Select to stop watching") + " · " + list.length;
    for (const w of list) {
      const p = await Product.findOne({ ...filter, _id: w.product }).lean();
      if (p) rows.push([btn("× " + p.name.slice(0, 50), "unwatch", w._id)]);
    }
  }
  if (action !== "home") rows.push(back);
  return { text, rows };
}
module.exports = { render };
