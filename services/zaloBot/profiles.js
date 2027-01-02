"use strict";
const { forChannels } = require("./channels");
const { validation, z, hash, ref } = require("./common");
const { can } = require("../adminPermissions");
const linksByChannel = require("./links");
const media = require("./media");
const templates = require("./templates");
const policyByChannel = require("./policy");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Bot, Target } = models;
  const { check, parse } = validation(channel);
  const { current } = select(linksByChannel);
  const rules = select(policyByChannel);
  const tool = channel + "_group_send";
  const scopes = {
    [channel + "_group_list"]: "mcp." + channel + ".groups.read",
    [channel + "_group_preview"]: "mcp." + channel + ".groups.preview",
    [channel + "_group_send"]: "mcp." + channel + ".groups.send",
    [channel + "_delivery_status"]: "mcp." + channel + ".delivery.read",
    [channel + "_group_messages_list"]: "mcp." + channel + ".messages.read",
    [channel + "_group_messages_ack"]: "mcp." + channel + ".messages.ack",
    [channel + "_private_messages_list"]: "mcp." + channel + ".private.messages.read",
    [channel + "_private_messages_ack"]: "mcp." + channel + ".private.messages.ack",
    [channel + "_private_reply_preview"]: "mcp." + channel + ".private.reply.preview",
    [channel + "_private_reply_send"]: "mcp." + channel + ".private.reply.send",

    [channel + "_attachment_read"]: "mcp." + channel + ".attachment.read",
    [channel + "_asset_list"]: "mcp." + channel + ".assets.read",
    [channel + "_asset_upload"]: "mcp." + channel + ".assets.upload",
    [channel + "_voice_transcribe"]: "mcp." + channel + ".transcribe",
    ...(channel === "zalo" && { zalo_link_preview: "mcp.zalo.preview.link" }),
    [channel + "_bot_info"]: "mcp." + channel + ".info",
    [channel + "_chat_action"]: "mcp." + channel + ".typing",
    [channel + "_send_voice"]: "mcp." + channel + ".voice.send",
    [channel + "_send_file"]: "mcp." + channel + ".file.send",
    [channel + "_send_sticker"]: "mcp." + channel + ".sticker.send"
  };
  const names = Object.keys(scopes);
  const legacy = names.slice(0, 4);
  const selection = z
    .array(z.strictObject({ groupRef: ref, automatic: z.boolean(), policy: rules.schema.optional() }))
    .max(20);
  const permit = user =>
    can(user, "mcp.write") &&
    can(user, channel + ".write") &&
    (can(user, channel + ".groups.send") || can(user, channel + ".messages.read"));
  function granted(client) {
    const cfg = client[channel];
    if (!cfg?.policyVersion) return channel === "zalo" ? legacy : [];
    const groups = cfg.groups || [];
    const priv = cfg.privatePolicy;
    const send = groups.some(g => g.automatic || g.policy?.allowInitiate || g.policy?.allowReply);
    const result = [];
    if (groups.length) result.push(channel + "_group_list");
    if (send) result.push(channel + "_group_preview", tool);
    if (send || priv?.allowReply) result.push(channel + "_delivery_status");
    if (groups.some(g => g.policy?.readIncoming)) result.push(channel + "_group_messages_list");
    if (groups.some(g => g.policy?.ackIncoming)) result.push(channel + "_group_messages_ack");
    if (priv?.readIncoming) result.push(channel + "_private_messages_list");
    if (priv?.ackIncoming) result.push(channel + "_private_messages_ack");
    if (priv?.allowReply) result.push(channel + "_private_reply_preview", channel + "_private_reply_send");
    const policies = [...groups.map(g => g.policy), priv].filter(Boolean);
    const has = fn => policies.some(fn);
    if (has(p => p.readIncoming && p.incomingTypes?.some(t => t !== "link"))) result.push(channel + "_attachment_read");
    if (channel === "zalo" && has(p => p.readIncoming && p.incomingTypes?.includes("link")))
      result.push(channel + "_link_preview");
    if (has(p => p.transcribe)) result.push(channel + "_voice_transcribe");
    if (has(p => p.botInfo)) result.push(channel + "_bot_info");
    if (has(p => p.typing)) result.push(channel + "_chat_action");
    if (has(p => p.library)) result.push(channel + "_asset_list");
    if (has(p => p.upload)) result.push(channel + "_asset_upload");
    for (const kind of ["voice", "file", "sticker"])
      if (has(p => (p.upload || p.library) && p.types.some(f => f !== "text" && media.family(f, channel) === kind)))
        result.push(channel + "_send_" + kind);
    return result;
  }
  function validate(user, bot, p, personal) {
    check(p.perMinute <= bot.groupRate && p.perDay <= bot.daily, "invalid", 400);
    check(!p.ackIncoming || p.readIncoming);
    check(!p.transcribe || user.role === "admin", "unavailable", 403);
    check(!p.rawWebhook || (p.readIncoming && user.role === "admin"), "unavailable", 403);
    check(!p.allowReply || p.readIncoming);
    check(!p.readIncoming || can(user, channel + ".messages.read"), "unavailable", 403);
    if (personal) {
      check(
        !p.allowInitiate &&
          (p.audience !== "off") === p.readIncoming &&
          p.types.includes("text") &&
          (p.types.length === 1 || p.allowReply)
      );
      check(!p.allowReply || can(user, channel + ".private.reply"), "unavailable", 403);
    } else {
      check(p.audience === "off");
      check(!(p.allowReply || p.allowInitiate) || can(user, channel + ".groups.send"), "unavailable", 403);
    }
  }
  const privateDefaults = bot => ({ ...rules.defaults(bot), allowInitiate: false });
  async function available(user) {
    if (!permit(user)) return { bots: [], groups: [] };
    const bots = (await Bot.find({ owner: user._id, active: true, verified: true, mcp: true }).lean()).filter(current);
    const rows = await Target.find({
      bot: { $in: bots.filter(b => b.groups).map(b => b._id) },
      owner: user._id,
      kind: "GROUP",
      state: "active"
    }).lean();
    return {
      bots: bots.map(b => ({
        botRef: b._id,
        bot: b.name,
        daily: b.daily,
        groupRate: b.groupRate,
        groups: b.groups,
        defaults: rules.defaults(b)
      })),
      groups: rows.map(t => ({
        bot: bots.find(b => b._id === t.bot).name,
        botRef: t.bot,
        alias: t.alias,
        groupRef: t._id
      }))
    };
  }
  // Preserve the exact pre-policy digest for existing registrations only.
  async function bind(user, choices, { botRef, privatePolicy, revision = 1, legacy = false } = {}) {
    check(permit(user) && selection.safeParse(choices).success);
    const ids = choices.map(c => c.groupRef);
    check(new Set(ids).size === ids.length && (ids.length || (!legacy && botRef && privatePolicy?.readIncoming)));
    const targets = await Target.find({ _id: { $in: ids }, owner: user._id, kind: "GROUP", state: "active" }).lean();
    check(targets.length === ids.length);
    const bot = await Bot.findOne({ _id: botRef || targets[0].bot, owner: user._id, mcp: true, verified: true }).lean();
    check(current(bot) && (!ids.length || bot.groups) && targets.every(t => t.bot === bot._id));
    const groups = choices.map(({ groupRef, automatic, policy }) => {
      const t = targets.find(r => r._id === groupRef);
      const row = { groupRef, alias: t.alias, automatic, templates: automatic ? templates.names : [] };
      if (automatic || legacy) check(can(user, channel + ".groups.send"), "unavailable", 403);
      if (!legacy) {
        row.policy = rules.schema.parse(policy === undefined ? rules.defaults(bot) : policy);
        validate(user, bot, row.policy, false);
      }
      return row;
    });
    const snapshot = { bot: bot.name, groups, daily: bot.daily, groupRate: bot.groupRate };
    const revisions = ids.map(k => targets.find(t => t._id === k).revision);
    if (legacy) return { bot, targets, snapshot, binding: hash(bot._id, bot.revision, revisions, snapshot) };
    check(Number.isSafeInteger(revision) && revision > 0);
    const personal = rules.schema.parse(privatePolicy === undefined ? privateDefaults(bot) : privatePolicy);
    validate(user, bot, personal, true);
    Object.assign(snapshot, { policyVersion: 1, revision, botRef: bot._id, privatePolicy: personal });
    const routes = groups
      .filter(g => g.policy.allowReply && g.policy.mode !== "manual" && !g.policy.stopped)
      .map(g => "group." + g.groupRef);
    if (personal.readIncoming) routes.push("private." + bot._id);
    return {
      bot,
      targets,
      snapshot,
      routes,
      binding: hash(String(user._id), bot._id, bot.revision, revisions, snapshot)
    };
  }
  async function resolve(user, client) {
    if (
      client.tool !== tool ||
      !client.binding ||
      !client.operationsRevision ||
      String(client.owner) !== String(user._id)
    )
      return null;
    try {
      const cfg = client[channel];
      const old = channel === "zalo" && cfg.policyVersion === undefined && client[channel + "Version"] === undefined;
      if (
        !old &&
        (client[channel + "Version"] !== 1 ||
          cfg.policyVersion !== 1 ||
          !cfg.revision ||
          !cfg.privatePolicy ||
          !cfg.botRef ||
          cfg.groups.some(g => !g.policy))
      )
        return null;
      const result = await bind(
        user,
        cfg.groups.map(({ groupRef, automatic, policy }) => ({ groupRef, automatic, ...(!old && { policy }) })),
        old ? { legacy: true } : { botRef: cfg.botRef, privatePolicy: cfg.privatePolicy, revision: cfg.revision }
      );
      // Do not accept a modified snapshot even if reconstructing it would yield the stored digest.
      return result.binding === client.binding && hash(result.snapshot) === hash(cfg) ? result : null;
    } catch {
      return null;
    }
  }
  return { tool, scopes, names, selection, permit, available, granted, bind, resolve, privateDefaults };
});
