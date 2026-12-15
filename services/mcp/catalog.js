"use strict";
const { createHash } = require("node:crypto");
const { z } = require("zod");
const permissions = require("../adminPermissions");
const access = require("../tasks/access");
const tasks = require("../tasks/readModel");
const states = require("../tasks/stateMachine");
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const status = "task_status",
  health = "system_health";
const notifyVn = require("../notifyVn");
const send = "notifyvn_send";
const scopes = Object.freeze({
  task_status: "mcp.tasks.status.read",
  system_health: "mcp.system.health.read",
  notifyvn_send: "mcp.notifyvn.send"
});
const taskOutput = z.strictObject({
  taskId: objectId,
  status: z.enum(states.STATUSES),
  progress: z.number().min(0).max(100).nullable(),
  isTerminal: z.boolean(),
  stale: z.boolean(),
  updatedAt: z.iso.datetime()
});
const healthOutput = z.strictObject({ ready: z.boolean(), observedAt: z.iso.datetime(), stale: z.boolean() });
const annotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
});
function permitted(user, tool) {
  if (tool === send) return permissions.can(user, "mcp.write") && permissions.can(user, "notifications.write");
  return (
    permissions.can(user, "mcp.write") &&
    (tool === health ? permissions.can(user, "system.read") : tool === status && access.canRead(user))
  );
}
// Bind the task's native identity as well as its Mongo id. Never use get(),
// which can fall back to live checks and native progress or query logs.
async function visible(user, taskId) {
  if (!permitted(user, status) || !objectId.safeParse(taskId).success) return null;
  let doc;
  try {
    doc = await tasks.getVisibleTask({ user, id: taskId, includeActor: false });
  } catch (error) {
    if (error.statusCode === 404) return null;
    throw error;
  }
  if (!doc || String(doc._id) !== taskId || doc.archivedAt || doc.deletedAt || doc.erasedAt || doc._trash) return null;
  const identity = [
    doc.kind,
    doc.sourceNamespace,
    doc.sourceId,
    doc.resourceType,
    doc.resourceId,
    doc.resourceScope,
    doc.actor
  ];
  return { doc, binding: createHash("sha256").update(JSON.stringify(identity)).digest("hex") };
}
async function authorized(user, client) {
  if (!permitted(user, client.tool)) return false;
  if (client.tool === send) return String(user._id) === String(client.owner);
  if (client.tool === health) return true;
  const task = await visible(user, String(client.taskId));
  return Boolean(task && task.binding === client.binding);
}
async function read(user, client, args, now = Date.now) {
  if (!permitted(user, client.tool)) return null;
  if (client.tool === health) {
    const { ready, timestamp } = require("../health").ready();
    const age = now() - Date.parse(timestamp);
    if (typeof ready !== "boolean" || !Number.isFinite(age)) return null;
    const stale = age < 0 || age > 30000;
    return healthOutput.parse({ ready: ready && !stale, stale, observedAt: timestamp });
  }
  if (client.tool !== status || args?.taskId !== String(client.taskId)) return null;
  const value = await visible(user, args.taskId);
  if (!value || value.binding !== client.binding) return null;
  const task = tasks.serialized(value.doc, user);
  const age = now() - Date.parse(task.updatedAt);
  return taskOutput.parse({
    taskId: args.taskId,
    status: task.status,
    progress: task.progress ?? null,
    isTerminal: task.isTerminal,
    stale: task.stale !== false || age < 0 || (!task.isTerminal && age > 90000),
    updatedAt: task.updatedAt
  });
}
function register(server, user, client, beforeSend) {
  if (client.tool === send) {
    server.registerTool(
      send,
      {
        description:
          "Send plain text to the authorizing user's QuangIT inbox. NotifyVN may read it aloud. Reuse eventId on retry. Never include secrets.",
        annotations: { ...annotations, readOnlyHint: false, openWorldHint: true },
        inputSchema: notifyVn.input,
        outputSchema: z.strictObject({ id: objectId })
      },
      async args => {
        try {
          if ((await authorized(user, client)) && (await beforeSend())) {
            const receipt = await notifyVn.send(user._id, "MCP", client._id, args);
            return { structuredContent: receipt, content: [{ type: "text", text: JSON.stringify(receipt) }] };
          }
        } catch {
          // Never echo input, secrets or storage failures.
        }
        return { isError: true, content: [{ type: "text", text: "unavailable" }] };
      }
    );
    return;
  }
  const system = client.tool === health;
  server.registerTool(
    client.tool,
    {
      description: system
        ? "Read the readiness state and observation time of this application instance."
        : "Read the current status of the single task authorized for this client.",
      annotations,
      inputSchema: system ? z.strictObject({}) : z.strictObject({ taskId: objectId }),
      outputSchema: system ? healthOutput : taskOutput
    },
    async args => {
      try {
        const safe = await read(user, client, args);
        if (safe) return { structuredContent: safe, content: [{ type: "text", text: JSON.stringify(safe) }] };
      } catch {
        /* Do not forward private errors or echo untrusted arguments. */
      }
      return { isError: true, content: [{ type: "text", text: "unavailable" }] };
    }
  );
}
module.exports = { scopes, permitted, visible, authorized, read, register };
