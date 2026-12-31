"use strict";
const { createHash } = require("node:crypto");
const { z } = require("zod");
const { Client, Flow } = require("../../models/Mcp");
const AppError = require("../appError");
const catalog = require("./catalog");
const access = require("./policy");
const sessions = require("./sessions");
const { channelFor } = require("../zaloBot/inboxHealth");
const { view } = require("./management");
const { hash, nonce } = access;
const tokenSeconds = 300;
const metadataPath = "/.well-known/oauth-protected-resource/mcp";
const authorizationPath = "/.well-known/oauth-authorization-server";
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const clientId = z.string().refine(access.isClient);
const target = z.string().min(1).max(512);
const requested = z.strictObject({
  response_type: z.literal("code"),
  client_id: clientId,
  redirect_uri: target,
  scope: z.string().min(1).max(1024),
  resource: target,
  code_challenge: secret,
  code_challenge_method: z.literal("S256"),
  state: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[\x21-\x7e]+$/)
});
const tokenRequest = z.discriminatedUnion("grant_type", [
  z.strictObject({
    grant_type: z.literal("authorization_code"),
    client_id: clientId,
    code: secret,
    resource: target,
    redirect_uri: target,
    code_verifier: z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/)
  }),
  z.strictObject({
    grant_type: z.literal("refresh_token"),
    client_id: clientId,
    refresh_token: secret,
    resource: target,
    scope: z.string().min(1).max(1024).optional()
  })
]);
class OAuthError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}
function check(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new OAuthError("invalid_request");
  return result.data;
}
function matchesScope(client, value) {
  const expected = catalog.scope(client);
  if (!expected || !catalog.names(client).every(name => Object.hasOwn(catalog.scopes, name))) return false;
  return expected.split(" ").sort().join(" ") === value.split(" ").sort().join(" ");
}
function metadata(origin, resource) {
  const supported = Object.values(catalog.scopes);
  if (resource)
    return {
      resource: origin + "/mcp",
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: supported
    };
  return {
    issuer: origin,
    authorization_endpoint: origin + "/mcp/oauth/authorize",
    token_endpoint: origin + "/mcp/oauth/token",
    revocation_endpoint: origin + "/mcp/oauth/revoke",
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: supported
  };
}
async function authorize(req, origin) {
  const body = check(requested, req.query);
  const [server, client] = await Promise.all([access.policy(), Client.findById(body.client_id).lean()]);
  if (
    !server.enabled ||
    !client ||
    !access.usable(client, server) ||
    client.paused ||
    client.origin !== origin ||
    client.redirectUri !== body.redirect_uri
  )
    throw new OAuthError("invalid_request");
  if (body.resource !== origin + "/mcp") throw new OAuthError("invalid_target");
  if (!matchesScope(client, body.scope)) throw new OAuthError("invalid_scope");
  if (
    (await Flow.countDocuments({
      client: client._id,
      generation: client.generation,
      revision: server.revision,
      expiresAt: { $gt: new Date() }
    }).limit(10)) >= 10
  )
    throw new OAuthError("temporarily_unavailable", 429);
  const request = nonce();
  await Flow.create({
    _id: hash(request),
    client: client._id,
    generation: client.generation,
    revision: server.revision,
    state: body.state,
    challenge: body.code_challenge,
    expiresAt: new Date(Date.now() + 300000)
  });
  // The fragment is not sent in HTTP requests, server logs or Referrer headers.
  return "/admin?tab=core&coreTab=mcp#mcp-request=" + request;
}
async function consent(req, decide = false) {
  access.requireGrant(req.user);
  const parsed = z
    .strictObject(
      decide
        ? {
            request: secret,
            accept: z.boolean(),
            background: z.literal(true).optional(),
            independent: z.literal(true).optional()
          }
        : { request: secret }
    )
    .safeParse(req.body);
  if (!parsed.success) throw new AppError(400, "mcp.invalid");
  const { request, accept } = parsed.data;
  const filter = { _id: hash(request), codeHash: { $exists: false }, expiresAt: { $gt: new Date() } };
  const flow = await Flow.findOne(filter).select("+state").lean();
  const client =
    flow &&
    (await Client.findOne({ _id: flow.client, owner: req.user._id, generation: flow.generation })
      .select("+binding +bindings")
      .lean());
  if (!client || !(await access.current(client, flow.revision)) || !(await catalog.authorized(req.user, client)))
    throw new AppError(404, "mcp.request_expired");
  if (sessions.background(client)) access.requireGrant(req.user, "system.write");
  if (!decide) return { client: view(client), expiresAt: flow.expiresAt };
  if (accept && sessions.background(client) !== Boolean(parsed.data.background)) throw new AppError(400, "mcp.invalid");
  // Legacy bundle clients may still request device-bound background access.
  // A new independent delegation requires an explicit additional consent bit.
  const independent = parsed.data.independent === true;
  if (
    (independent && (!accept || !sessions.background(client))) ||
    (accept && sessions.background(client) && !sessions.managed(client) && !independent)
  )
    throw new AppError(400, "mcp.invalid");
  const callback = new URL(client.redirectUri);
  const code = nonce();
  await access.receipt(req, "consent", client, accept ? "admit" : "deny", accept ? "verified" : "declined", {
    independent,
    durationHours: client.durationHours ?? 8
  });
  const result = accept
    ? await Flow.updateOne(
        { ...filter, expiresAt: { $gt: new Date() } },
        {
          $set: {
            codeHash: hash(code),
            independent,
            session: req.authSessionId,
            device: req.adminActionContext.device,
            trustVersion: req.adminActionContext.version ?? 0,
            expiresAt: new Date(Date.now() + 60000)
          },
          $unset: { state: 1 }
        }
      )
    : await Flow.deleteOne(filter);
  if ((result.modifiedCount ?? result.deletedCount) !== 1) throw new AppError(409, "mcp.request_expired");
  callback.search = new URLSearchParams({
    ...(accept ? { code } : { error: "access_denied" }),
    state: flow.state,
    iss: client.origin
  });
  return { redirect: callback.href };
}

