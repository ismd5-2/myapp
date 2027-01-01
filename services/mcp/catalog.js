"use strict";
const { createHash } = require("node:crypto");
const { z } = require("zod");
const permissions = require("../adminPermissions");
const access = require("../tasks/access");
const tasks = require("../tasks/readModel");
const states = require("../tasks/stateMachine");
const releaseIdentity = require("../releaseIdentity");
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const notifyVn = require("../notifyVn");
const send = "notifyvn_send";
const taskIds = z
  .array(objectId)
  .min(2)
  .max(5)
  .refine(ids => new Set(ids).size === ids.length);
const observations = require("./observations");
const extensions = require("./extensions");
const apps = require("./apps");
const limits = require("./limits");
const mika = require("../mika/delegation");
const requests = require("./requests");
const facebook = require("../facebook/delegation");
const zalo = require("../zaloBot/delegation");
const peer = require("./chatgpt/peer");
const scopes = Object.freeze({
  chatgpt_exchange: "mcp.chatgpt.exchange",
  ...facebook.scopes,
  ...zalo.scopes,
  ...zalo.telegram.scopes,
  ...requests.scopes,
  mika_task_propose: "mcp.mika.propose",
  mika_task_status: "mcp.mika.status",
  mika_task_cancel: "mcp.mika.cancel",
  addon_report: "mcp.addon.report.read",
  task_status: "mcp.tasks.status.read",
  system_health: "mcp.system.health.read",
  task_watchlist: "mcp.tasks.watchlist.read",
  system_version: "mcp.system.version.read",
  notifyvn_send: "mcp.notifyvn.send",
  task_retry_request: "mcp.tasks.retry.request",
  ...Object.fromEntries(Object.entries(observations.tools).map(([name, spec]) => [name, spec.scope]))
});
const taskOutput = z.strictObject({
  taskId: objectId,
  status: z.enum(states.STATUSES),
  progress: z.number().min(0).max(100).nullable(),
  isTerminal: z.boolean(),
  stale: z.boolean(),
  updatedAt: z.iso.datetime()
});
const empty = z.strictObject({});
const definitions = {
  addon_report: extensions.definition,
  ...Object.fromEntries(
    Object.entries(observations.tools).map(([name, { description, inputSchema, outputSchema }]) => [
      name,
      { description, inputSchema, outputSchema }
    ])
  ),
  task_status: {
    description: "Read the current status of the single task authorized for this client.",
    inputSchema: z.strictObject({ taskId: objectId }),
    outputSchema: taskOutput
  },
  system_health: {
    description: "Read the readiness state and observation time of this application instance.",
    inputSchema: empty,
    outputSchema: z.strictObject({ ready: z.boolean(), observedAt: z.iso.datetime(), stale: z.boolean() })
  },
  task_watchlist: {
    description: "Read the fixed set of 2 to 5 approved tasks in registration order. No discovery or extra task IDs.",
    inputSchema: empty,
    outputSchema: z.strictObject({
      tasks: z.array(taskOutput).min(2).max(5),
      finished: z.number().int().min(0).max(5),
      stale: z.number().int().min(0).max(5)
    })
  },
  system_version: {
    description:
      "Read this instance's application version, environment, release SHA (null if unknown) and editor override flag.",
    inputSchema: empty,
    outputSchema: z.strictObject({
      coreVersion: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/),
      releaseSha: z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .nullable(),
      environment: z.enum(["production", "test"]),
      sourceModified: z.boolean()
    })
  }
};
const bundleTools = Object.keys(definitions).filter(name => name !== "addon_report");
const names = client =>
  client.tool === zalo.telegram.tool
    ? zalo.telegram.granted(client)
    : client.tool === facebook.tool
      ? facebook.granted(client)
      : client.tool === zalo.tool
        ? zalo.granted(client)
        : client.tool === "mika_task_propose"
          ? mika.tools
          : client.tool === "bundle"
            ? client.tools || []
            : [client.tool];
const scope = client =>
  names(client)
    .map(name => scopes[name])
    .join(" ");
