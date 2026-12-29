"use strict";
const { Bot, Target } = require("../../../models/TelegramBot");
const { can } = require("../../adminPermissions");
const audit = require("../../audit");
const { origin } = require("../../loginMethodsSettings");
const { validation, hash, id, day, unwrap, wrap } = require("../../zaloBot/common");
const { change } = require("../../zaloBot/signals").telegram;
const { Ownership, account, loginToken } = require("../ownership");
const { user } = require("../access");
const { Record, issue, consume, bind, scope, remember } = require("./records");
const { prepare, risk, restricted, allowed, endpoint, same, schema } = require("./catalog");
const { config } = require("./events");
const wire = require("./wire");
const { check } = validation("telegram");
const offline = new Set(["getUpdates", "deleteWebhook", "logOut", "close"]);
const accessGrants = ["telegram.read", "telegram.write", "telegram.bots.manage", "telegram.audit.read"];
function permit(actor, method = "", p = {}) {
  if (actor?.role !== "admin" || !accessGrants.every(g => can(actor, g))) return false;
  const level = risk(method, p);
  if (level === "access" && !can(actor, "secrets.write")) return false;
  if (
    level === "money" &&
    !(can(actor, "commerce.read") && can(actor, "commerce.write") && can(actor, "telegram.payments.reconcile"))
  )
    return false;
  if (method === "refundStarPayment" && !can(actor, "telegram.payments.refund")) return false;
  return ["telegram.groups.manage", "telegram.groups.send", "telegram.messages.read", "telegram.private.reply"].every(
    g => can(actor, g)
  );
}
async function owned(req) {
  check(permit(req.user), "unavailable", 403);
  const bot = await Bot.findOne({ _id: req.params.bot, owner: req.user._id })
    .select("+token +hook +apiRules +store")
    .lean();
  check(bot && bot.origin === origin(), "unavailable", 404);
  return bot;
}
const versionFilter = b => ({ _id: b._id, owner: b.owner, revision: b.revision, apiVersion: b.apiVersion || null });
function guard(bot, method, p) {
  return async () => {
    if (account(loginToken()) === bot.account || account(unwrap(bot.token)) !== bot.account || origin() !== bot.origin)
      return false;
    if (restricted.has(method) || method === "setManagedBotAccessSettings") {
      const key = hash(p.user_id);
      if (
        p.user_id <= 0 ||
        key === bot.account ||
        key === account(loginToken()) ||
        (await Ownership.exists({ _id: key })) ||
        (await Bot.exists({ account: key }))
      )
        return false;
    }
    const [actor, latest, role] = await Promise.all([
      user(bot.owner),
      Bot.findOne(versionFilter(bot)).select("+token").lean(),
      Ownership.exists({ _id: bot.account, role: "core", moving: null })
    ]);
    return !!(
      role &&
      latest &&
      bind(latest) === bind(bot) &&
      latest.active === bot.active &&
      latest.verified === bot.verified &&
      permit(actor, method, p)
    );
  };
}
function allowedState(bot, m, p) {
  if (offline.has(m)) {
    check(
      !bot.active && !bot.verified && !bot.mcp && !(bot.challengeUntil > Date.now()) && !bot.store?.live?.sales,
      "apiPause",
      409
    );
  } else if (!["getMe", "getWebhookInfo", "setWebhook", "configureInbox"].includes(m)) {
    check(bot.active && bot.verified, "groupUnavailable");
  }
  if (bot.purpose === "storefront") {
    check(!["answerPreCheckoutQuery", "refundStarPayment"].includes(m), "apiUseStore", 409);
    check(!["sendInvoice", "createInvoiceLink"].includes(m), "apiUseStore", 409);
  }
  if (m === "getUpdates") check(!p.allowed_updates || same(p.allowed_updates, allowed(bot)), "apiHookGuard");
}
async function remote(bot, m, p, verify, parts = []) {
  const res = await wire.request(bot, m, p, verify, parts);
  if (res.error) return res;
  if (m === "getWebhookInfo" && res.result.url)
    res.result.url = res.result.url === endpoint(bot) ? endpoint(bot) : "•••";
  return res;
}
async function info(bot, verify) {
  const { result } = await wire.request(bot, "getWebhookInfo", {}, verify);
  check(result && typeof result.url === "string", "apiResponse", 502);
  check(!result.url || result.url === endpoint(bot), "roleForeign");
  return result;
}
async function lifecycle(bot, m, p, verify) {
  const before = await info(bot, verify);
  if (m !== "setWebhook") {
    if (m === "deleteWebhook") check(!before.has_custom_certificate && !before.pending_update_count, "roleBusy");
    else check(!before.url, "apiHookGuard");
    return remote(bot, m, p, verify);
  }
  const previous = allowed(bot);
  check(
    !before.has_custom_certificate &&
      (!before.url ||
        same(before.allowed_updates, previous) ||
        same(before.allowed_updates, bot.apiPending?.updates || [])),
    "apiHookGuard"
  );
  check(before.url || (!bot.active && !bot.verified), "apiHookGuard");
  const updates = p.allowed_updates;
  const lease = id();
  const criteria = versionFilter(bot);
  const claimed = await Bot.updateOne(
    { ...criteria, $or: [{ apiPending: null }, { "apiPending.until": { $lte: new Date() } }] },
    { $set: { apiPending: { lease, updates, until: new Date(Date.now() + 60000) } } }
  );
  check(claimed.matchedCount, "stale");
  const ticket = { ...criteria, "apiPending.lease": lease };
  const response = await remote(
    bot,
    m,
    { ...p, secret_token: unwrap(bot.hook), max_connections: p.max_connections || before.max_connections || 40 },
    verify
  );
  if (response.error && response.error !== "unknown") {
    await Bot.updateOne(ticket, { $unset: { apiPending: 1 } });
    return response;
  }
  const after = await info(bot, verify);
  check(
    after.url === endpoint(bot) &&
      same(after.allowed_updates, updates) &&
      (!p.max_connections || after.max_connections === p.max_connections),
    "apiHookGuard"
  );
  const commit = await Bot.updateOne(ticket, {
    $set: { apiUpdates: updates, apiVersion: id(), checkedAt: null, apiConnections: after.max_connections || 40 },
    $unset: { apiPending: 1 }
  });
  check(commit.matchedCount, "stale");
  if (before.url)
    await remember(bot, "backup", m, {
      method: m,
      params: { allowed_updates: before.allowed_updates, max_connections: before.max_connections || 40 }
    });
  change(bot.owner);
  return { result: { allowed_updates: updates, max_connections: after.max_connections } };
}
const pairs = {
  setMyName: "name",
  setMyDescription: "description",
  setMyShortDescription: "short_description",
  setMyCommands: "commands",
  deleteMyCommands: "commands",
  setChatMenuButton: "menu_button",
  setMyDefaultAdministratorRights: "rights",
  setMySettings: ""
};
async function snapshot(bot, m, p, verify) {
  if (!Object.hasOwn(pairs, m)) return;
  const context = Object.fromEntries(
    ["chat_id", "scope", "language_code", "for_channels"].filter(k => Object.hasOwn(p, k)).map(k => [k, p[k]])
  );
  const method = m === "deleteMyCommands" ? "setMyCommands" : m;
  const read = method === "setMySettings" ? "getMe" : "get" + method.slice(3);
  const { result: x } = await remote(bot, read, context, verify);
  check(x != null, "apiResponse", 502);
  const k = pairs[m];
  if (k === "commands" && !x.length) return { method: "deleteMyCommands", params: context };
  if (!k) {
    const values = Object.fromEntries(
      Object.keys(p)
        .filter(a => Object.hasOwn(x, a))
        .map(a => [a, x[a]])
    );
    if (!Object.keys(values).length) return;
    return { method, params: values };
  }
  return { method, params: { ...context, [k]: ["name", "description", "short_description"].includes(k) ? x[k] : x } };
}
function redact(value, token) {
  if (Array.isArray(value)) return value.map(v => redact(v, token));
  if (typeof value === "string")
    return value.replaceAll(token, "•••").replace(/\b\d{4,16}:[a-zA-Z0-9_-]{20,256}\b/g, "•••");
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !/(token|password|secret|credentials|passport_data)/i.test(k))
        .map(([k, v]) => [k, redact(v, token)])
    );
  return value;
}
async function captureSettings(bot, p) {
  for (const rule of p.rules)
    if (rule.target)
      check(
        await Target.exists({ _id: rule.target, owner: bot.owner, bot: bot._id, state: "active" }),
        "groupUnavailable"
      );
  const changed = await Bot.updateOne(
    { ...versionFilter(bot), apiPending: null },
    { $set: { apiCapture: p.enabled, apiRules: wrap(p.rules), apiVersion: id() } }
  );
  check(changed.matchedCount, "stale");
  if (!p.enabled) await Record.deleteMany(scope(bot, "inbox"));
  change(bot.owner);
  return { result: true };
}
async function launch(req, bot, input, execute = false) {
  const { method, params, files } = input;
  const setup = method === "configureInbox";
  if (input.destination) {
    check(
      Object.hasOwn(schema.methods, method) && schema.methods[method].chat_id && !Object.hasOwn(params, "chat_id"),
      "invalid",
      400
    );
    const target = await Target.findOne({ _id: input.destination, bot: bot._id, owner: bot.owner, state: "active" })
      .select("+chat")
      .lean();
    check(target, "groupUnavailable");
    const [chat, thread] = unwrap(target.chat).split(":");
    params.chat_id = Number(chat);
    if (thread && schema.methods[method].message_thread_id) params.message_thread_id = Number(thread);
  }
  const prepared = setup ? { params: config(params), files: [], risk: "admin" } : prepare(bot, method, params);
  const p = prepared.params;
  check(permit(req.user, method, p), "unavailable", 403);
  allowedState(bot, method, p);
  const verify = guard(bot, method, p);
  check(await verify(), "stale");
  const parts = await wire.attachments(req, bot, prepared.files, files);
  const digest = hash(method, p, parts);
  if (!execute) {
    const ticket = await issue(req, bot, method, digest);
    return {
      ticket,
      risk: prepared.risk,
      method,
      params: redact(p, unwrap(bot.token)),
      files: parts.map(({ key, name, size }) => ({ key, name, size }))
    };
  }
  check(input.confirm === true && (prepared.risk === "read" || input.confirmMethod === method), "invalid", 400);
  await consume(req, bot, method, digest, input.ticket);
  await audit.record(
    req,
    {
      action: "telegram.api.execute",
      resource: "telegram",
      target: bot._id,
      metadata: { method, risk: prepared.risk }
    },
    { strict: true }
  );
  const call = await Record.create({
    ...scope(bot, "log"),
    _id: id(),
    name: method,
    status: "unknown",
    expires: new Date(Date.now() + 30 * day)
  });
  let answer;
  if (setup) answer = await captureSettings(bot, p);
  else if (offline.has(method) || method === "setWebhook") answer = await lifecycle(bot, method, p, verify);
  else {
    if (method !== "getMe" && method !== "getWebhookInfo") {
      const status = await info(bot, verify);
      check(status.url === endpoint(bot) && same(status.allowed_updates, allowed(bot)), "apiHookGuard");
    }
    const previous = await snapshot(bot, method, p, verify);
    const buffers = await wire.attachments(req, bot, prepared.files, files, true);
    check(
      hash(
        method,
        p,
        buffers.map(({ buffers: ignored, ...x }) => x)
      ) === digest,
      "stale"
    );
    answer = await remote(bot, method, p, verify, buffers);
    if (!answer.error && previous) await remember(bot, "backup", method, previous);
  }
  await Record.updateOne({ _id: call._id }, { $set: { status: answer.error || "ok" } });
  if (answer.error) return { error: answer.error, reason: answer.reason, retryAfter: answer.retryAfter };
  if (restricted.has(method)) {
    check(
      typeof answer.result === "string" &&
        account(answer.result) === hash(p.user_id) &&
        account(answer.result) !== bot.account &&
        account(answer.result) !== account(loginToken()),
      "conflict"
    );
    return { credential: answer.result };
  }
  return { result: redact(answer.result, unwrap(bot.token)) };
}
module.exports = { permit, owned, launch, guard, redact, allowedState };
