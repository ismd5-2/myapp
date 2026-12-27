"use strict";
const { Client, Agent } = require("../../models/Mcp");
const { can } = require("../adminPermissions");
const access = require("../mcp/policy");
const { unwrap, hash } = require("./common");
const templates = require("./templates");
const links = require("./links");
async function actor(owner) {
  const user = await require("../../models/User")
    .findById(owner)
    .select("role permissions active status archivedAt accountControl emailVerification")
    .lean();
  require("../accountControl").assertAccess(user);
  return user;
}
const permitted = (user, grant) => can(user, "zalo.write") && can(user, "zalo." + grant);
async function authorizedClient(row, bot, target) {
  const client = await Client.findOne({
    _id: row.client,
    owner: row.owner,
    tool: "zalo_group_send",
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
  const config = client.zalo?.groups.find(g => g.groupRef === target._id);
  if (!identity || identity.until <= Date.now() || !config || !bot.mcp || !bot.groups || target.kind !== "GROUP")
    return false;
  if (row.topic === "text")
    return (
      row.state === "pending_approval" ||
      Boolean(row.decidedAt && hash(bot._id, target._id, unwrap(row.body)) === row.hash)
    );
  const proof = unwrap(row.proof);
  if (!config.automatic || !config.templates.includes(proof.templateRef)) return false;
  const item = await templates.render(identity.user, bot, proof.templateRef, proof.variables.runId);
  return item.shared === row.shared && item.text === unwrap(row.body).text;
}
async function authorize(row, { bot, target }) {
  if (row.source === "mcp") return authorizedClient(row, bot, target);
  const user = await actor(row.owner);
  if (row.source === "proof") return target.kind === "PRIVATE" || permitted(user, "groups.manage");
  if (row.source === "admin") return links.own(bot, user._id) && permitted(user, "groups.send");
  if (row.source === "command")
    return target.kind === "PRIVATE" && require("./commands").allowed(user, bot, row.topic) && (!row.proof || bot.ask);
  if (!target.topics.includes(row.topic)) return false;
  if (row.source === "personal") return target.kind === "PRIVATE";
  if (row.source !== "alert" || target.kind !== "GROUP" || !links.own(bot, user._id) || !permitted(user, "groups.send"))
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
          "manifest.permissions": "zalo:notify"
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
module.exports = { authorize, actor };
