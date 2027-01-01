"use strict";
// Use the same OAuth, quotas, validation and tool handlers as an external client.
// Private registrations are isolated from Muse and every other external client.
const crypto = require("node:crypto");
const { Client } = require("../../../models/Mcp");
const access = require("../policy");
const catalog = require("../catalog");
const transport = require("../transport");
const sessions = require("../sessions");
const requests = require("../requests");
const oauth = require("../oauth");
const { check, fail } = require("./openai");
const callback = () => access.origin() + "/mcp/chatgpt/local";
const eligible = tool =>
  ["facebook_messages_list", "zalo_group_send", "telegram_group_send", "notifyvn_send", "task_retry_request"].includes(
    tool
  ) || requests.has(tool);
const local = { ip: "127.0.0.1" };
async function link(ctx, req, input) {
  const { data, guard } = ctx;
  const user = await guard();
  const client = await Client.findOne({
    _id: input.id,
    owner: user._id,
    redirectUri: callback(),
    paused: { $ne: true }
  })
    .select("+binding +grant")
    .lean();
  check(
    client &&
      eligible(client.tool) &&
      !client.allowedIps?.length &&
      access.hash(client.generation) === input.version &&
      !data.links.some(l => l.id === client._id) &&
      data.links.length < 24,
    "binding"
  );
  check(sessions.background(client) === input.background && client.origin === access.origin(), "binding");
  check(!client.grant || client.grant.refreshUntil <= new Date(), "binding");
  const verifier = access.nonce(),
    state = access.nonce(),
    resource = client.origin + "/mcp";
  const path = await oauth.authorize(
    {
      query: {
        response_type: "code",
        client_id: client._id,
        redirect_uri: callback(),
        scope: catalog.scope(client),
        resource,
        state,
        code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256"
      }
    },
    client.origin
  );
  const grant = await oauth.consent(
    {
      user,
      authSessionId: req.authSessionId,
      adminActionContext: req.adminActionContext,
      body: {
        request: path.split("#mcp-request=")[1],
        accept: true,
        ...(input.background && { background: true, independent: true })
      }
    },
    true
  );
  const url = new URL(grant.redirect);
  check(
    url.origin + url.pathname === callback() &&
      url.searchParams.get("state") === state &&
      url.searchParams.get("iss") === client.origin,
    "binding"
  );
  await guard();
  const token = await oauth.exchange(
    {
      ...local,
      body: {
        grant_type: "authorization_code",
        resource,
        client_id: client._id,
        code_verifier: verifier,
        redirect_uri: callback(),
        code: url.searchParams.get("code")
      }
    },
    client.origin
  );
  // Exchanging the code rotates the registration generation. Bind only to
  // the generation authenticated by the newly issued access token.
  const issued = await transport.authenticate(access.hash(token.access_token), client.origin, local, ctx.signal);
  check(
    issued &&
      issued._id === client._id &&
      String(issued.owner) === String(user._id) &&
      issued.redirectUri === callback() &&
      issued.tool === client.tool &&
      catalog.scope(issued) === token.scope,
    "binding"
  );
  data.links.push({
    id: client._id,
    version: access.hash(issued.generation),
    name: client.name,
    media: client.facebookFeatures?.includes("media") === true,
    tool: client.tool,
    names: catalog.names(client),
    origin: client.origin,
    token,
    expires: Date.now() + token.expires_in * 1000
  });
  await ctx.save();
}
async function remove(data, id) {
  const link = data.links.find(x => x.id === id);
  check(link, "binding");
  await oauth.revoke({ body: { client_id: id, token: link.token.refresh_token } });
  data.links = data.links.filter(x => x !== link);
  data.tasks = data.tasks.filter(t => t.link !== id);
}
async function session(ctx, link) {
  await ctx.guard();
  check(link && link.origin === access.origin(), "binding");
  if (link.expires < Date.now() + 15000) {
    try {
      link.token = await oauth.exchange(
        {
          ...local,
          body: {
            grant_type: "refresh_token",
            client_id: link.id,
            resource: link.origin + "/mcp",
            refresh_token: link.token.refresh_token
          }
        },
        link.origin
      );
    } catch {
      fail("binding");
    }
    link.expires = Date.now() + link.token.expires_in * 1000;
    await ctx.save();
  }
  const digest = access.hash(link.token.access_token);
  const client = await transport.authenticate(digest, link.origin, local, ctx.signal);
  check(
    client &&
      client._id === link.id &&
      access.hash(client.generation) === link.version &&
      String(client.owner) === String(ctx.owner) &&
      client.redirectUri === callback() &&
      catalog.scope(client) === link.token.scope &&
      client.tool === link.tool,
    "binding"
  );
  const actor = await access.principal(client, client.grant);
  check(actor && actor.until > Date.now(), "binding");
  return { client, digest, user: actor.user };
}
async function call(ctx, link, name, args) {
  check(link?.names.includes(name), "binding");
  const { client, digest, user } = await session(ctx, link);
  check(await transport.reserve(client, digest), "quota");
  const live = async () => {
    await ctx.guard();
    const active = await transport.authenticate(digest, link.origin, local, ctx.signal);
    return !!(active && active.generation === client.generation && (await access.principal(active, active.grant)));
  };
  let invoke;
  catalog.register(
    {
      registerTool(key, spec, handler) {
        if (key === name) invoke = () => handler(spec.inputSchema.parse(args));
      }
    },
    user,
    client,
    live
  );
  check(invoke, "binding");
  await access.receipt({ user }, "chatgpt", client, "admit", "tool", { tool: name });
  check(await live(), "binding");
  const result = await invoke();
  check(result && !result.isError && result.structuredContent && (await live()), "tool");
  return result;
}
module.exports = { eligible, callback, link, remove, call, session };
