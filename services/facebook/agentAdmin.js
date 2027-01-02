"use strict";
const { Work, Consent, Message, Segment } = require("../../models/Facebook");
const { Client } = require("../../models/Mcp");
const sharp = require("sharp");
const pageInbox = require("./pageInbox");
const pageGraph = require("./pageGraph");
const segments = require("./segments");
const { id, ref, z, unwrap, wrap } = require("../zaloBot/common");
const { eligible, slotPattern, tool } = require("./config");
const access = require("../mcp/policy");
const accounts = require("./accounts");
const policy = require("./agentPolicy");
const inbox = require("./inbox");
const actions = require("./agentActions");
const delivery = require("./delivery");
const AppError = require("../appError");
const { check, has } = policy;
const command = z.strictObject({
  slot: z.string().regex(slotPattern),
  revision: z.string().max(64),
  action: z.enum([
    "pageList",
    "pageSync",
    "pageSeen",
    "pagePhoto",
    "view",
    "save",
    "take",
    "resume",
    "approve",
    "reject",
    "upload",
    "removeAsset",
    "rules"
  ]),
  ref: ref.optional(),
  values: z.unknown().optional()
});
const upload = z.strictObject({
  kind: z.enum(["Image", "Video", "Audio", "Sticker", "Document"]),
  name: z.string().min(1).max(100),
  data: z.string().max(require("../mcp/attachmentLimits").maxBase64)
});
async function view(cfg, client, p) {
  const match = client ? inbox.live(client) : null;
  const chats = client
    ? await Consent.find({ ...match, enabled: true, latest: { $exists: true } })
        .sort({ human: -1, lastAt: -1 })
        .limit(60)
        .lean()
    : [];
  const drafts = client
    ? await Work.find({ ...match, stage: { $in: ["pending", "scheduled", "executing", "unknown", "failed"] } })
        .select("+sealed")
        .sort({ created: 1 })
        .limit(50)
        .lean()
    : [];
  const connection = await actions.health(cfg);
  return {
    policy: p,
    connection,
    summary: { ...(await policy.summary(cfg)), waitingOver15Minutes: await actions.waiting(client) },
    assets: await actions.assets(cfg),
    wait: client?.waitTimeoutSeconds || 25,
    features: client?.facebookFeatures || [],
    chats: chats.map(c => ({ ref: c._id.slice(0, 24), human: !!c.human, group: c.group, at: c.lastAt })),
    drafts: await Promise.all(
      drafts.map(async d => {
        const { args } = unwrap(d.sealed),
          row = d.messageRef ? await Message.findOne({ ...match, messageRef: d.messageRef }).lean() : null;
        return {
          ref: d._id,
          kind: d.kind,
          stage: d.stage,
          at: d.due,
          conversationRef: d.contact?.slice(0, 24),
          text: args.text,
          assetRef: args.assetRef,
          sourceRef: args.sourceRef,
          sourceTitle: args.sourceRef && policy.sources(p).find(s => s.sourceRef === args.sourceRef)?.title,
          source: row?.body ? (await inbox.describe(client, row)).text : undefined,
          previous: row?.replyContent ? unwrap(row.replyContent) : undefined
        };
      })
    )
  };
}
async function photoReview(cfg, client, ref, proof, guard) {
  const draft = await Work.findOne({
    ...inbox.live(client),
    ...policy.visible(cfg),
    _id: ref,
    kind: "reply",
    stage: "pending"
  })
    .select("+sealed")
    .lean();
  check(draft);
  const { args } = unwrap(draft.sealed);
  if (!args.assetRef) return null;
  const row = await Message.findOne({
    ...inbox.live(client),
    mode: "page",
    messageRef: draft.messageRef,
    revision: draft.revision,
    assetRef: args.assetRef,
    assetUntil: { $gt: new Date() },
    acknowledged: false,
    removed: { $ne: true },
    requestId: { $exists: false }
  })
    .select("+reply")
    .lean();
  check(row && client.facebookPhotos && (await inbox.consented(row)) && (await guard()));
  if (proof !== undefined) {
    const ticket = unwrap(z.string().max(2048).parse(proof));
    check(
      ticket.expires > Date.now() &&
        ticket.ref === ref &&
        ticket.asset === args.assetRef &&
        ticket.generation === client.generation
    );
    return true;
  }
  const staged = unwrap(row.reply);
  check(staged.assetRef === args.assetRef && staged.replyToMessageRef === row.messageRef);
  const photo = await segments.read(client._id, staged.photo);
  const bytes = await sharp(Buffer.from(photo.base64, "base64"))
    .resize(480, 480, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  check((await guard()) && (await inbox.consented(row)));
  return {
    image: bytes.toString("base64"),
    proof: wrap({ ref, generation: client.generation, asset: args.assetRef, expires: Date.now() + 300000 })
  };
}

async function decide(cfg, client, ref, approve, guard) {
  const where = { ...inbox.live(client), ...policy.visible(cfg), _id: ref };
  if (!approve) {
    check(
      (await Work.deleteOne({ ...where, stage: { $in: ["pending", "scheduled", "unknown", "failed"] } })).deletedCount
    );
    return;
  }
  const row = await Work.findOneAndUpdate(
    { ...where, stage: "pending" },
    { $set: { stage: "executing" } },
    { returnDocument: "after" }
  )
    .select("+sealed")
    .lean();
  check(row);
  const { args, policyRevision, kind } = unwrap(row.sealed);
  const match = { _id: ref, stage: "executing" };
  try {
    check(row.kind === kind && policyRevision === (await policy.settings(cfg, client)).revision && (await guard()));
    if (kind === "post") {
      check(has(client, "posts") && cfg.session);
      await Work.updateOne(match, { $set: { stage: "scheduled" } });
      return;
    }
    const message = await inbox.one(client, row.messageRef, true);
    check((message.revision || 1) === row.revision);
    if (kind === "reply") {
      check(has(client, "draft") && message.messageRef === args.replyToMessageRef);
      const result = await delivery.enqueue(client, args, guard, true);
      check(result.state === "queued" || result.state === "sent");
    } else {
      check(
        has(client, "manage") &&
          message.state === "sent" &&
          message.requestId === args.requestId &&
          ["edit", "unsend"].includes(kind) &&
          !message.group
      );
      const target = unwrap(message.replyTarget),
        secure = message.mode === "e2ee";
      const name = secure
        ? kind === "edit"
          ? "secureEdit"
          : "secureUnsend"
        : cfg.session?.e2ee
          ? kind === "edit"
            ? "goEdit"
            : "goUnsend"
          : kind;
      await actions.run(
        cfg,
        client,
        name,
        { message: target.mid, ...(secure && { peer: target.peer }), ...(kind === "edit" && { text: args.text }) },
        true,
        message,
        guard,
        true
      );
      await Message.updateOne(
        { _id: message._id },
        kind === "unsend"
          ? { $unset: { replyTarget: 1, replyContent: 1 } }
          : message.replyContent
            ? { $set: { replyContent: wrap(args.text) } }
            : { $unset: { replyContent: 1 } }
      );
    }
    await Work.deleteOne(match);
  } catch (e) {
    await Work.updateOne(match, { $set: { stage: "unknown" } });
    throw e;
  }
}
async function scheduled(lease) {
  lease.assertLease();
  const now = new Date();
  const job = await Work.findOneAndUpdate(
    { kind: "post", stage: "scheduled", due: { $lte: now }, expires: { $gt: now } },
    { $set: { stage: "executing" } },
    { sort: { due: 1 }, returnDocument: "after" }
  )
    .select("+sealed")
    .lean();
  if (!job) return;
  const filter = { _id: job._id, stage: "executing" };
  try {
    const cfg = await accounts.get(job.channel),
      client = await inbox.active(access, cfg);
    const { args, kind, policyRevision } = unwrap(job.sealed);
    check(
      client &&
        kind === "post" &&
        has(client, "posts") &&
        client.generation === job.generation &&
        client._id === job.client &&
        policy.key(cfg) === job.version &&
        (await policy.settings(cfg, client)).revision === policyRevision
    );
    const guard = async () =>
      !lease.signal.aborted &&
      !!(await Work.exists(filter)) &&
      (await inbox.active(access, cfg))?.generation === job.generation;
    await actions.run(cfg, client, "publish", { text: args.text }, true, null, guard, true);
    await Work.deleteOne(filter);
  } catch {
    await Work.updateOne(filter, { $set: { stage: "unknown" } });
  }
}
async function manage(req) {
  const user = await access.adminActor(req);
  if (!eligible(user)) throw new AppError(403, "errors.forbidden");
  const result = command.safeParse(req.body);
  if (!result.success) throw new AppError(400, "mcp.fbBadOperation");
  const { action, slot, revision, ref, values } = result.data;
  const row = await accounts.read(),
    cfg = accounts.resolve(row, slot);
  if (!cfg || cfg.owner !== String(user._id)) throw new AppError(403, "errors.forbidden");
  if ((row.revision || "host") !== revision) throw new AppError(409, "mcp.stale");
  const client = await Client.findOne({ tool, owner: user._id, facebookChannel: slot })
    .select("+grant +binding")
    .lean();
  const p = await policy.settings(cfg, client);
  const audit = decision => access.receipt(req, "facebook_agent_" + action, null, decision, cfg.channel);
  await audit("admit");
  try {
    const guard = async () =>
      eligible(await access.adminActor(req)) &&
      !!client &&
      (await inbox.active(access, cfg))?.generation === client.generation;
    if (["pageList", "pageSync", "pageSeen", "pagePhoto"].includes(action)) {
      check(cfg.channel === "page" && client && (await guard()));
      let result;
      if (action === "pagePhoto") {
        check(ref);
        result = await photoReview(cfg, client, ref, undefined, guard);
        check(result);
      } else {
        check(has(client, "pageInbox"));
        if (action === "pageSync") result = await pageInbox.sync(cfg, client, values || {}, guard);
        if (action === "pageList") result = await pageInbox.list(client, values || {});
        if (action === "pageSeen") {
          check(ref);
          await pageInbox.seen(
            client,
            ref,
            z.strictObject({ messageRef: z.string().length(24) }).parse(values).messageRef
          );
          result = { seen: true };
        }
      }
      check(await guard());
      await audit("allow");
      return result;
    }
    if (action === "save") {
      const input = z
        .strictObject({
          previous: z.string().max(32),
          settings: policy.schema,
          wait: z.number().int().min(2).max(300),
          pilotConfirmed: z.literal(true).optional()
        })
        .parse(values);
      check(
        !input.settings.groupIds.length ||
          (cfg.session && input.settings.groupIds.every(n => !cfg.session.peers.includes(n) && n !== cfg.account))
      );
      check(!input.settings.products.length || cfg.session);
      const pilot = input.settings.mode === "auto" && client && has(client, "pageHistory");
      if (pilot) {
        check(input.pilotConfirmed && has(client, "pageFaq") && cfg.appId && (await guard()));
        check(input.settings.sources.some(s => Date.parse(s.until) > Date.now()));
        const subscription = await pageGraph.inspect(cfg, "getSubscribedApps", guard);
        check(subscription.verified && subscription.echoes && (await guard()));
      }
      await policy.save(cfg, input.previous, input.settings, pilot ? client : null);
      if (client && cfg.channel === "page" && has(client, "pageHistory") && input.settings.mode !== "auto")
        await Message.updateMany(
          {
            ...inbox.scope(client),
            state: "queued",
            ...(input.settings.mode !== "read" && { approved: { $ne: true } })
          },
          { $set: { state: "cancelled" }, $unset: { reply: 1 } }
        );
      if (client)
        await Client.updateOne(
          { _id: client._id, generation: client.generation },
          { $set: { waitTimeoutSeconds: input.wait } }
        );
    } else if (action === "upload") {
      check(cfg.session);
      await actions.asset(cfg, upload.parse(values), client);
    } else if (action === "removeAsset") {
      check(ref);
      const deleted = await Work.findOneAndDelete({ ...policy.visible(cfg), _id: ref, kind: "asset" })
        .select("+sealed")
        .lean();
      const collectionRef = deleted && unwrap(deleted.sealed).file.collectionRef;
      if (collectionRef) await Segment.deleteMany({ owner: cfg.owner, collectionRef });
    } else if (action === "take" || action === "resume") {
      check(client && ref);
      const c = await inbox.history(client, ref);
      await inbox.takeOver(client, c._id, action === "take");
    } else if (action === "approve" || action === "reject") {
      check(client && ref);
      if (action === "approve" && cfg.channel === "page")
        await photoReview(cfg, client, ref, values?.proof ?? null, guard);
      await decide(cfg, client, ref, action === "approve", guard);
    } else if (action === "rules") {
      const c = policy.classify(z.string().max(2000).parse(values));
      await audit("allow");
      return { intent: c?.intent || "filtered", language: c?.language || "und" };
    }
    await audit("allow");
    if (action !== "view") access.changed(cfg.owner);
    return view(cfg, client, await policy.settings(cfg, client));
  } catch (err) {
    await audit("deny");
    if (err instanceof AppError) throw err;
    throw new AppError(err.code === 11000 ? 409 : 400, err.code === 11000 ? "mcp.stale" : "mcp.fbBadOperation");
  }
}
module.exports = { manage, scheduled };
