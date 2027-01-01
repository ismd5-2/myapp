"use strict";
const { Client } = require("../../models/Mcp");
const access = require("./policy");
const catalog = require("./catalog");
const sessions = require("./sessions");
const { metadataPath } = require("./oauth");
const version = require("../../package.json").version;
const knowledge = require("./knowledge");
const apps = require("./apps");
const methods = new Set([
  ...knowledge.methods,
  "server/discover",
  "tools/list",
  "tools/call",
  "initialize",
  "notifications/initialized",
  "ping"
]);
const invalid = (code = -32602) => ({ code, message: "Invalid MCP request" });
const error = (status, reason, headers = {}) => ({ status, reason, headers });

async function reserve(client, digest) {
  // One atomic sliding window per registration, shared across all instances,
  // token rotations and reconnects. A lost response never refunds a slot.
  const recent = {
    $filter: {
      input: { $ifNull: ["$requests", []] },
      as: "time",
      cond: { $gt: ["$$time", { $subtract: ["$$NOW", 60000] }] }
    }
  };
  const checks = [{ $lt: [{ $size: recent }, access.limitFor(client)] }];
  const updates = {};
  // UTC calendar quotas complement, but never replace, the sliding minute.
  for (const [kind, limit] of [
    ["hour", client.perHour],
    ["day", client.perDay]
  ]) {
    if (limit == null) continue;
    const window = { $dateTrunc: { date: "$$NOW", unit: kind } };
    const prefix = "quota." + kind;
    const used = { $cond: [{ $eq: ["$" + prefix + ".start", window] }, "$" + prefix + ".used", 0] };
    checks.push({ $lt: [used, limit] });
    updates[prefix] = { start: window, used: { $add: [used, 1] } };
  }
  const managed = sessions.managed(client);
  if (managed)
    updates.sessions = {
      $map: {
        input: "$sessions",
        as: "g",
        in: {
          $cond: [{ $eq: ["$$g.accessHash", digest] }, { $mergeObjects: ["$$g", { lastRequestAt: "$$NOW" }] }, "$$g"]
        }
      }
    };
  const result = await Client.updateOne(
    {
      _id: client._id,
      paused: { $ne: true },
      [managed ? "sessions.accessHash" : "grant.accessHash"]: digest,
      $expr: { $and: checks }
    },
    [
      {
        $set: {
          ...updates,
          requests: { $concatArrays: [recent, ["$$NOW"]] },
          lastUsedAt: "$$NOW",
          calls: { $add: [{ $ifNull: ["$calls", 0] }, 1] }
        }
      }
    ],
    { updatePipeline: true }
  );
  return result.matchedCount === 1;
}
async function authenticate(digest, origin, req, signal) {
  const server = await access.policy();
  if (!server.enabled) return null;
  const now = new Date();
  const live = { revision: server.revision, accessHash: digest, accessUntil: { $gt: now } };
  const lookup = Client.findOne({
    origin,
    paused: { $ne: true },
    $or: [
      { "grant.accessHash": digest, "grant.accessUntil": live.accessUntil, "grant.revision": server.revision },
      { tool: "bundle", sessions: { $elemMatch: live } }
    ]
  });
  if (signal) lookup.setOptions({ signal });
  const client = await lookup.select("+grant +sessions +binding +bindings").lean();
  if (!client || !access.usable(client, server) || !sessions.permittedIp(req, client)) return null;
  if (sessions.managed(client)) {
    client.grant = sessions.active(client, server.revision).find(g => g.accessHash === digest && g.accessUntil > now);
    if (!client.grant) return null;
  }
  return client;
}
async function expire(client, digest) {
  if (sessions.managed(client)) return sessions.drop(client, client.grant.ref);
  return access.disconnect({ _id: client._id, "grant.accessHash": digest });
}
async function sdk(req, origin, actor, client, signal, beforeSend) {
  // Keep the SDK and its dependency tree out of normal page startup.
  const {
    McpServer,
    createMcpHandler,
    isLegacyRequest,
    WebStandardStreamableHTTPServerTransport,
    ProtocolErrorCode
  } = require("@modelcontextprotocol/server");
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (name === "accept" || name === "content-type" || name.startsWith("mcp-")) headers.set(name, value);
  }
  const body = req.body;
  const request = new Request(origin + "/mcp", { method: "POST", headers, signal, body: JSON.stringify(body) });
  const factory = () => {
    const server = new McpServer(
      { name: "ismd5-mcp", version },
      { capabilities: { tools: { listChanged: false } }, logger: {} }
    );
    catalog.register(server, actor.user, client, beforeSend);
    knowledge.register(server, catalog.names(client));
    apps.register(server, catalog.names(client));
    return server;
  };
  let close;
  try {
    let response;
    if (await isLegacyRequest(request, body)) {
      // Legacy peers still negotiate with initialize. No sessions or SSE
      // channels persist between requests, and the same registry applies.
      const server = factory();
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true
      });
      close = () => server.close();
      await server.connect(transport);
      response = await transport.handleRequest(request, { parsedBody: body });
    } else {
      const handler = createMcpHandler(factory, {
        legacy: "reject",
        responseMode: "json",
        maxRequestBodySize: 16384,
        logger: {}
      });
      close = () => handler.close();
      response = await handler.fetch(request, { parsedBody: body });
    }
    const result = { status: response.status, reason: "ok" };
    if (!response.body) return result;
    const data = await response.json();
    if (data.error) {
      const code = data.error.code;
      const supported = code === ProtocolErrorCode.UnsupportedProtocolVersion ? data.error.data?.supported : null;
      data.error = invalid(code);
      if (Array.isArray(supported)) data.error.data = { supported };
      result.reason = "protocol";
    } else if (data.result?.isError) {
      // Redact the payload, preserving the SDK discriminator only on revisions that emit it.
      data.result = {
        ...(data.result.resultType === "complete" ? { resultType: "complete" } : {}),
        isError: true,
        content: [{ type: "text", text: "unavailable" }]
      };
      result.reason = "unavailable";
    } else if (body.method === "tools/call" && !data.result?.structuredContent) return error(403, "denied");
    return { ...result, data };
  } finally {
    await close?.();
  }
}
async function bearer(req, origin, signal) {
  const challenge = error(401, "unauthorized", {
    "WWW-Authenticate": 'Bearer resource_metadata="' + origin + metadataPath + '"'
  });
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.get("authorization") || "")?.[1];
  if (!token || req.headersDistinct.authorization?.length !== 1) return { challenge };
  const digest = access.hash(token);
  return { challenge, digest, client: await authenticate(digest, origin, req, signal) };
}
async function dispatch(req, origin, signal) {
  const { challenge, digest, client } = await bearer(req, origin);
  if (!client) return challenge;
  const body = req.body;
  const method = typeof body?.method === "string" && methods.has(body.method) ? body.method : null;
  const admitted = Date.now();
  const tool =
    method === "tools/call" && catalog.names(client).includes(body.params?.name) ? body.params.name : client.tool;
  const groupRef = body?.params?.arguments?.groupRef;
  const auditGroup =
    ["zalo_group_send", "telegram_group_send"].includes(client.tool) &&
    typeof groupRef === "string" &&
    client[client.tool === "telegram_group_send" ? "telegram" : "zalo"].groups.some(g => g.groupRef === groupRef)
      ? access.hash(groupRef).slice(0, 16)
      : undefined;
  const record = (decision, reason) =>
    access.receipt(req, "request", client, decision, reason, {
      method: method || "other",
      tool,
      ...(auditGroup ? { group: auditGroup } : {}),
      durationMs: Math.max(0, Date.now() - admitted),
      version
    });
  let granted;
  const snapshot = user => JSON.stringify(require("../permissionEngine").effective(user).grants);
  async function run() {
    if (req.originalUrl !== "/mcp" || !req.is("application/json")) return error(415, "content_type");
    const accept = (req.get("accept") || "").split(",").map(v => v.split(";")[0].trim().toLowerCase());
    if (!accept.includes("application/json") || !accept.includes("text/event-stream")) return error(406, "accept");
    if (
      !body ||
      Array.isArray(body) ||
      body.jsonrpc !== "2.0" ||
      (method !== "notifications/initialized" &&
        !Number.isSafeInteger(body.id) &&
        !(typeof body.id === "string" && body.id.length <= 128))
    )
      return error(400, "malformed");
    if (!method)
      return { status: 404, reason: "method", data: { jsonrpc: "2.0", id: body.id, error: invalid(-32601) } };
    const appResource = method.startsWith("resources/") && catalog.names(client).some(apps.has);
    if (!appResource && !knowledge.granted(catalog.names(client), method))
      return { status: 200, reason: "forbidden", data: { jsonrpc: "2.0", id: body.id, error: invalid(-32601) } };
    if (["tools/call", "prompts/get", "resources/read"].includes(method)) {
      if (!(await reserve(client, digest))) return error(429, "quota", { "Retry-After": "60" });
      if (
        (method === "tools/call" && !catalog.names(client).includes(body.params?.name)) ||
        body.params?.task !== undefined
      )
        return { status: 200, reason: "unknown_tool", data: { jsonrpc: "2.0", id: body.id, error: invalid() } };
    }
    const actor = await access.principal(client, client.grant);
    if (!actor) {
      await expire(client, digest);
      access.changed(client.owner);
      return error(403, "forbidden");
    }
    granted = snapshot(actor.user);
    if (signal.aborted) return error(503, "timeout");
    return sdk(req, origin, actor, client, signal, async () => {
      if (
        signal.aborted ||
        method !== "tools/call" ||
        (!require("./requests").has(client.tool) &&
          ![
            "telegram_group_send",
            "facebook_messages_list",
            "zalo_group_send",
            "notifyvn_send",
            "chatgpt_exchange",
            "task_retry_request",
            "mika_task_propose"
          ].includes(client.tool))
      )
        return false;
      await record("admit", tool);
      const fresh = await authenticate(digest, origin, req);
      return Boolean(
        fresh &&
        fresh._id === client._id &&
        fresh.generation === client.generation &&
        fresh.binding === client.binding &&
        (await access.principal(fresh, fresh.grant)) &&
        !signal.aborted
      );
    });
  }
  let result;
  try {
    result = await run();
  } catch {
    result = error(503, "unavailable");
  }
  if (signal.aborted) result = error(503, "timeout");
  const blocked =
    ["zalo_group_send", "telegram_group_send"].includes(client.tool) &&
    result.data?.result?.structuredContent?.decision === "block";
  await record(!blocked && result.reason === "ok" ? "allow" : "deny", blocked ? "blocked" : result.reason);
  if (result.reason === "ok") {
    // An audit receipt is necessary but insufficient. Check revocation, the
    // device, account and task one last time after every asynchronous write.
    const fresh = await authenticate(digest, origin, req);
    const checked = fresh && (await access.principal(fresh, fresh.grant));
    if (!checked || snapshot(checked.user) !== granted) {
      if (fresh) {
        await expire(client, digest);
        access.changed(client.owner);
      }
      await record("deny", "revoked");
      return fresh ? error(403, "forbidden") : challenge;
    }
    if (["tools/call", "prompts/get", "resources/read"].includes(method)) access.changed(client.owner);
  }
  return result;
}
async function serve(req, res, origin) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(
      () => {
        controller.abort();
        resolve(error(503, "timeout"));
      },
      [
        "facebook_chat_action",
        "facebook_mark_read",
        "facebook_react",
        "facebook_notifications_digest",
        "facebook_marketplace_product_get",
        "facebook_requests_summary",
        "zalo_attachment_read",
        "zalo_asset_upload",
        "zalo_voice_transcribe",
        "zalo_chat_action",
        "facebook_recent_conversations",
        "facebook_page_conversation_messages",
        "facebook_page_inbox_sync",
        "facebook_page_faq_reply",
        "facebook_page_typing",
        "telegram_attachment_read",
        "telegram_asset_upload",
        "telegram_voice_transcribe",
        "telegram_chat_action",
        "facebook_attachment_read",
        "facebook_photo_upload"
      ].includes(req.body?.params?.name)
        ? 50000
        : req.body?.params?.name === "facebook_voice_transcribe"
          ? 70000
          : req.body?.params?.arguments?.assetRef &&
              /^(?:facebook_(?:group_)?reply_|(?:zalo|telegram)_(?:private_reply_|group_|send_))/.test(
                req.body.params.name
              )
            ? 25000
            : 3000
    );
  });
  res.once("close", () => controller.abort());
  try {
    const result = await Promise.race([dispatch(req, origin, controller.signal), timeout]);
    res.status(result.status).set(result.headers || {});
    if (result.data) res.json(result.data);
    else res.end();
  } finally {
    clearTimeout(timer);
  }
}
module.exports = { serve, bearer, authenticate, reserve };
