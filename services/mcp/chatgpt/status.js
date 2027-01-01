"use strict";
const { z } = require("zod");
const Account = require("../../../models/McpChatgpt");
const vault = require("../../secretCrypto");
// This is an opt-in, owner-only MCP App. Never export model names, content,
// OAuth identities, quota values or recipient identifiers.
const number = z.number().int().nonnegative();
function summary(row, now) {
  if (!row?.secret) return null;
  const data = JSON.parse(vault.decrypt(row.secret));
  const tasks = data.tasks.filter(t => t.expires > now);
  const date = new Date(now + 7 * 3600000).toISOString().slice(0, 10);
  return {
    measuredAt: new Date(now).toISOString(),
    enabled: !!row.enabled,
    state: data.state,
    total: tasks.length,
    pending: tasks.filter(t => ["draft", "handoff", "pending"].includes(t.state)).length,
    unacknowledged: tasks.filter(t => t.state === "sent" && !t.acked).length,
    nearLimit:
      data.state === "limit" ||
      (data.usage.date === date && data.usage.today >= data.settings.day * 0.8) ||
      (data.usage.month === date.slice(0, 7) && data.usage.calls >= data.settings.month * 0.8)
  };
}
function install(add) {
  add(
    "chatgpt_status",
    ["system.write", "secrets.write"],
    "Own self-hosted agent. Aggregate queue status and a local quota warning only.",
    z.strictObject({}),
    z.strictObject({
      measuredAt: z.iso.datetime(),
      enabled: z.boolean(),
      state: z.string().regex(/^[a-z_]{1,32}$/),
      total: number,
      pending: number,
      unacknowledged: number,
      nearLimit: z.boolean()
    }),
    async (user, args, now, client) => {
      const row = await Account.findById(user._id).select("+secret").lean();
      if (!row || (client?.operationsRevision && client.operationsRevision !== row.operationsRevision)) return null;
      return summary(row, now);
    }
  );
}
module.exports = { install, summary };
