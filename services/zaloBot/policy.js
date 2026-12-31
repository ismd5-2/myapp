"use strict";
const { forChannels } = require("./channels");
const controlsByChannel = require("./controls");
const { z, text, ref, sensitive, message } = require("./common");
const metersByChannel = require("./meters");
const assetsByChannel = require("./assets");

const media = require("./media");
module.exports = forChannels(({ channel, label, models, select }) => {
  const controls = select(controlsByChannel);
  const meters = select(metersByChannel);
  const assets = select(assetsByChannel);
  const ints = (min, max) => z.number().int().min(min).max(max);
  const bool = z.boolean();
  const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
  const aliasDomain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const validHost = h =>
    aliasDomain.test(h) &&
    !/(?:^|\.)xn--|(?:^|\.)(?:bit\.ly|t\.co|tinyurl\.com|is\.gd|buff\.ly|shorturl\.at|goo\.gl|ow\.ly|cutt\.ly|rb\.gy)$/i.test(
      h
    );
  const domains = z
    .array(
      z
        .string()
        .max(253)
        .refine(h => validHost(h.replace(/^\*\./, "")))
    )
    .max(32);
  const schema = z
    .strictObject({
      mode: z.enum(["manual", "conditional", "auto"]),
      readIncoming: bool,
      rawWebhook: bool.optional(),
      ackIncoming: bool,
      allowReply: bool,
      allowInitiate: bool,
      stopped: bool,
      audience: z.enum(["off", "linked", "guests"]),
      privateNotice: message.refine(v => v.length <= 500 && v === v.trim()).optional(),
      perMinute: ints(1, 30),
      perDay: ints(1, 10000),
      maxPending: ints(1, 50),
      repeatSeconds: ints(0, 86400),
      days: z.array(ints(0, 6)).min(1).max(7),
      start: hhmm,
      end: hhmm,
      timezone: z
        .string()
        .min(1)
        .max(64)
        .refine(zone => {
          try {
            new Intl.DateTimeFormat("en", { timeZone: zone });
            return true;
          } catch {
            return false;
          }
        }),
      historyDays: z.union([z.literal(0), z.literal(1), z.literal(7)]),
      reviewContacts: bool,
      reviewPayments: bool,
      reviewPersonal: bool,
      keywords: z.array(z.string().trim().min(1).max(60)).max(30),
      domains,
      autoDomains: domains,
      incomingTypes: z
        .array(z.enum(channel === "zalo" ? media.inboundTypes : ["image", "sticker", "file", "voice"]))
        .max(5)
        .optional(),
      upload: bool.optional(),
      library: bool.optional(),
      richText: bool.optional(),
      typing: bool.optional(),
      botInfo: bool.optional(),
      transcribe: bool.optional(),
      types: z
        .array(
          z.enum(
            channel === "zalo" ? ["text", "sticker", ...media.formats] : ["text", "sticker", ...media.telegramFormats]
          )
        )
        .min(1)
        .max(32)
    })
    .refine(
      p =>
        (!p.privateNotice || (p.audience !== "off" && p.allowReply)) &&
        (p.readIncoming || (!p.ackIncoming && !p.allowReply && !p.rawWebhook && !p.incomingTypes?.length)) &&
        (!p.transcribe || p.incomingTypes?.includes("voice")) &&
        (!p.incomingTypes || new Set(p.incomingTypes).size === p.incomingTypes.length) &&
        (!(p.upload || p.library || p.typing || p.richText) || p.allowInitiate || p.allowReply) &&
        p.autoDomains.every(d => p.domains.includes(d)) &&
        [p.days, p.types, p.domains, p.autoDomains].every(items => new Set(items).size === items.length)
    );
  const defaults = bot => ({
    mode: "manual",
    readIncoming: false,
    ackIncoming: false,
    allowReply: false,
    allowInitiate: true,
    stopped: false,
    audience: "off",
    perMinute: bot.groupRate,
    perDay: bot.daily,
    maxPending: 5,
    repeatSeconds: 60,
    days: [0, 1, 2, 3, 4, 5, 6],
    start: "00:00",
    end: "00:00",
    timezone: "Asia/Ho_Chi_Minh",
    historyDays: 0,
    reviewContacts: true,
    reviewPayments: true,
    reviewPersonal: true,
    keywords: [],
    domains: [],
    autoDomains: [],
    types: ["text"]
  });
  const flags = controls.read;
  const minute = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function nextOpen(p, now) {
    if (p.days.length === 7 && p.start === p.end) return null;
    const clock = new Intl.DateTimeFormat("en-US", {
      timeZone: p.timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    });
    const start = minute(p.start),
      end = minute(p.end);
    // Iterate actual instants so even skipped/repeated wall times are unambiguous.
    const begin = Math.floor(now / 60000) * 60000;
    for (let time = begin; time <= begin + 9 * 86400000;) {
      const fields = Object.fromEntries(clock.formatToParts(time).map(v => [v.type, v.value]));
      const today = weekdays.indexOf(fields.weekday);
      const m = Number(fields.hour) * 60 + Number(fields.minute);
      const overnight = start > end;
      const which = overnight && m < end ? (today + 6) % 7 : today;
      const open = start === end || (overnight ? m >= start || m < end : m >= start && m < end);
      if (open && p.days.includes(which)) return time === begin ? null : new Date(time).toISOString();
      time += 60000;
    }
    throw new Error("invalid_schedule");
  }
  const block = reason => ({ decision: "block", reason });
  const review = reason => ({ decision: "review", reason });
  const folded = value =>
    value
      .normalize("NFKD")
      .toLowerCase()
      .replace(/đ/g, "d")
      .replace(/[\p{M}\u200d]/gu, "");
  const allowed = (host, rules) => rules.some(h => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
  function linkCheck(value, p, features) {
    let reviewLink = false;
    for (const token of value.split(/\s+/)) {
      if (!/(?:[.:]\/*[a-z]|[。．｡]|\/\/|(?:[\p{L}\d-]+\.)+[\p{L}\d]{2,})/iu.test(token)) continue;
      if (/^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i.test(token)) continue;
      const match = /^https:\/\/([a-z0-9.-]+)(?:[/?#][^\s\\]*)?$/i.exec(token);
      if (!match || !features.links || !validHost(match[1].toLowerCase())) return block("link");
      try {
        const u = new URL(token);
        if (u.hostname !== match[1].toLowerCase() || !allowed(u.hostname, p.domains)) return block("link");
        const decoded = decodeURIComponent(token);
        if (
          /(?:https?:\/\/|[\p{C}\\]|%[0-9a-f]{2})/iu.test(decoded.slice(8)) ||
          sensitive.test(decoded) ||
          /[?&#](?:key|signature|code|auth|access_token|sig|sessionid)=/i.test(decoded)
        )
          return block("secret");
        if (!allowed(u.hostname, p.autoDomains)) reviewLink = true;
      } catch {
        return block("link");
      }
    }
    return reviewLink ? review("link") : null;
  }
  function classify(policy, payload, asset = null, features = controls.defaults()) {
    const value = payload.text ?? "";
    if (
      (payload.parse_mode || payload.text_styles) &&
      (!policy.richText || !(channel === "telegram" ? media.validTelegramStyle(payload) : media.validStyle(payload)))
    )
      return block("type");
    if ((!asset || value !== "") && !text.safeParse(value).success) return block("content");
    const normalized = value.normalize("NFKC").replace(/\u200d/g, "");
    if (
      sensitive.test(normalized) ||
      /(?:\botp\b|ma (?:xac minh|xac thuc|dang nhap|bao mat)|mat khau|@tat ca\b)/i.test(folded(normalized))
    )
      return block("secret");
    if (
      !policy.types.includes(asset?.format || "text") ||
      (asset && value && (asset.format === "sticker" || (channel === "zalo" && asset.format === "aac")))
    )
      return block("type");
    if (channel === "telegram" && asset && value.length > 1024) return block("content");
    if (asset && !features.media) return block("disabled");
    const links = linkCheck(normalized, policy, features);
    if (links?.decision === "block") return links;
    if (policy.mode === "conditional" && (payload.parse_mode || payload.text_styles)) return review("manual");
    if (asset?.generated && policy.mode !== "auto") return review("asset");
    if (policy.mode === "manual") return review("manual");
    if (!features.auto) return review("disabled");
    if (policy.mode === "conditional") {
      if (links) return links;
      if (asset && !asset.automatic) return review("asset");
      const simple = folded(value);
      if (
        policy.reviewPayments &&
        /\b(?:chuyen (?:tien|khoan)|thanh toan|stk|tien coc|dat coc|gui tien|quet (?:ma )?qr|tai khoan ngan hang|payment|pay|transfer|deposit|wire|vnd|usd)\b|[$€₫]/i.test(
          simple
        )
      )
        return review("payment");
      if (
        policy.reviewContacts &&
        /(?:\d[\s()+.-]*){7,}|[\w.+-]+@[\w.-]+|\b(?:phone|sdt|so dien thoai|email|lien he|whatsapp|telegram)\b/i.test(
          simple
        )
      )
        return review("contact");
      if (
        policy.reviewPersonal &&
        /\b(?:cccd|cmnd|dia chi|ngay sinh|ho chieu|passport|address|birthday|can cuoc|ma so thue|so the|the tin dung|id card)\b/i.test(
          simple
        )
      )
        return review("personal");
      if (policy.keywords.some(w => simple.includes(folded(w)))) return review("keyword");
      if (
        value &&
        (!/\p{L}/u.test(value) ||
          /[^\p{Script=Latin}\p{M}\p{P}\p{N}\p{S}\s\u200d]/u.test(value) ||
          /\S{100}/.test(value))
      )
        return review("uncertain");
    }
    return { decision: "allow", reason: "automatic" };
  }
  const body = z.strictObject({
    ...(channel === "zalo" ? media.rich : media.telegramRich),
    text: text.optional(),
    assetRef: ref.optional()
  });
  async function evaluate(ctx) {
    const { bot, target, client, policy: p, payload, row, template, replyToMessageRef } = ctx;
    const now = ctx.now ?? Date.now();
    if (
      !schema.safeParse(p).success ||
      !target ||
      !client ||
      !bot?.mcp ||
      !bot.active ||
      !bot.verified ||
      String(client.owner) !== String(bot.owner) ||
      String(target.owner) !== String(bot.owner) ||
      target.bot !== bot._id ||
      target.state !== "active" ||
      (target.kind === "GROUP" && !bot.groups)
    )
      return block("permission");
    const features = await flags();
    if (p.stopped || features.stopped) return block("stopped");
    if (
      !template &&
      (replyToMessageRef || row?.replyToMessageRef ? !p.allowReply : !p.allowInitiate || target.kind === "PRIVATE")
    )
      return block("permission");
    if (!body.safeParse(payload).success) return block("content");
    let asset;
    if (payload.assetRef) {
      if (!features.media) return block("disabled");
      asset = await assets.get({ bot, target, client, assetRef: payload.assetRef, digest: row?.assetHash });
      if (!asset || (asset.generated && !p.upload)) return block("asset");
      if (ctx.family && media.family(asset.format, channel) !== ctx.family) return block("type");
    }
    const verdict = template ? { decision: "allow", reason: "template" } : classify(p, payload, asset, features);
    if (verdict.decision === "block") return verdict;
    const nextOpenAt = nextOpen(p, now);
    if (nextOpenAt) return { ...block("closed"), nextOpenAt };
    const denied = await meters.unavailable({ ...ctx, now }, verdict.decision === "review");
    if (denied) return block(denied);
    return asset
      ? { ...verdict, assetHash: asset.digest, assetAlias: asset.alias, assetFormat: asset.format }
      : verdict;
  }
  return { schema, defaults, flags, classify, nextOpen, evaluate, remaining: meters.remaining };
});
