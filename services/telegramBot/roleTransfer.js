"use strict";
const mongoose = require("mongoose");
const { id, day, hash, validation } = require("../zaloBot/common");
const { check } = validation("telegram");
const { Ownership, account } = require("./ownership");
const { Bot } = require("../../models/TelegramBot");
const {
  slots,
  signature,
  snapshot,
  roles,
  tokenFor,
  masked,
  freeCore,
  nextState,
  write,
  Transfer,
  seal,
  open
} = require("./roleState");
const webhook = require("./roleWebhook");

async function inventory(actor) {
  const s = await slots();
  const core = await Bot.find({ owner: actor }).select("+token username account purpose active").lean();
  const keys = new Set([account(s.login.token), account(s.addon.token), ...core.map(x => x.account)].filter(Boolean));
  const claims = await Ownership.find({ _id: { $in: [...keys] } }).lean();
  const rows = [];
  for (const key of keys) {
    const thisCore = core.find(c => c.account === key);
    const current = { ...s, core: thisCore };
    const configured = roles(current, key);
    const claim = claims.find(c => c._id === key);
    const last = await Transfer.findOne({ key, actor, status: { $in: ["done", "switching", "review"] } })
      .sort({ createdAt: -1 })
      .select("status to createdAt expires")
      .lean();
    const pending = ["switching", "review"].includes(last?.status);
    rows.push({
      key,
      mask: masked(tokenFor(current, configured[0])),
      username: thisCore?.username,
      configured,
      assigned: claim?.role || null,
      conflict: configured.length > 1 || !!(claim?.role && !configured.includes(claim.role)),
      active: !!thisCore?.active,
      restore: last?.status === "done" && last.expires > Date.now() ? last._id : null,
      changed: last?.createdAt,
      recover: pending ? last._id : null
    });
  }
  return { rows, loginEnabled: s.login.enabled, addon: s.usable };
}
function summary(remote) {
  return { username: remote.who.username, route: remote.route.role, pending: remote.pending, custom: remote.custom };
}
async function preview(req, input) {
  const actor = req.user._id;
  const { key, to } = input;
  const before = await snapshot(key, actor);
  const remote = await webhook.inspect(before, key);
  const status = summary(remote);
  if (!to) return status;
  check(!remote.custom && remote.route.role !== "foreign", "roleForeign");
  check(!remote.pending, "roleBusy");
  const configured = roles(before, key);
  let next, destination, previous;
  if (to === "restore") {
    const old = await Transfer.findOne({ _id: input.backup, key, actor, status: "done", expires: { $gt: new Date() } })
      .select("+payload")
      .lean();
    check(old && old.after === signature(before), "stale");
    const saved = open(old.payload);
    check(webhook.same({ url: remote.route.url, allowed_updates: remote.route.updates }, saved.to), "stale");
    next = saved.before;
    destination = saved.from;
    previous = old._id;
  } else {
    next = nextState(before, key, actor, to, remote.who);
    destination = webhook.destination(next, to);
    if (remote.route.role === to) destination = remote.route;
  }
  if (before.core && !next.core) await freeCore(before.core);
  if (before.addon.token !== next.addon.token) check(before.usable, "roleAddon");
  if (next.core && !before.core) check(String(next.core.owner) === String(actor), "unavailable", 403);
  if (before.login.token !== next.login.token)
    check(
      !before.login.enabled &&
        !next.login.enabled &&
        !process.env.TELEGRAM_BOT_TOKEN &&
        !process.env.TELEGRAM_WEBHOOK_SECRET,
      "roleEnvironment"
    );
  if (remote.route.url && remote.route.url !== destination.url)
    check(/^[a-zA-Z0-9_-]{1,256}$/.test(remote.route.secret || ""), "roleSecret");
  const expires = new Date(Date.now() + 90000);
  const ticket = id();
  const payload = seal({ before, next, from: remote.route, to: destination, session: hash(req.authSessionId) });
  await Transfer.create({
    _id: ticket,
    key,
    actor,
    from: configured,
    to,
    status: "preview",
    before: signature(before),
    previous,
    payload,
    expires
  });
  return {
    ...status,
    ticket,
    expires,
    configured,
    to,
    routeAfter: destination.role,
    after: roles(next, key),
    mask: masked(remote.token),
    messageChange: before.login.token !== next.login.token,
    standaloneChange: before.addon.token !== next.addon.token
  };
}
const tx = work =>
  mongoose.connection.transaction(work, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
const audit = (req, plan, op, session) =>
  require("../audit").record(
    { user: { _id: req.user._id }, id: req.id },
    {
      action: "telegram.roles." + op,
      resource: "telegram",
      target: plan._id,
      metadata: { from: plan.from, to: plan.to }
    },
    { session, strict: true }
  );
async function release(plan, role, session) {
  const filter = { _id: plan.key, moving: plan._id };
  if (role)
    check(
      (await Ownership.updateOne(filter, { $set: { role }, $unset: { moving: 1 } }, { session })).matchedCount,
      "stale"
    );
  else check((await Ownership.deleteOne(filter, { session })).deletedCount, "stale");
}
async function lock(req, plan) {
  await Transfer.init();
  try {
    await tx(async session => {
      const current = await snapshot(plan.key, req.user._id, session);
      check(signature(current) === plan.before, "stale");
      check(
        (
          await Transfer.updateOne(
            { _id: plan._id, status: "preview", expires: { $gt: new Date() } },
            { $set: { pending: true, status: "switching" }, $unset: { expires: 1 } },
            { session }
          )
        ).matchedCount,
        "stale"
      );
      await Ownership.updateOne(
        { _id: plan.key, moving: null },
        { $set: { moving: plan._id } },
        { upsert: true, session }
      );
      await audit(req, plan, "begin", session);
    });
  } catch (error) {
    if (error.code === 11000) check(false, "roleBusy");
    throw error;
  }
}
async function compensate(req, plan, packet) {
  const token = tokenFor(packet.before, plan.from[0]);
  try {
    check(await Transfer.exists({ _id: plan._id, status: "switching", pending: true }), "stale");
    await webhook.undo(token, packet.from, packet.to);
    await tx(async session => {
      await release(plan, packet.before.claim, session);
      await Transfer.updateOne(
        { _id: plan._id },
        { $set: { status: "cancelled", pending: false, expires: new Date(Date.now() + day) } },
        { session }
      );
      await audit(req, plan, "cancel", session);
    });
  } catch {
    await Transfer.updateOne({ _id: plan._id, pending: true }, { $set: { status: "review" } });
    check(false, "roleReview", 503);
  }
}
async function recover(req, ticket) {
  const plan = await Transfer.findOneAndUpdate(
    {
      _id: ticket,
      actor: req.user._id,
      pending: true,
      $or: [{ status: "review" }, { status: "switching", updatedAt: { $lt: new Date(Date.now() - 180000) } }]
    },
    { $set: { status: "switching", updatedAt: new Date() } }
  )
    .select("+payload")
    .lean();
  check(plan, "roleBusy");
  await compensate(req, plan, open(plan.payload));
  return { verified: true };
}
async function apply(req, ticket) {
  const plan = await Transfer.findOne({
    _id: ticket,
    actor: req.user._id,
    status: "preview",
    expires: { $gt: new Date() }
  })
    .select("+payload")
    .lean();
  check(plan, "stale");
  const packet = open(plan.payload);
  const { before, next, from, to } = packet;
  check(packet.session === hash(req.authSessionId), "stale");
  const token = tokenFor(before, plan.from[0]);
  await lock(req, plan);
  try {
    const observed = await webhook.inspect(before, plan.key);
    check(observed.route.role === from.role && !observed.custom && !observed.pending, "stale");
    await webhook.move(token, from, to);
    await tx(async session => {
      const now = await snapshot(plan.key, req.user._id, session);
      check(signature(now) === plan.before, "stale");
      await write(before, next, plan.key, session);
      await release(plan, next.claim, session);
      const committed = await snapshot(plan.key, req.user._id, session);
      check(
        committed.claim === next.claim && roles(committed, plan.key).join() === roles(next, plan.key).join(),
        "stale"
      );
      if (plan.previous)
        check(
          (
            await Transfer.updateOne(
              { _id: plan.previous, status: "done" },
              { $set: { status: "restored" } },
              { session }
            )
          ).matchedCount,
          "stale"
        );
      check(
        (
          await Transfer.updateOne(
            { _id: ticket, pending: true, status: "switching" },
            {
              $set: {
                pending: false,
                status: plan.previous ? "reverted" : "done",
                after: signature(committed),
                expires: new Date(Date.now() + 30 * day)
              }
            },
            { session }
          )
        ).matchedCount,
        "stale"
      );
      await audit(req, plan, plan.previous ? "restore" : "complete", session);
    });
  } catch (error) {
    const result = await Transfer.findById(ticket).lean();
    if (!["done", "reverted"].includes(result?.status)) {
      await compensate(req, plan, packet);
      throw error;
    }
  }
  if (before.login.token !== next.login.token || before.login.secret !== next.login.secret) {
    await require("../config").refresh();
    require("../config").notifyCredentials(["telegram_bot_token"]);
  }
  return {
    verified: true,
    route: to.role,
    ...(next.command && { command: next.command, expires: next.core.challengeUntil })
  };
}
module.exports = { inventory, preview, apply, recover };
