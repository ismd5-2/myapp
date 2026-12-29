"use strict";
const { forChannels } = require("../zaloBot/channels");
const { Client, Flow } = require("../../models/Mcp");
const access = require("./policy");
const { validation, ref, z, text } = require("../zaloBot/common");
const profilesByChannel = require("../zaloBot/profiles");
const policyByChannel = require("../zaloBot/policy");
const outboxByChannel = require("../zaloBot/outbox");
const inboxByChannel = require("../zaloBot/inbox");
const signalsByChannel = require("../zaloBot/signals");
const AppError = require("../appError");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Delivery } = models;
  const { check, parse } = validation(channel);
  const profiles = select(profilesByChannel);
  const rules = select(policyByChannel);
  const outbox = select(outboxByChannel);
  const inbox = select(inboxByChannel);
  const { change } = select(signalsByChannel);
  const selector = { revision: z.number().int().min(0), groupRef: ref.optional() };
  const seconds = z.number().int().min(2).max(300).nullable();
  const input = z.union([
    z.strictObject({ action: z.literal("wait"), previous: seconds, timeout: seconds }),
    z.strictObject({ ...selector, action: z.literal("stop") }),
    z.strictObject({
      ...selector,
      action: z.enum(["preview", "save"]),
      groupRef: ref,
      membership: z.enum(["add", "remove"])
    }),
    z.strictObject({
      ...selector,
      action: z.enum(["preview", "save"]),
      policy: rules.schema,
      automatic: z.boolean().optional(),
      text: text.optional()
    })
  ]);
  async function cancel(filter) {
    await Promise.all([outbox.cancel(filter), inbox.cancel(filter)]);
  }
  function project({ bot, snapshot }) {
    if (snapshot.policyVersion === 1) return snapshot;
    return {
      ...snapshot,
      botRef: bot._id,
      revision: 0,
      privatePolicy: profiles.privateDefaults(bot),
      groups: snapshot.groups.map(g => ({ ...g, policy: rules.defaults(bot) }))
    };
  }
  async function describe(user, client) {
    const resolved = await profiles.resolve(user, client);
    if (!resolved) return { ...client[channel], stale: true };
    const view = project(resolved);
    const groups = await Promise.all(
      view.groups.map(async g => ({
        ...g,
        remaining: await rules.remaining({
          bot: resolved.bot,
          client,
          target: resolved.targets.find(t => t._id === g.groupRef),
          policy: g.policy
        })
      }))
    );
    return { ...view, groups };
  }
  async function update(req) {
    const { user } = req;
    access.requireGrant(user);
    access.requireGrant(user, channel + ".write");
    const args = parse(input, req.body);
    const id = req.params.id;
    check(access.isClient(id));
    const client = await Client.findOne({ _id: id, owner: user._id, tool: profiles.tool, paused: { $ne: true } })
      .select("+binding")
      .lean();
    const server = await access.policy();
    check(client && server.operations && access.usable(client, server) && client.origin === access.origin());
    if (args.action === "wait") {
      access.requireGrant(user, channel + ".messages.read");
      check(client[channel]?.groups?.length);
      // This limit is independent of the signed scopes and webhook revision.
      // Never revoke OAuth or clear an inbox merely to adjust a timer.
      const info = { previous: args.previous, timeout: args.timeout };
      await access.receipt(req, channel + "_wait", client, "admit", "timeout", info);
      const write = await Client.updateOne(
        {
          _id: id,
          owner: user._id,
          tool: profiles.tool,
          generation: client.generation,
          paused: { $ne: true },
          waitTimeoutSeconds: args.previous
        },
        args.timeout == null ? { $unset: { waitTimeoutSeconds: 1 } } : { $set: { waitTimeoutSeconds: args.timeout } }
      );
      if (!write.matchedCount) throw new AppError(409, "mcp.stale");
      access.changed(user._id);
      await access.receipt(req, channel + "_wait", client, "allow", "changed", info);
      return { waitTimeoutSeconds: args.timeout };
    }
    const resolved = await profiles.resolve(user, client);
    check(resolved);
    const prev = project(resolved);
    if (prev.revision !== args.revision) throw new AppError(409, "mcp.stale");
    const group = prev.groups.find(g => g.groupRef === args.groupRef);
    const adding = args.membership === "add";
    check(args.groupRef ? (adding ? !group : !!group) : args.automatic === undefined);
    const stop = args.action === "stop";
    const prior = group ? group.policy : prev.privatePolicy;
    const policy = stop ? { ...prior, stopped: true } : args.policy;
    const retained = prev.groups.filter(g => g !== group || args.membership !== "remove");
    const choices = retained.map(g => ({
      groupRef: g.groupRef,
      automatic: g === group ? (args.automatic ?? g.automatic) : g.automatic,
      policy: g === group ? policy : g.policy
    }));
    if (adding)
      choices.push({
        groupRef: args.groupRef,
        automatic: false,
        policy: { ...rules.defaults(resolved.bot), allowInitiate: false }
      });
    const selected = await profiles.bind(user, choices, {
      botRef: prev.botRef,
      privatePolicy: args.groupRef ? prev.privatePolicy : policy,
      revision: prev.revision + 1
    });
    const reconnect = !stop || prev.revision === 0;
    const old = { client: id, generation: client.generation };
    const affected = reconnect ? old : { ...old, ...(group ? { target: args.groupRef } : { privateReply: true }) };
    const [cancelCount, sendingCount] = await Promise.all([
      Delivery.countDocuments({ ...affected, state: { $in: ["pending_approval", "queued"] } }),
      Delivery.countDocuments({ ...affected, state: "sending" })
    ]);
    const answer = { reconnect, cancelCount, sendingCount };
    if (args.action === "preview") {
      if (args.text !== undefined) {
        const bot = selected.bot;
        const target = group
          ? selected.targets.find(t => t._id === args.groupRef)
          : { _id: "private-preview", bot: bot._id, owner: user._id, state: "active", kind: "PRIVATE" };
        answer.result = await rules.evaluate({
          bot,
          target,
          client,
          policy,
          payload: { text: args.text },
          replyToMessageRef: !group || !policy.allowInitiate ? "preview" : undefined
        });
      }
      return answer;
    }
    const changes = {
      [channel]: selected.snapshot,
      [channel + "Version"]: 1,
      [channel + "Routes"]: selected.routes,
      binding: selected.binding
    };
    if (reconnect) changes.generation = access.nonce();
    if (!stop) await access.receipt(req, channel + "_policy", client, "admit", "reconnect");
    try {
      const write = await Client.updateOne(
        { _id: id, owner: user._id, paused: { $ne: true }, binding: client.binding, generation: client.generation },
        { $set: changes, ...(reconnect ? { $unset: { grant: 1, sessions: 1 } } : {}) }
      );
      if (!write.matchedCount) throw new AppError(409, "mcp.stale");
    } catch (e) {
      if (e.code === 11000) throw new AppError(409, "mcp.stale");
      throw e;
    }
    access.changed(user._id);
    change(user._id);
    if (reconnect) await Promise.all([Flow.deleteMany(old), cancel(old)]);
    else await outbox.cancel(affected, "stopped");
    await access.receipt(req, channel + "_policy", client, "allow", stop ? "stopped" : "changed", {
      revision: selected.snapshot.revision
    });
    return answer;
  }
  return { describe, update, cancel };
});