function single(client, name) {
  return client.tool === "bundle" ? { ...client, tool: name, binding: client.bindings?.[name] } : client;
}
function bundleAllowed(user, client) {
  const tools = names(client);
  return (
    limits.live(client) &&
    !!tools.length &&
    tools.every(name => bundleTools.includes(name) && permitted(user, name)) &&
    (client.durationHours === 8 || permissions.can(user, "system.write"))
  );
}
const annotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
});
function permitted(user, tool, facebookChannels) {
  if (!permissions.can(user, "mcp.write")) return false;
  if (tool === peer.tool)
    return user.role === "admin" && permissions.can(user, "system.write") && permissions.can(user, "secrets.write");
  if (tool === facebook.tool)
    return facebook.eligible(user) && (facebookChannels || facebook.available(user)).length > 0;
  if (tool === zalo.tool) return zalo.permit(user);
  if (tool === zalo.telegram.tool) return zalo.telegram.permit(user);
  if (requests.has(tool)) return requests.actions[tool].grants.every(g => permissions.can(user, g));
  if (Object.hasOwn(observations.tools, tool)) return observations.allowed(user, tool);
  if (tool === "mika_task_propose") return mika.permitted(user);
  switch (tool) {
    case "addon_report":
      return permissions.can(user, "addons.manage");
    case "system_health":
    case "system_version":
      return permissions.can(user, "system.read");
    case "task_status":
    case "task_watchlist":
      return access.canRead(user);
    case "task_retry_request":
      return (
        access.canRead(user) &&
        access.canAct(user) &&
        permissions.can(user, "backups.read") &&
        permissions.can(user, "backups.verify")
      );
    case send:
      return permissions.can(user, "notifications.write");
    default:
      return false;
  }
}
// Bind the task's native identity as well as its Mongo id. Never use get(),
// which can fall back to live checks and native progress or query logs.
async function visible(user, taskId) {
  if (!permitted(user, "task_status") || !objectId.safeParse(taskId).success) return null;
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
// The ordered digest covers both IDs and their source bindings. A missing,
// archived, replaced or forbidden member makes the entire selection unavailable.
async function selection(user, client) {
  if (client.tool === "task_retry_request") {
    const value = await visible(user, String(client.taskId));
    if (
      !value ||
      value.doc.kind !== "backup_verify" ||
      !value.doc.metadata?.backupId ||
      !require("../tasks/nativeActions").adapter(value.doc)?.id(value.doc)
    )
      return null;
    return {
      binding: createHash("sha256")
        .update(JSON.stringify([value.binding, value.doc.metadata.backupId]))
        .digest("hex"),
      docs: [value.doc]
    };
  }
  if (client.tool === "task_status") {
    const value = await visible(user, String(client.taskId));
    return value && { binding: value.binding, docs: [value.doc] };
  }
  if (client.tool !== "task_watchlist" || !Array.isArray(client.taskIds)) return null;
  const ids = client.taskIds.map(String);
  if (!taskIds.safeParse(ids).success) return null;
  const values = await Promise.all(ids.map(id => visible(user, id)));
  if (values.some(value => !value)) return null;
  const identity = values.map((value, i) => [ids[i], value.binding]);
  return { binding: createHash("sha256").update(JSON.stringify(identity)).digest("hex"), docs: values.map(v => v.doc) };
}
async function authorized(user, client) {
  if (!limits.live(client)) return false;
  if (client.tool === "bundle") {
    if (!bundleAllowed(user, client)) return false;
    return (await Promise.all(names(client).map(name => authorized(user, single(client, name))))).every(Boolean);
  }
  if (client.tool === facebook.tool) return facebook.permittedNow(user, client);
  if (!permitted(user, client.tool)) return false;
  if (client.tool === zalo.tool) return !!(await zalo.resolve(user, client));
  if (client.tool === zalo.telegram.tool) return !!(await zalo.telegram.resolve(user, client));
  if (requests.has(client.tool))
    return (
      String(client.owner) === String(user._id) &&
      !!client.binding &&
      !!client.actionRevision &&
      !!client.operationsRevision
    );
  if (client.tool === "mika_task_propose") return !!(await mika.resolve(user, client));
  if (client.tool === "addon_report")
    return (
      !!client.owner &&
      String(client.owner) === String(user._id) &&
      !!(await extensions.resolve(extensions.key(client)))
    );
  if (Object.hasOwn(observations.tools, client.tool))
    return !!client.owner && String(client.owner) === String(user._id);
  if (client.tool === peer.tool) return !!client.operationsRevision && String(client.owner) === String(user._id);
  if (client.tool === send) return !!client.owner && String(client.owner) === String(user._id);
  if (client.tool === "system_health" || client.tool === "system_version") return true;
  const picked = await selection(user, client);
  return Boolean(picked && picked.binding === client.binding);
}
function taskState(doc, user, now) {
  const task = tasks.serialized(doc, user);
  const age = now - Date.parse(task.updatedAt);
  return taskOutput.parse({
    taskId: String(doc._id),
    status: task.status,
    progress: task.progress ?? null,
    isTerminal: task.isTerminal,
    stale: task.stale !== false || age < 0 || (!task.isTerminal && age > 90000),
    updatedAt: task.updatedAt
  });
}
async function read(user, client, args, now = Date.now) {
  if (!limits.live(client) || !Object.hasOwn(definitions, client.tool) || !permitted(user, client.tool)) return null;
  const { inputSchema, outputSchema } = definitions[client.tool];
  if (!inputSchema.safeParse(args).success) return null;
  if (client.tool === "addon_report")
    return client.owner && String(client.owner) === String(user._id) ? extensions.read(client) : null;
  if (Object.hasOwn(observations.tools, client.tool)) {
    if (!client.owner || String(client.owner) !== String(user._id)) return null;
    const result = client.targetRef
      ? await limits.restricted(observations.tools, user, client, args, now())
      : await observations.tools[client.tool].read(user, args, now(), client);
    return result ? outputSchema.parse(result) : null;
  }
  if (client.tool === "system_health") {
    const { ready, timestamp } = require("../health").ready();
    const age = now() - Date.parse(timestamp);
    if (typeof ready !== "boolean" || !Number.isFinite(age)) return null;
    const stale = age < 0 || age > 30000;
    return outputSchema.parse({ ready: ready && !stale, stale, observedAt: timestamp });
  }
  if (client.tool === "system_version") {
    const { coreVersion, releaseSha, environment, source } = releaseIdentity.current();
    return outputSchema.parse({
      coreVersion,
      releaseSha: releaseSha || null,
      environment,
      sourceModified: source === "editor"
    });
  }
  if (client.tool === "task_status" && args.taskId !== String(client.taskId)) return null;
  const picked = await selection(user, client);
  if (!picked || picked.binding !== client.binding) return null;
  const when = now();
  const items = picked.docs.map(doc => taskState(doc, user, when));
  if (client.tool === "task_status") return items[0];
  return outputSchema.parse({
    tasks: items,
    finished: items.filter(t => t.isTerminal).length,
    stale: items.filter(t => t.stale).length
  });
}
function register(server, user, client, beforeSend) {
  if (client.tool === "bundle") {
    if (!bundleAllowed(user, client)) throw new Error("unavailable");
    for (const name of names(client)) register(server, user, single(client, name), beforeSend);
    return;
  }
  if (client.tool === facebook.tool) return facebook.register(server, user, client, beforeSend);
  if (!permitted(user, client.tool)) throw new Error("unavailable");
  if (client.tool === zalo.tool) return zalo.register(server, user, client, beforeSend);
  if (client.tool === zalo.telegram.tool) return zalo.telegram.register(server, user, client, beforeSend);
  if (client.tool === peer.tool) return peer.register(server, user, client, beforeSend);
  if (client.tool === "mika_task_propose") return mika.register(server, user, client, beforeSend);
  if (client.tool === "task_retry_request" || requests.has(client.tool)) {
    server.registerTool(
      client.tool,
      {
        description:
          requests.actions[client.tool]?.description ??
          "Propose retrying verification of the one registered backup task. Only the owner may approve it in Admin. Reuse eventId on retries. No restore.",
        annotations: { ...annotations, readOnlyHint: false, openWorldHint: true },
        inputSchema: z.strictObject({ eventId: z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/) }),
        outputSchema: z.strictObject({
          id: z.string().regex(/^[a-f0-9]{64}$/),
          state: z.enum(["pending", "expired", "declined", "running", "done", "reviewed", "invalid", "unknown"]),
          expiresAt: z.iso.datetime()
        })
      },
      async args => {
        try {
          if ((await authorized(user, client)) && (await beforeSend())) {
            const result = await require("./approvals").propose(user, client, args);
            return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
          }
        } catch {
          /* Reject without echoing source errors. */
        }
        return { isError: true, content: [{ type: "text", text: "unavailable" }] };
      }
    );
    return;
  }
  if (client.tool === send) {
    server.registerTool(
      send,
      {
        description:
          "Send plain text to the authorizing user's inbox. NotifyVN may read it aloud. Reuse eventId on retry. Never include secrets.",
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
  server.registerTool(
    client.tool,
    {
      ...definitions[client.tool],
      ...apps.metadata(client.tool),
      annotations: client.tool === "dns_list" ? { ...annotations, openWorldHint: true } : annotations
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
module.exports = {
  names,
  scope,
  single,
  bundleAllowed,
  bundleTools,
  definitions,
  scopes,
  taskIds,
  permitted,
  visible,
  selection,
  authorized,
  read,
  register
};
