"use strict";
const mongoose = require("mongoose");
const { randomBytes } = require("node:crypto");
const { Bot, Target, Delivery } = require("../../models/TelegramBot");
const { Intent, Payment } = require("../../models/TelegramStore");
const Config = require("../../models/Config");
const Addon = require("../../models/Addon");
const { decode } = require("../credentialProviders");
const settings = require("../loginMethodsSettings");
const { hash, id, unwrap, wrap, validation } = require("../zaloBot/common");
const { check } = validation("telegram");
const { account, Ownership } = require("./ownership");
const { BSON } = mongoose.mongo;
const seal = value => wrap(BSON.serialize(value).toString("base64"));
const open = value => BSON.deserialize(Buffer.from(unwrap(value), "base64"));
const addonSettings = () => mongoose.connection.collection("addon_telegram-bot_settings");
const loginKeys = ["telegram_bot_token", "telegram_webhook_secret", "login_telegram_enabled"];
const Transfer = mongoose.model(
  "TelegramRoleTransfer",
  new mongoose.Schema(
    {
      _id: String,
      actor: mongoose.Schema.Types.ObjectId,
      key: String,
      from: [String],
      to: String,
      status: String,
      payload: { type: String, select: false },
      before: String,
      after: String,
      previous: String,
      pending: Boolean,
      expires: { type: Date, expires: 0 }
    },
    { timestamps: true, versionKey: false }
  )
    .index({ pending: 1 }, { unique: true, partialFilterExpression: { pending: true } })
    .index({ key: 1, createdAt: -1 })
);
async function slots(session = null) {
  const rows = await Config.find({ key: { $in: loginKeys } })
    .select("key value revision")
    .session(session)
    .lean();
  const get = (k, d) => rows.find(x => x.key === k)?.value ?? d;
  const login = {
    token: decode(get(loginKeys[0], process.env.TELEGRAM_BOT_TOKEN)),
    secret: decode(get(loginKeys[1], process.env.TELEGRAM_WEBHOOK_SECRET)),
    enabled: !!get(loginKeys[2], false)
  };
  const installed = await Addon.findById("telegram-bot")
    .select("enabled manifest.version health.status trust.source digest")
    .session(session)
    .lean();
  const raw = await addonSettings().findOne({ _id: "bot" }, { projection: { token: 1, secret: 1 }, session });
  const addon = { token: raw?.token || "", secret: raw?.secret || "", exists: !!raw };
  const usable = !!(
    installed?.enabled &&
    installed.trust?.source === "official" &&
    installed.health?.status !== "quarantined" &&
    require("semver").satisfies(installed.manifest.version, ">=1.9.0 <2")
  );
  return { login, addon, usable, digest: installed?.digest || "", origin: settings.origin() };
}
const roles = (s, key) =>
  ["login", "addon", "core"].filter(r => (r === "core" ? s.core?.account === key : account(s[r]?.token) === key));
