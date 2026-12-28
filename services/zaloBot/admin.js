"use strict";
const { forChannels } = require("./channels");
const controlsByChannel = require("./controls");
const { brand } = require("./common");
const { randomInt } = require("node:crypto");
const Addon = require("../../models/Addon");
const { validation, z, ref, id, hash, alias, message, commands, topics, personal, unwrap } = require("./common");
const linksByChannel = require("./links");
const outboxByChannel = require("./outbox");
const providerByChannel = require("./provider");
const can = require("../adminPermissions").can;
const signalsByChannel = require("./signals");

module.exports = forChannels(({ channel, label, models, select }) => {
  const controls = select(controlsByChannel);
  const { Bot, Target, Delivery, Meter, Asset, Archive } = models;
  const { check, parse } = validation(channel);
  const links = select(linksByChannel);
  const outbox = select(outboxByChannel);
  const provider = select(providerByChannel);
  const { change } = select(signalsByChannel);
  const proof = z.string().regex(/^\d{6}$/);
  const digest = z.string().regex(/^[a-f0-9]{64}$/);
  const integer = (a, b) => z.number().int().min(a).max(b);
  const options = {
    limit: integer(1, 1000000),
    daily: integer(1, 10000),
    groupRate: integer(1, 30),
    language: z.enum(["vi", "en"]),
    quietStart: integer(-1, 23),
    quietEnd: integer(-1, 23),
    fallback: z.enum(channel === "telegram" ? ["none", "email", "push"] : ["none", "email", "push", "telegram"]),
    cpu: integer(1, 100),
    ram: integer(1, 100),
    disk: integer(1, 100),
    mcp: z.boolean(),
    privateLink: z.boolean(),
    ask: z.boolean(),
    actions: z.array(z.enum(commands)).max(commands.length)
  };
  const forms = {
    ...controls.actions,
    archive: { requestId: digest },
    addAsset: {
      bot: ref,
      client: z.string().regex(/^mcpc_[\w-]{43}$/),
      groupRef: ref,
      alias,
      automatic: z.boolean(),
      days: integer(1, 7),
      media: provider.attachment.optional(),
      sticker: z
        .string()
        .regex(channel === "telegram" ? /^[\w-]{1,512}$/ : /^[\w-]{1,80}$/)
        .optional()
    },
    removeAsset: { bot: ref, assetRef: ref },
    save: {
      name: alias,
      token: z.string().min(8).max(290),
      replace: ref.optional(),
      ...(channel === "telegram" && { storefront: z.boolean().optional() })
    },
    activate: { bot: ref, takeover: z.boolean().optional() },
    test: { bot: ref },
    pause: { bot: ref },
    configure: { bot: ref, ...options },
    pin: { bot: ref, kind: z.enum(["GROUP", "PRIVATE"]), alias },
    proof: { target: ref },
    confirm: { target: ref, code: proof },
    unlink: { target: ref },
    subscribe: {
      target: ref,
      topics: z.array(z.enum([...topics, ...personal])).max(12),
      addon: z.string().max(64).optional(),
      agent: z
        .string()
        .regex(/^[a-z_]{1,50}$/)
        .optional()
    },
    send: {
      target: ref,
      eventId: ref,
      text: message.optional(),
      media: provider.attachment.optional(),
      sticker: z
        .string()
        .regex(channel === "telegram" ? /^[\w-]{1,512}$/ : /^[\w-]{1,80}$/)
        .optional()
    },
    approve: { requestId: digest, digest },
    reject: { requestId: digest, digest }
  };
  const personalActions = ["pin", "proof", "confirm", "unlink", "subscribe"];
  const grants = {
    addAsset: "groups.send",
    removeAsset: "groups.send",
    archive: "audit.read",
    send: "groups.send",
    approve: "groups.send",
    reject: "groups.send",
    ...Object.fromEntries(personalActions.map(k => [k, "groups.manage"]))
  };
  const addonFilter = { enabled: true, "manifest.permissions": channel + ":notify", "health.quarantinedAt": null };
  const fields =
    "name active groups verified mcp limit groupRate daily diagnostic tested actions privateLink language quietStart quietEnd fallback cpu ram disk ask origin";
  async function overview(user, admin) {
    const owner = user._id;
    const targets = await Target.find({ owner, ...(admin ? {} : { kind: "PRIVATE" }) })
      .select("bot kind alias state topics verifiedAt expires addon agent")
      .lean();
    const bots = await Bot.find(
      admin
        ? { owner }
        : { $or: [{ owner }, { active: true, privateLink: true }, { _id: { $in: targets.map(t => t.bot) } }] }
    )
      .select(admin ? fields + (channel === "telegram" ? " purpose" : "") : "name active verified origin")
      .lean();
    for (const b of bots) {
      b.active = Boolean(links.current(b));
      delete b.origin;
      if (!admin) delete b.verified;
    }
    if (!admin) return { bots, targets };
    const allowed = Object.fromEntries(
      ["bots.manage", "groups.manage", "groups.send", "private.reply", "audit.read"].map(key => [
        key,
        can(user, channel + ".write") && can(user, channel + "." + key)
      ])
    );
    allowed["audit.read"] = can(user, channel + ".audit.read");
    allowed.keys = allowed["bots.manage"] && can(user, "secrets.write");
    const ids = bots.map(b => b._id);
    const filter = { owner, bot: { $in: ids } };
    const meters = await Meter.find({ _id: { $in: bots.map(b => outbox.budget(b)) } }).lean();
    for (const b of bots) b.used = meters.find(m => m._id === outbox.budget(b))?.count || 0;
    allowed["private.reply"] &&= can(user, channel + ".messages.read");
    allowed.aiControls = controls.permitted(user);
    const server = await controls.read(allowed.aiControls && allowed["audit.read"]);
    allowed.media = allowed["groups.send"] && can(user, "mcp.write") && server.media;
    const applications = allowed.media
      ? (
          await require("../../models/Mcp")
            .Client.find({ owner, tool: channel + "_group_send", [channel + "Version"]: 1, paused: { $ne: true } })
            .select("name " + channel)
            .lean()
        ).map(c => ({ _id: c._id, name: c.name, groups: c[channel].groups.map(g => g.groupRef) }))
      : [];
    const assets = allowed.media
      ? await Asset.find({ ...filter, expires: { $gt: new Date() } })
          .select("bot groupRef client alias format automatic expires")
          .sort({ createdAt: -1 })
          .limit(100)
          .lean()
      : [];
    const history = allowed["audit.read"]
      ? await Delivery.find(filter)
          .select(
            "bot target state topic source application createdAt startedAt finishedAt reason attempts privateReply mode decisionReason decision assetAlias historyDays"
          )
          .sort({ createdAt: -1 })
          .limit(100)
          .lean()
      : [];
    const pending =
      allowed["groups.send"] || allowed["private.reply"]
        ? await Delivery.find({
            ...filter,
            ...(!allowed["groups.send"]
              ? { privateReply: true }
              : !allowed["private.reply"]
                ? { privateReply: { $ne: true } }
                : {}),
            source: "mcp",
            state: "pending_approval",
            until: { $gt: new Date() }
          })
            .select(
              "bot target application hash until privateReply mode decisionReason assetAlias replyToMessageRef +body"
            )
            .sort({ createdAt: 1 })
            .limit(50)
            .lean()
        : [];
    for (const row of pending) {
      row.text = unwrap(row.body).text || "";
      if (row.replyToMessageRef && can(user, channel + ".messages.read")) {
        const source = await models.Event.findOne({
          _id: row.replyToMessageRef,
          owner,
          target: row.target,
          revokedAt: null,
          expires: { $gt: new Date() }
        })
          .select("+body")
          .lean();
        if (source?.body) row.excerpt = select(require("./inbox")).incomingBody(source).text?.slice(0, 100);
      }
      delete row.body;
    }
    const addons =
      allowed["groups.manage"] && can(user, "addons.manage") ? await Addon.distinct("_id", addonFilter) : [];
    const agents =
      allowed["groups.manage"] && can(user, "mcp.write")
        ? await require("../../models/Mcp").Agent.distinct("kind", { owner, enabled: true })
        : [];
    return {
      aiControls: allowed.aiControls ? server : undefined,
      connections: await select(require("./dashboard")).summary(user),
      assets,
      applications,
      bots,
      targets: targets.filter(t => ids.includes(t.bot)),
      pending,
      history,
      allowed,
      addons,
      agents
    };
  }
  async function run(req, admin) {
    const owner = req.user._id,
      action = req.params.action;
    check(req.authSessionId && Object.hasOwn(forms, action), "invalid", 400);
    let grant = grants[action] || "bots.manage";
    if (admin && ["approve", "reject"].includes(action)) {
      const { requestId } = parse(z.strictObject(forms[action]), req.body);
      if (await Delivery.exists({ _id: requestId, owner, privateReply: true })) {
        grant = "private.reply";
        check(can(req.user, channel + ".messages.read"), "unavailable", 403);
      }
    }
    if (admin) check(can(req.user, channel + ".write") && can(req.user, channel + "." + grant), "unavailable", 403);
    else check(personalActions.includes(action), "unavailable", 403);
    if (Object.hasOwn(controls.actions, action)) check(admin && controls.permitted(req.user), "unavailable", 403);
    if (action === "save") check(can(req.user, "secrets.write"), "unavailable", 403);
    const input = parse(z.strictObject(forms[action]), req.body);
    const target = input.target
      ? await Target.findOne({ _id: input.target, owner, ...(admin ? {} : { kind: "PRIVATE" }) })
          .select("+proof")
          .lean()
      : null;
    if (input.target) check(target);
    const botRef = input.bot || target?.bot;
    const bot = botRef ? await Bot.findById(botRef).select("+token +hook").lean() : null;
    if (botRef) check(bot && (links.own(bot, owner) || (!admin && (bot.privateLink || action === "unlink"))));
    if (!admin && action === "pin") check(input.kind === "PRIVATE");
    await require("../audit").record(
      { user: { _id: owner }, id: req.id },
      {
        action: channel + "." + action,
        resource: channel,
        target: input.target || input.bot || input.requestId || input.replace || ""
      },
      { strict: true }
    );
    if (Object.hasOwn(controls.actions, action)) return controls.update(req.user, action, input);
    if (action === "archive") {
      const row = await Archive.findOne({ _id: input.requestId, owner, expires: { $gt: new Date() } })
        .select("+text")
        .lean();
      check(row);
      return { text: unwrap(row.text) };
    }
    if (action === "addAsset" || action === "removeAsset") {
      check(can(req.user, "mcp.write"), "unavailable", 403);
      if (action === "addAsset") return select(require("./assets")).save(bot, input);
      check((await Asset.deleteOne({ _id: input.assetRef, bot: botRef, owner })).deletedCount);
      await outbox.cancel({ bot: botRef, assetRef: input.assetRef });
      return {};
    }
    if (action === "save") {
      await links.save(owner, input.name, input.token, input.replace, input.storefront);
      if (input.replace) await outbox.cancel({ bot: input.replace });
    } else if (action === "activate" || action === "test") {
      check(
        await outbox.count("check." + bot._id + "." + Math.floor(Date.now() / 60000), 3, new Date(Date.now() + 120000)),
        "rateLimited",
        429
      );
      return links.activate(bot, input.takeover, action === "test");
    } else if (action === "pause" || action === "configure") {
      if (action === "configure") check(!input.mcp || links.current(bot), "groupUnavailable");
      const data =
        action === "pause"
          ? { active: false, verified: false, mcp: false, diagnostic: "disabled" }
          : Object.fromEntries(Object.keys(options).map(k => [k, input[k]]));
      const fresh = id();
      check(
        (
          await Bot.updateOne(
            { _id: botRef, owner, revision: bot.revision },
            {
              $set: {
                ...data,
                revision: fresh,
                ...(channel === "telegram" && { challenge: null, challengeUntil: null })
              }
            }
          )
        ).matchedCount
      );
      await outbox.cancel({ bot: botRef, botRevision: bot.revision });
      await select(require("./inbox")).cancel({ bot: botRef });
      await Target.deleteMany({ bot: botRef, state: "paired", botRevision: bot.revision });
    } else if (action === "pin") {
      return links.pin(bot, owner, input.kind, input.alias);
    } else if (action === "unlink") {
      await links.unlink(target);
      await outbox.cancel(target.kind === "PRIVATE" ? { bot: botRef, owner } : { target: target._id });
    } else if (action === "proof") {
      check(
        links.current(bot) &&
          target.state === "paired" &&
          target.expires > new Date() &&
          target.botRevision === bot.revision
      );
      const code = String(randomInt(100000, 1000000)),
        eventId = id();
      const proofId = hash("proof", target._id, eventId);
      check(
        (
          await Target.updateOne(
            { _id: target._id, revision: target.revision, state: "paired" },
            { $set: { proof: hash(code), proofId } }
          )
        ).matchedCount
      );
      const text = (bot.language === "vi" ? "Xác nhận liên kết bằng mã " : "Confirm this link with code ") + code;
      return outbox.record({ bot, target, source: "proof", topic: "proof", eventId, payload: { text } });
    } else if (action === "confirm") {
      check(await outbox.count("proof." + target._id, 5, new Date(Date.now() + 600000)), "rateLimited", 429);
      await links.confirm(bot, target, input.code);
    } else if (action === "subscribe") {
      const group = target.kind === "GROUP";
      check(target.state === "active" && input.topics.every(k => (group ? topics : personal).includes(k)));
      const update = { topics: [...new Set(input.topics)], revision: id(), addon: "", addonVersion: "", agent: "" };
      if (input.topics.includes("addon")) {
        check(input.addon && can(req.user, "addons.manage"));
        const row = await Addon.findOne({ _id: input.addon, ...addonFilter })
          .select("digest")
          .lean();
        check(row);
        update.addon = row._id;
        update.addonVersion = row.digest;
      }
      if (input.topics.includes("desk")) {
        check(
          input.agent &&
            can(req.user, "mcp.write") &&
            (await require("../../models/Mcp").Agent.exists({ owner, kind: input.agent, enabled: true }))
        );
        update.agent = input.agent;
      }
      check((await Target.updateOne({ _id: target._id, revision: target.revision }, { $set: update })).matchedCount);
      await outbox.cancel({ target: target._id, targetRevision: target.revision });
    } else if (action === "send") {
      check(
        target.state === "active" &&
          links.current(bot) &&
          ((input.text && !input.sticker) || (!input.text && (input.media || input.sticker))) &&
          !(input.media && input.sticker)
      );
      if (input.media) {
        provider.media(input.media);
        check(!input.text || (input.media.format !== "aac" && (channel !== "telegram" || input.text.length <= 1024)));
      }
      const { text, media, sticker } = input;
      return outbox.record({
        bot,
        target,
        source: "admin",
        topic: media?.format || (sticker ? "sticker" : "text"),
        eventId: input.eventId,
        payload: { text, media, sticker }
      });
    } else {
      return outbox.decide(owner, input.requestId, action === "approve", input.digest, async row => {
        const dest = await outbox.destination(row);
        return dest && select(require("./authorize")).authorize(row, dest);
      });
    }
    return {};
  }
  function router(admin) {
    const r = require("express").Router();
    r.use((req, res, next) => {
      res.locals.mcpPrivate = true;
      res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
      check(req.authSessionId && (!admin || can(req.user, channel + ".read")), "unavailable", 403);
      next();
    });
    if (admin && channel === "telegram") r.use("/shop", require("../telegramBot/console").router());
    r.get("/", async (req, res) => res.apiSuccess(await overview(req.user, admin)));
    r.post(
      "/:action",
      ...(admin ? [require("../../middleware/adminAction").requireAction] : []),
      require("../../middleware/recentAuth"),
      require("../../middleware/rateLimit")({
        windowMs: 60000,
        max: 15,
        scope: admin ? channel + "-admin" : channel + "-profile"
      }),
      async (req, res) => {
        const result = await run(req, admin);
        change(req.user._id);
        res.apiSuccess(result);
      }
    );
    return r;
  }
  return { overview, run, router };
});
