"use strict";
const { forChannels } = require("./channels");
const controlsByChannel = require("./controls");
const { Client, Agent } = require("../../models/Mcp");
const { can } = require("../adminPermissions");
const access = require("../mcp/policy");
const { unwrap, hash } = require("./common");
const templates = require("./templates");
const linksByChannel = require("./links");
const inboxByChannel = require("./inbox");
const policyByChannel = require("./policy");

module.exports = forChannels(({ channel, label, models, select }) => {
  const controls = select(controlsByChannel);
  const links = select(linksByChannel);
  const inbox = select(inboxByChannel);
  const rules = select(policyByChannel);
  async function actor(owner) {
    const user = await require("../../models/User")
      .findById(owner)
      .select("role permissions active status archivedAt accountControl emailVerification")
      .lean();
    require("../accountControl").assertAccess(user);
    return user;
  }
  const permitted = (user, grant) => can(user, channel + ".write") && can(user, channel + "." + grant);
  async function authorizedClient(row, bot, target) {
    // Keep pre-stop deliveries revoked even if a worker retries after resume.
    const server = await controls.read();
    if (server.stopped || (row.controlEpoch ?? 0) !== server.epoch) return false;
    const client = await Client.findOne({
      _id: row.client,
      owner: row.owner,
      tool: channel + "_group_send",
      generation: row.generation,
      paused: { $ne: true }
    })
      .select("+grant +binding")
      .lean();
    if (
      !client?.grant?.refreshUntil ||
      client.grant.refreshUntil <= new Date() ||
      !(await access.current(client, client.grant.revision))
    )
      return false;
    const identity = await access.principal(client, client.grant);
    if (!identity || identity.until <= Date.now() || !bot.mcp) return false;
    const personal = target.kind === "PRIVATE";
    const config = client[channel]?.groups.find(g => g.groupRef === target._id);
    if (!personal && (!config || !bot.groups || target.kind !== "GROUP")) return false;
    const template = row.topic !== "text";
    const payload = unwrap(row.body);
    if (template) {
      const proof = unwrap(row.proof);
      if (
        personal ||
        !config.automatic ||
        !config.templates.includes(proof.templateRef) ||
        hash(bot._id, target._id, proof) !== row.hash
      )
        return false;
      const item = await templates.render(identity.user, bot, proof.templateRef, proof.variables.runId);
      if (item.shared !== row.shared || item.text !== payload.text || payload.assetRef) return false;
    }
    const approved = row.state === "pending_approval" || Boolean(row.decidedAt);
    if (!client[channel + "Version"])
      return (
        !personal && !row.policyVersion && (template || (approved && row.hash === hash(bot._id, target._id, payload)))
      );
    const p = personal ? client[channel].privatePolicy : config.policy;
    if (
      row.policyVersion !== 1 ||
      hash(p) !== row.policyHash ||
      hash(payload) !== row.bodyHash ||
      personal !== row.privateReply ||
      row.assetRef !== payload.assetRef ||
      row.historyDays !== p.historyDays
    )
      return false;
    if (row.replyToMessageRef) {
      const ref = await inbox.lookup(client, row.replyToMessageRef, target.kind, personal ? undefined : target._id);
      if (ref.target._id !== target._id || template) return false;
    } else if (personal) return false;
    if (
      !template &&
      row.hash !==
        hash(bot._id, target._id, {
          text: payload.text,
          assetRef: payload.assetRef,
          replyToMessageRef: row.replyToMessageRef,
          replyMode: row.replyToMessageRef ? (channel === "telegram" ? "native_required" : "plain_allowed") : undefined,
          parse_mode: payload.parse_mode,
          text_styles: payload.text_styles
        })
    )
      return false;
    const verdict = await rules.evaluate({
      bot,
      target,
      client,
      policy: p,
      payload,
      row,
      template,
      replyToMessageRef: row.replyToMessageRef
    });
    return (
      verdict.decision !== "block" &&
      (row.decision === "review" ? approved : row.decision === "allow" && verdict.decision === "allow")
    );
  }
  async function authorize(row, { bot, target }) {
    if (channel === "telegram" && bot.purpose === "storefront" && ["consent", "mcp"].includes(row.source)) {
      if (
        !(await models.Bot.exists({
          _id: bot._id,
          revision: bot.revision,
          active: true,
          verified: true,
          mcp: true,
          "store.paused": false,
          "store.live.ai": true
        }))
      )
        return false;
    }
    if (row.source === "consent") {
      const server = await controls.read();
      if (server.stopped || row.controlEpoch !== server.epoch) return false;
      const client = await inbox.activeClient(access, {
        _id: target.client,
        generation: target.generation,
        owner: target.owner
      });
      const policy = client?.[channel]?.privatePolicy;
      return !!(
        policy?.readIncoming &&
        policy.allowReply &&
        !policy.stopped &&
        policy.privateNotice &&
        policy.privateNotice === unwrap(row.body).text
      );
    }
    if (row.source === "mcp") return authorizedClient(row, bot, target);
    const user = await actor(row.owner);
    if (row.source === "proof") return target.kind === "PRIVATE" || permitted(user, "groups.manage");
    if (row.source === "admin") return links.own(bot, user._id) && permitted(user, "groups.send");
    if (row.source === "command")
      return (
        target.kind === "PRIVATE" && require("./commands").allowed(user, bot, row.topic) && (!row.proof || bot.ask)
      );
    if (!target.topics.includes(row.topic)) return false;
    if (row.source === "personal") return target.kind === "PRIVATE";
    if (
      row.source !== "alert" ||
      target.kind !== "GROUP" ||
      !links.own(bot, user._id) ||
      !permitted(user, "groups.send")
    )
      return false;
    const proof = row.proof ? unwrap(row.proof) : {};
    if (row.topic === "desk") {
      if (!can(user, "mcp.write") || !target.agent) return false;
      const rule = await Agent.findOne({
        _id: proof.rule,
        owner: row.owner,
        enabled: true,
        kind: target.agent,
        revision: proof.revision
      })
        .select("+device")
        .lean();
      if (!rule || rule.history?.[0]?.at?.getTime() !== proof.at) return false;
      return Boolean(await require("../mcp/agents").actor(rule));
    }
    if (row.topic === "addon")
      return (
        can(user, "addons.manage") &&
        target.addon === proof.addon &&
        target.addonVersion === proof.digest &&
        Boolean(
          await require("../../models/Addon").exists({
            _id: proof.addon,
            enabled: true,
            digest: proof.digest,
            "health.quarantinedAt": null,
            "manifest.permissions": channel + ":notify"
          })
        )
      );
    if (row.topic === "capacity") return can(user, "capacity.read") && can(user, "system.read");
    if (row.topic === "security") return can(user, "security.read");
    if (row.topic === "incident") return can(user, "system.read") && can(user, "incidents.read");
    if (!proof.taskId) return false;
    const task = await require("../../models/SystemTask").findById(proof.taskId).lean();
    if (task?.sourceNamespace === "github-actions") {
      if (
        !can(user, "updates.read") ||
        task.metadata?.repositoryId !== (await require("../githubRepository").current())?.repositoryId
      )
        return false;
    }
    const item = templates.project(user, task, bot.language);
    return item.shared === row.shared && item.topic === row.topic && item.text === unwrap(row.body).text;
  }
  return { authorize, actor };
});