const tokenFor = (s, r) => (r === "core" ? unwrap(s.core.token) : s[r].token);
const masked = token => "•••" + String(token).split(":")[0].slice(-4);
function signature(s) {
  return hash(
    s.origin,
    s.digest,
    s.login.token,
    s.login.secret,
    s.login.enabled,
    s.addon.token,
    s.addon.secret,
    s.addon.exists,
    s.core
      ? [
          s.core._id,
          String(s.core.owner),
          s.core.account,
          s.core.revision,
          s.core.active,
          s.core.verified,
          s.core.hook,
          s.core.token,
          s.core.store,
          s.core.challenge,
          s.core.updatedAt
        ]
      : null,
    s.claim
  );
}
async function snapshot(key, actor, session = null) {
  const s = await slots(session);
  s.core = await Bot.findOne({ account: key }).select("+token +hook +challenge +store").session(session).lean();
  check(!s.core || String(s.core.owner) === String(actor), "unavailable", 403);
  s.claim = (await Ownership.findById(key).session(session).lean())?.role || null;
  check(roles(s, key).length, "stale");
  return s;
}
async function freeCore(core, session) {
  check(
    !core.apiPending &&
      !core.active &&
      !core.verified &&
      !core.mcp &&
      !core.store &&
      !(core.challengeUntil > Date.now()),
    "roleBusy"
  );
  for (const [model, query] of [
    [Target, {}],
    [Delivery, { state: { $in: ["queued", "sending", "pending_approval"] } }],
    [Intent, { state: { $in: ["issued", "reserved"] }, expires: { $gt: new Date() } }],
    [Payment, {}]
  ]) {
    check(!(await model.exists({ bot: core._id, ...query }).session(session || null)), "roleBusy");
  }
}
function nextState(s, key, actor, target, who) {
  const active = roles(s, key);
  check(active.length && (!s.claim || active.includes(s.claim)), "conflict");
  const token = tokenFor(s, active[0]);
  check(
    active.every(r => tokenFor(s, r) === token),
    "roleRotation"
  );
  check(!s.login.enabled || !active.includes("login") || target === "login", "roleBusy");
  check(target !== "addon" || s.usable, "roleAddon");
  if (target === "addon") check(s.origin === String(process.env.APP_URL || "").replace(/\/$/, ""), "origin");
  check(target === "core" || !s[target].token || active.includes(target), "roleOccupied");
  check(!active.includes(target) || active.length > 1, "stale");
  const next = { ...s, claim: target };
  if (active.includes("login") && target !== "login") {
    check(!process.env.TELEGRAM_BOT_TOKEN && !process.env.TELEGRAM_WEBHOOK_SECRET, "roleEnvironment");
    next.login = { token: "", secret: "", enabled: false };
  }
  if (target === "login" && !active.includes("login")) {
    check(
      !s.login.enabled && !process.env.TELEGRAM_BOT_TOKEN && !process.env.TELEGRAM_WEBHOOK_SECRET,
      "roleEnvironment"
    );
    next.login = { token, secret: randomBytes(32).toString("hex"), enabled: false };
  }
  if (active.includes("addon") && target !== "addon") {
    next.addon = { token: "", secret: randomBytes(32).toString("hex"), exists: true };
  }
  if (target === "addon" && (!active.includes("addon") || !s.addon.secret)) {
    next.addon = { token, secret: randomBytes(32).toString("hex"), exists: true };
  }
  if (target !== "core") next.core = null;
  else if (!s.core) {
    const nonce = id();
    next.core = new Bot({
      _id: id(),
      owner: actor,
      account: key,
      name: who.username,
      username: who.username,
      groups: who.can_join_groups === true,
      token: wrap(token),
      hook: wrap(randomBytes(30).toString("hex")),
      origin: s.origin,
      revision: id(),
      purpose: "storefront",
      active: false,
      verified: false,
      mcp: false,
      privateLink: true,
      language: "vi",
      limit: 3000,
      groupRate: 3,
      daily: 30,
      actions: [],
      fallback: "none",
      quietStart: -1,
      quietEnd: -1,
      cpu: 90,
      ram: 90,
      disk: 90,
      diagnostic: "pending",
      challenge: hash(nonce),
      challengeUntil: new Date(Date.now() + 300000)
    }).toObject();
    next.command = "/verify " + nonce;
  }
  return next;
}
async function write(before, next, key, session) {
  if (before.login.token !== next.login.token || before.login.secret !== next.login.secret) {
    check(!before.login.enabled && !next.login.enabled, "roleBusy");
    await require("../config").setMany(
      [
        { key: loginKeys[0], value: next.login.token },
        { key: loginKeys[1], value: next.login.secret }
      ],
      { session, afterCommit: () => {} }
    );
  }
  if (before.addon.token !== next.addon.token || before.addon.secret !== next.addon.secret) {
    const q = { _id: "bot" };
    if (next.addon.exists)
      await addonSettings().updateOne(
        q,
        { $set: { token: next.addon.token, secret: next.addon.secret } },
        { upsert: true, session }
      );
    else await addonSettings().updateOne(q, { $unset: { token: 1, secret: 1 } }, { session });
  }
  if (before.core && !next.core) {
    await freeCore(before.core, session);
    check(
      (
        await Bot.deleteOne(
          { _id: before.core._id, revision: before.core.revision, account: key, active: false },
          { session }
        )
      ).deletedCount,
      "stale"
    );
  } else if (!before.core && next.core) {
    await Bot.create([next.core], { session });
  }
}
module.exports = {
  seal,
  open,
  slots,
  roles,
  tokenFor,
  masked,
  snapshot,
  signature,
  freeCore,
  nextState,
  write,
  Transfer
};