async function exchange(req, origin) {
  const body = check(tokenRequest, req.body);
  const client = await Client.findById(body.client_id).select("+grant +sessions +binding +bindings").lean();
  const server = await access.policy();
  const invalid = () => new OAuthError("invalid_grant");
  if (!client || client.paused || !server.enabled || client.origin !== origin) throw invalid();
  if (body.resource !== origin + "/mcp") throw new OAuthError("invalid_target");
  if (!sessions.permittedIp(req, client)) throw invalid();
  const managed = sessions.managed(client);
  const issuing = body.grant_type === "authorization_code";
  const scope = catalog.scope(client);
  if (body.scope !== undefined && !matchesScope(client, body.scope)) throw new OAuthError("invalid_scope");
  const match = { _id: client._id, generation: client.generation, paused: { $ne: true } };
  let binding;
  if (body.grant_type === "authorization_code") {
    if (client.redirectUri !== body.redirect_uri) throw invalid();
    const codeHash = hash(body.code);
    const challenge = createHash("sha256").update(body.code_verifier, "ascii").digest("base64url");
    const flow = await Flow.findOneAndDelete({
      client: client._id,
      revision: server.revision,
      generation: client.generation,
      challenge,
      codeHash,
      expiresAt: { $gt: new Date() }
    }).lean();
    if (!flow) {
      const reused = managed && client.sessions?.find(g => g.codeHash === codeHash);
      if (reused) {
        await sessions.drop(client, reused.ref);
        await access.receipt(req, "replay", client, "deny", "code_reused");
        access.changed(client.owner);
      } else if (client.grant?.codeHash === codeHash) {
        await access.disconnect({ ...match, "grant.codeHash": codeHash });
        await access.receipt(req, "replay", client, "deny", "code_reused");
        access.changed(client.owner);
      }
      throw invalid();
    }
    binding = {
      session: flow.session,
      device: flow.device,
      trustVersion: flow.trustVersion,
      revision: server.revision,
      codeHash,
      usedRefresh: [],
      independent: flow.independent === true,
      ...sessions.newSession(client, Date.now(), nonce)
    };
  } else if (managed || client.grant?.familyKey) {
    const grant = sessions.active(client, server.revision).find(g => sessions.family(g, body.refresh_token));
    if (!grant) throw invalid();
    if (grant.refreshHash !== hash(body.refresh_token)) {
      if (managed) await sessions.drop(client, grant.ref);
      else await access.disconnect({ ...match, "grant.ref": grant.ref });
      access.changed(client.owner);
      await access.receipt(req, "replay", client, "deny", "refresh_reused");
      throw invalid();
    }
    // Bundle sessions rotate independently. Single-tool clients retain their
    // existing generation so workers keep their delivery and approval fences.
    if (managed) {
      delete match.generation;
      match.sessions = {
        $elemMatch: { ref: grant.ref, refreshHash: grant.refreshHash, refreshUntil: { $gt: new Date() } }
      };
    } else {
      match["grant.ref"] = grant.ref;
      match["grant.refreshHash"] = grant.refreshHash;
      match["grant.refreshUntil"] = { $gt: new Date() };
    }
    binding = { ...grant, renewedAt: new Date() };
  } else {
    const grant = client.grant;
    const refreshHash = hash(body.refresh_token);
    if (!grant || grant.revision !== server.revision || grant.refreshUntil <= new Date()) throw invalid();
    if (grant.refreshHash !== refreshHash) {
      if (grant.usedRefresh.includes(refreshHash)) {
        await access.disconnect({ ...match, "grant.codeHash": grant.codeHash });
        await access.receipt(req, "replay", client, "deny", "refresh_reused");
        access.changed(client.owner);
      }
      throw invalid();
    }
    // Only legacy login-bound grants issued before 1.171 use the finite list.
    if (grant.usedRefresh.length >= 120) throw invalid();
    match["grant.refreshHash"] = refreshHash;
    binding = { ...grant, usedRefresh: [...grant.usedRefresh, refreshHash] };
  }
  const actor = await access.principal(client, binding, { issuing });
  if (!actor) {
    if (!issuing && binding.familyKey) {
      if (managed) await sessions.drop(client, binding.ref);
      else await access.disconnect({ ...match, "grant.ref": binding.ref });
      access.changed(client.owner);
    }
    throw invalid();
  }
  const now = Date.now();
  const until = binding.familyKey
    ? sessions.expiry(binding, actor, now)
    : Math.min(actor.until, binding.refreshUntil.getTime());
  const ttl = Math.min(tokenSeconds, Math.floor((until - now) / 1000));
  if (ttl <= 0) throw invalid();
  const token = nonce(),
    renew = binding.familyKey ? sessions.rotate(binding.familyKey) : nonce();
  const grant = {
    ...binding,
    accessHash: hash(token),
    accessUntil: new Date(now + 1000 * ttl),
    refreshHash: hash(renew),
    refreshUntil: new Date(until)
  };
  await access.receipt(req, "issue", client, "admit", body.grant_type);
  // A new code supersedes every pending code for this registration. A
  // simultaneous reuse of the same refresh token invalidates its family.
  const update = body.grant_type === "authorization_code" ? { grant, generation: nonce() } : { grant };
  const channel = issuing && channelFor(client.tool);
  const reset = channel && {
    inboxHeartbeat: 1,
    [channel + "WatchUntil"]: 1,
    [channel + "Wait"]: 1,
    [channel + "PrivateWait"]: 1,
    [channel + "AllWait"]: 1
  };
  const persisted = !managed
    ? await Client.updateOne(match, { $set: update, ...(reset && { $unset: reset }) })
    : issuing
      ? await sessions.insert(match, grant, now)
      : await Client.updateOne(match, { $set: { "sessions.$": grant } });
  if (!persisted.matchedCount) {
    if (managed && !issuing) {
      const duplicate = await sessions.drop(client, binding.ref);
      if (duplicate) {
        access.changed(client.owner);
        await access.receipt(req, "replay", client, "deny", "refresh_reused");
      }
    } else if (body.grant_type === "refresh_token") {
      const duplicate = await access.disconnect({
        _id: client._id,
        generation: client.generation,
        "grant.codeHash": grant.codeHash,
        ...(binding.familyKey ? { "grant.ref": binding.ref } : { "grant.usedRefresh": match["grant.refreshHash"] })
      });
      if (duplicate) {
        access.changed(client.owner);
        await access.receipt(req, "replay", client, "deny", "refresh_reused");
      }
    }
    throw invalid();
  }
  if (!(await access.current(client, grant.revision))) throw invalid();
  access.changed(client.owner);
  return { access_token: token, refresh_token: renew, token_type: "Bearer", expires_in: ttl, scope };
}
async function revoke(req) {
  const data = check(
    z.strictObject({ client_id: clientId, token: secret, token_type_hint: z.string().max(64).optional() }),
    req.body
  );
  const digest = hash(data.token);
  const bundle = await Client.findOneAndUpdate(
    {
      _id: data.client_id,
      tool: "bundle",
      sessions: { $elemMatch: { $or: [{ accessHash: digest }, { refreshHash: digest }] } }
    },
    { $pull: { sessions: { $or: [{ accessHash: digest }, { refreshHash: digest }] } } }
  ).lean();
  const client =
    bundle ||
    (await access.disconnect({
      _id: data.client_id,
      $or: [{ "grant.accessHash": digest }, { "grant.refreshHash": digest }]
    }));
  if (client) {
    access.changed(client.owner);
    await access.receipt(req, "revoke", client, "allow", "oauth");
  }
}
module.exports = { metadataPath, authorizationPath, metadata, authorize, exchange, consent, revoke, OAuthError };
