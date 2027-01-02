"use strict";
const AppError = require("../appError");
const { Work, Agent, Message, Consent } = require("../../models/Facebook");
const accounts = require("./accounts");
const pipe = require("./mailbox");
const inbox = require("./inbox");
const { id, wrap, unwrap, day } = require("../zaloBot/common");
const { visible, check, key, settings, has, classify } = require("./agentPolicy");
const { hash } = require("./config");
const media = require("../zaloBot/media");
const transport = require("../egress/transport");
const blocks = Symbol("facebook content");
const { maxBytes: max, maxBase64, reserve } = require("../mcp/attachmentLimits");
const segments = require("./segments");
async function run(cfg, client, name, values, confirmed, row, guard, management = false) {
  const saved = await accounts.read(),
    p = await settings(cfg);
  check(cfg.session && (await guard()));
  const agent = {
    ...inbox.scope(client),
    version: cfg.version,
    policyRevision: p.revision,
    messageRef: row?.messageRef,
    revision: row?.revision || 1,
    management,
    interaction: confirmed && !management
  };
  const result = await pipe.dispatch(saved, { slot: cfg.slot, name, values, confirmed }, { agent, authorize: guard });
  if (row) await inbox.one(client, row.messageRef, management);
  return name === "download" ? result.output : JSON.parse(result.output);
}
async function interact(cfg, client, args, name, guard) {
  const row = await inbox.one(client, args.messageRef);
  const target = unwrap(row.target);
  const secure = row.mode === "e2ee",
    go = cfg.session?.e2ee;
  check(!row.group && (!secure || go));
  let action, values;
  if (name === "facebook_react") {
    const emoji = args.emoji;
    if (secure) {
      action = "secureReact";
      values = { peer: target.peer, sender: target.peer, message: target.mid, ...(!args.remove && { emoji }) };
    } else if (go) {
      action = "goReact";
      values = { thread: target.peer, message: target.mid, ...(!args.remove && { emoji }) };
    } else {
      action = args.remove ? "unreact" : "react";
      values = { message: target.mid, emoji };
    }
  } else if (name === "facebook_chat_action") {
    check(go);
    action = secure ? "secureTyping" : "typing";
    values = { enabled: args.enabled, ...(secure ? { peer: target.peer } : { thread: target.peer, isGroup: false }) };
  } else {
    check(go && !secure);
    action = "markRead";
    values = { thread: target.peer, timestamp: +row.sentAt };
  }
  await run(cfg, client, action, values, true, row, guard);
  return { ok: true };
}
function productRef(cfg, product) {
  return hash(key(cfg), product).slice(0, 24);
}
async function info(cfg, client, name, args, guard) {
  if (name === "facebook_requests_summary") {
    const v = await run(cfg, client, "requests", {}, false, null, guard);
    check(Number.isInteger(v.data?.total_count));
    return { count: v.data.total_count };
  }
  if (name === "facebook_notifications_digest") {
    const v = await run(cfg, client, "notifications", {}, false, null, guard);
    return {
      notifications: v.NotificationResults.slice(0, 15)
        .map(t => classify(t)?.text)
        .filter(Boolean)
    };
  }
  const p = await settings(cfg);
  const product = p.products.find(v => productRef(cfg, v) === args.productRef);
  check(product);
  const { data } = await run(cfg, client, "product", { product }, false, null, guard);
  const price = String(data.productPrice.price),
    currency = data.productPrice.currency;
  check(/^\d{1,15}(\.\d{1,5})?$/.test(price) && /^[A-Z]{3}$/.test(currency));
  return {
    title: classify(data.productName)?.text || "",
    description: classify(data.productDescription || "")?.text || "",
    price,
    currency
  };
}
function fileType(bytes, type) {
  if (bytes.subarray(0, 4).toString() === "OggS") return { format: "ogg", mime: "audio/ogg" };
  const format = ["png", "jpg", "webp", "pdf", "wav", "aac", "mp3", "mp4"].find(f =>
    f === "aac" ? bytes[0] === 255 && (bytes[1] & 0xf6) === 0xf0 : media.signature(f, bytes)
  );
  check(format);
  if (format === "mp4" && ["voice", "audio"].includes(type)) return { format: "m4a", mime: "audio/mp4" };
  return { format, mime: media.mime[format] };
}
async function asset(cfg, input, client) {
  const { name, data, kind } = input;
  check(/^[\p{L}\p{N} _().-]{1,100}$/u.test(name) && !name.startsWith(".") && data.length <= maxBase64);
  const bytes = Buffer.from(data, "base64");
  check(bytes.length && bytes.length <= max && bytes.toString("base64") === data);
  if (client && !(await reserve(client, bytes.length))) throw new AppError(429, "mcp.fbAssetQuota");
  const { format, mime } = fileType(bytes, kind.toLowerCase());
  check(
    {
      Image: ["png", "jpg", "webp"],
      Video: ["mp4"],
      Sticker: ["webp"],
      Audio: ["ogg", "wav", "mp3", "aac", "m4a"],
      Document: ["pdf"]
    }[kind]?.includes(format)
  );
  check(name.toLowerCase().endsWith("." + format) || (format === "jpg" && name.toLowerCase().endsWith(".jpeg")));
  if (media.pictures.includes(format)) input.data = (await media.normalize(bytes, format)).base64;
  else if (format === "pdf" || format === "aac") await require("../zaloBot/assets").validate({ format, base64: data });
  else if (format === "ogg") check(media.signature("ogg", bytes));
  else if (format === "wav")
    check(
      bytes.length >= 44 &&
        bytes.readUInt32LE(4) + 8 === bytes.length &&
        bytes.includes("fmt ") &&
        bytes.includes("data")
    );
  else if (format === "mp4" || format === "m4a")
    check(
      bytes.includes("moov") &&
        bytes.includes("mdat") &&
        (format === "mp4" ? bytes.includes("vide") : bytes.includes("soun") && !bytes.includes("vide"))
    );
  else if (format === "mp3")
    check(bytes.length > 10 && bytes.some((b, i) => b === 255 && (bytes[i + 1] & 0xe6) === 0xe2));
  const match = { ...visible(cfg), kind: "asset" };
  check((await Work.countDocuments(match)) < 20);
  const ref = id();
  const expires = new Date(Date.now() + 30 * day);
  // Listing the library reads up to 20 entries. Keep their inline metadata small.
  const { base64, ...stored } = await segments.persist(cfg.owner, expires, { base64: input.data }, 64 * 1024);
  const file = { name, mime, ...(base64 ? { data: base64 } : stored) };
  await Work.create({
    _id: ref,
    ...match,
    stage: "ready",
    created: new Date(),
    expires,
    sealed: wrap({ kind, file })
  });
  return ref;
}
async function assets(cfg) {
  const entries = await Work.find({ ...visible(cfg), kind: "asset", expires: { $gt: new Date() } })
    .select("+sealed")
    .limit(20)
    .lean();
  return entries.map(r => {
    const { file, kind } = unwrap(r.sealed);
    return { assetRef: r._id, kind, name: file.name, expiresAt: r.expires.toISOString() };
  });
}
async function transcribe(bytes, format, mime, guard) {
  const endpoint = process.env.FACEBOOK_TRANSCRIBE_URL;
  check(endpoint);
  const url = media.checkedUrl(endpoint, [new URL(endpoint).hostname]);
  const boundary = id(),
    body = Buffer.concat([
      Buffer.from(
        "--" +
          boundary +
          '\r\nContent-Disposition: form-data; name="file"; filename="voice.' +
          format +
          '"\r\nContent-Type: ' +
          mime +
          "\r\n\r\n"
      ),
      bytes,
      Buffer.from("\r\n--" + boundary + "--\r\n")
    ]);
  const headers = { "content-type": "multipart/form-data; boundary=" + boundary, "content-length": body.length };
  if (process.env.FACEBOOK_TRANSCRIBE_KEY) headers.authorization = "Bearer " + process.env.FACEBOOK_TRANSCRIBE_KEY;
  const signal = AbortSignal.timeout(22000);
  const agent =
    (await transport.agent("facebook", true, signal)) || transport.agentFor(true, [null], "facebook", signal);
  check(await guard());
  const response = await transport.fetchJSON(url, { method: "POST", signal, headers, body }, agent);
  check(response.ok);
  const transcript = classify((await response.json()).text)?.text;
  check(transcript);
  return { transcript };
}
async function fileSource(client, { messageRef, attachmentRef }) {
  check(has(client, "media") || client.facebookAttachments);
  const row = await inbox.one(client, messageRef);
  const idx = row.attachments?.findIndex(f => f.attachmentRef === attachmentRef);
  const f =
    row.mode === "page"
      ? await inbox.attachment(client, attachmentRef, messageRef)
      : idx >= 0 && unwrap(row.media)[idx];
  check(f);
  return {
    item: f,
    receivedAt: row.receivedAt,
    expires: row.expires,
    fetch: async (cfg, guard) =>
      f.reference
        ? Buffer.from(await run(cfg, client, "download", { reference: f.reference }, false, row, guard), "base64")
        : media.download(f.url, ["*.fbcdn.net", "*.fbsbx.com"], max, "facebook")
  };
}
async function readFile(cfg, client, { messageRef, attachmentRef }, speech, guard) {
  const source = await fileSource(client, { messageRef, attachmentRef });
  const f = source.item,
    bytes = await source.fetch(cfg, guard);
  check(bytes.length && bytes.length <= max);
  const { format, mime } = fileType(bytes, f.type);
  const recheck = async () => !!(await inbox.one(client, messageRef)) && (await guard());
  let result;
  if (speech) {
    check(mime.startsWith("audio/") && ["audio", "voice"].includes(f.type));
    result = await transcribe(bytes, format, mime, recheck);
  } else {
    let block;
    if (media.pictures.includes(format)) {
      const normalized = await media.normalize(bytes);
      block = { type: "image", mimeType: media.mime[normalized.format], data: normalized.base64 };
    } else if (mime.startsWith("audio/")) block = { type: "audio", mimeType: mime, data: bytes.toString("base64") };
    else
      block = {
        type: "resource",
        resource: {
          uri: "facebook-attachment://inbox/" + attachmentRef,
          mimeType: mime,
          blob: bytes.toString("base64")
        }
      };
    result = { type: f.type, mimeType: block.mimeType || mime, bytes: bytes.length, [blocks]: [block] };
  }
  await inbox.one(client, messageRef);
  return result;
}
async function waiting(client) {
  if (!client) return 0;
  const page = has(client, "pageHistory");
  const [result] = await Consent.aggregate([
    {
      $match: {
        ...inbox.live(client),
        enabled: true,
        latest: { $exists: true },
        lastAt: { $lte: new Date(Date.now() - 15 * 60000) },
        ...(!has(client, "groups") && { group: { $ne: true } })
      }
    },
    {
      $lookup: {
        from: Message.collection.name,
        localField: "latest",
        foreignField: "messageRef",
        pipeline: [
          {
            $match: {
              ...inbox.live(client),
              ...(!page && { acknowledged: false }),
              removed: { $ne: true },
              state: { $ne: "sent" }
            }
          },
          { $project: { _id: 1, sentAt: 1 } }
        ],
        as: "pending"
      }
    },
    {
      $match: {
        "pending.0": { $exists: true },
        ...(page && { $expr: { $lt: ["$answeredThrough", { $first: "$pending.sentAt" }] } })
      }
    },
    { $count: "count" }
  ]).option({ maxTimeMS: 1800 });
  return result?.count || 0;
}
async function health(cfg) {
  const row = await accounts.read();
  const slot = accounts.stored(row, cfg.slot || cfg.channel);
  const metric = await Agent.findById("health-" + key(cfg)).lean();
  const where = { channel: cfg.slot || cfg.channel, expires: { $gt: new Date() } };
  const now = new Date();
  return {
    state: row.host
      ? "external"
      : cfg.channel === "page"
        ? "page"
        : slot?.state === "online" && !(slot.until > now)
          ? "stale"
          : slot?.state || "stopped",
    lastSeenAt: slot?.lastSeenAt || null,
    dropped: metric?.metric?.dropped ?? null,
    reconnectAttempt: metric?.metric?.attempts ?? null,
    queued: await Message.countDocuments({ ...where, state: "queued", deadline: { $gt: now } }),
    waitingNotification: await Message.countDocuments({ ...where, wakeAt: { $exists: true } }),
    uncertain: await Message.countDocuments({
      ...where,
      $or: [{ state: "unknown" }, { state: "sending", claimedAt: { $lt: new Date(Date.now() - 30000) } }]
    })
  };
}
module.exports = {
  fileSource,
  fileType,
  waiting,
  blocks,
  run,
  asset,
  assets,
  readFile,
  health,
  productRef,
  interact,
  info
};
