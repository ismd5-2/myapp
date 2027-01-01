"use strict";
// Only documented Sign in with ChatGPT (open-source, self-hosted) endpoints.
// This adapter never falls through to the site's paid assistant profiles.
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const keys = require("../../jwksCache");
const transport = require("../../adminAssistantTransport");
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const endpoint = issuer + "/api/accounts/oauth/token";
const permission = "chatgpt.tokens.use.direct";
const redirect = "http://127.0.0.1:1455/auth/callback";
const first = "dynamic_agent_client";
const random = () => crypto.randomBytes(32).toString("base64url");
const digest = value => crypto.createHash("sha256").update(value).digest("base64url");
class Fault extends Error {}
const fail = (code = "provider") => {
  throw new Fault(code);
};
function check(condition, code = "invalid") {
  if (!condition) fail(code);
}
function begin(host, registration, session, now = Date.now()) {
  const state = random(),
    verifier = random(),
    nonce = random();
  const pending = {
    nonce,
    verifier,
    state: digest(state),
    session: digest(session),
    expires: now + 300000,
    account: registration?.id
  };
  const query = new URLSearchParams({
    client_id: registration?.client || first,
    ...(!registration && { agent_name_hint: "ISMD5 ChatGPT Agent" }),
    ...(registration?.disabled && { prompt: "consent" }),
    ext_agent_host_id: host,
    response_type: "code",
    redirect_uri: redirect,
    scope: "openid profile email offline_access resource.invoke " + permission,
    resource,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: digest(verifier)
  });
  return { pending, url: issuer + "/api/accounts/authorize?" + query };
}
function validateReturn(pending, input, session, prior, now = Date.now()) {
  check(
    pending &&
      pending.expires > now &&
      pending.session === digest(session) &&
      pending.state === digest(input.state) &&
      pending.account === prior?.id,
    "expired"
  );
  if (input.error) fail("denied");
  const client = input.client_id || prior?.client;
  check(input.code && client && client !== first && (!prior || prior.client === client), "identity");
  return client;
}
function rejectProvider(code, status) {
  if (code === "subscription_sharing_usage_limit_exceeded" || status === 429) fail("limit");
  if (code === "subscription_sharing_user_not_eligible") fail("ineligible");
  if (
    code === "invalid_grant" ||
    code === "invalid_client" ||
    status === 401 ||
    code === "subscription_sharing_invalid_user"
  )
    fail("signin");
  if (code === "subscription_sharing_unsupported_capability" || code === "subscription_sharing_route_not_supported")
    fail("capability");
  if (status === 403 || code === "chatpass_v2_scope_not_authorized") fail("denied");
  if (
    status >= 500 ||
    code === "subscription_sharing_usage_unavailable" ||
    code === "subscription_sharing_user_unavailable"
  )
    fail("temporary");
  fail();
}
async function http(url, options = {}) {
  let res;
  try {
    res = await transport.request(url, { method: "GET", timeoutMs: 15000, ...options });
  } catch {
    fail("temporary");
  }
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    rejectProvider(typeof json?.error === "string" ? json.error : json?.error?.code, res.status);
  }
  return res;
}
async function metadata(field) {
  const doc = await (await http(issuer + "/.well-known/openid-configuration")).json();
  const url = new URL(doc[field]);
  check(
    doc.issuer === issuer && url.origin === issuer && !url.username && !url.password && !url.hash && !url.search,
    "identity"
  );
  return url.href;
}
async function verify(id, client, nonce, previous) {
  try {
    const header = jwt.decode(id, { complete: true })?.header;
    check(header?.alg === "RS256" && typeof header.kid === "string" && header.kid.length <= 256, "identity");
    const jwk = await keys.key(await metadata("jwks_uri"), header.kid);
    check(jwk?.kty === "RSA" && (!jwk.use || jwk.use === "sig") && (!jwk.alg || jwk.alg === header.alg), "identity");
    const claims = jwt.verify(id, crypto.createPublicKey({ key: jwk, format: "jwk" }), {
      algorithms: ["RS256"],
      issuer,
      audience: client,
      ...(nonce && { nonce })
    });
    check(
      Number.isFinite(claims.exp) &&
        typeof claims.sub === "string" &&
        claims.sub &&
        (!previous || previous.subject === claims.sub) &&
        (!claims.azp || claims.azp === client) &&
        (!Array.isArray(claims.aud) || claims.aud.length === 1 || claims.azp === client),
      "identity"
    );
    return { subject: claims.sub, email: typeof claims.email === "string" ? claims.email.slice(0, 200) : "" };
  } catch {
    fail("identity");
  }
}
async function token(client, fields) {
  const res = await http(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client, resource, ...fields }).toString()
  });
  return res.json();
}
function credentials(body, old) {
  const scopes = typeof body.scope === "string" ? body.scope.split(/\s+/) : old?.scopes || [];
  const disabled = !scopes.includes(permission) || !scopes.includes("resource.invoke");
  check(
    disabled ||
      (typeof body.access_token === "string" &&
        body.access_token &&
        /^bearer$/i.test(body.token_type) &&
        Number.isSafeInteger(body.expires_in) &&
        body.expires_in > 0),
    "signin"
  );
  return {
    scopes,
    disabled,
    access: disabled ? undefined : body.access_token,
    refresh: body.refresh_token || old?.refresh,
    expires: Date.now() + (body.expires_in || 0) * 1000
  };
}
async function finish(pending, input, session, prior) {
  const client = validateReturn(pending, input, session, prior);
  const body = await token(client, {
    grant_type: "authorization_code",
    code: input.code,
    code_verifier: pending.verifier,
    redirect_uri: redirect
  });
  const identity = await verify(body.id_token, client, pending.nonce, prior);
  return { ...identity, client, id: prior?.id || random(), ...credentials(body) };
}
async function authorize(account, save) {
  check(account && !account.disabled && account.access, "signin");
  if (account.expires <= Date.now() + 60000) {
    check(account.refresh, "signin");
    const body = await token(account.client, { grant_type: "refresh_token", refresh_token: account.refresh });
    if (body.id_token) await verify(body.id_token, account.client, null, account);
    Object.assign(account, credentials(body, account));
    await save();
    check(!account.disabled, "denied");
  }
  return { Authorization: "Bearer " + account.access };
}
async function revoke(account) {
  if (!account.refresh) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await http(await metadata("revocation_endpoint"), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: account.client,
          token: account.refresh,
          token_type_hint: "refresh_token"
        }).toString()
      });
      res.cancel?.();
      return res.status === 200;
    } catch (err) {
      if (err.message !== "temporary" || attempt) return false;
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
  return false;
}
async function models(headers) {
  const data = await (await http(resource + "/models", { headers })).json();
  check(Array.isArray(data.models), "capability");
  return data.models
    .filter(m => m.visibility === "list" && typeof m.slug === "string" && /^[\w.:-]{1,128}$/.test(m.slug))
    .slice(0, 100)
    .map(m => ({ id: m.slug, label: String(m.display_name || m.slug).slice(0, 120) }));
}
// Do not publish partial deltas. A plan error can arrive inside a successful HTTP stream.
async function receive(body) {
  const decoder = new TextDecoder();
  let buffer = "",
    done = false,
    answer;
  function frame(data) {
    const value = data
      .split(/\r?\n/)
      .filter(l => l.startsWith("data:"))
      .map(l => l.slice(5).trimStart())
      .join("\n");
    if (!value || value === "[DONE]") return;
    const event = JSON.parse(value);
    if (["response.failed", "response.incomplete", "error"].includes(event.type))
      rejectProvider(event.response?.error?.code || event.error?.code || event.code);
    if (event.type !== "response.completed") return;
    const r = event.response;
    check(!done && r && (!r.status || r.status === "completed") && Array.isArray(r.output), "incomplete");
    const text = r.output
      .filter(m => m.type === "message" && m.role === "assistant")
      .flatMap(m => m.content || [])
      .filter(c => c.type === "output_text" && typeof c.text === "string")
      .map(c => c.text)
      .join("\n")
      .trim();
    check(text && text.length <= 12000, "incomplete");
    const u = r.usage;
    answer = { text, tokens: Number.isSafeInteger(u?.total_tokens) && u.total_tokens >= 0 ? u.total_tokens : null };
    done = true;
  }
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop();
    for (const part of parts) frame(part);
  }
  frame(buffer + decoder.decode());
  check(done, "incomplete");
  return answer;
}
async function respond(headers, model, instructions, content, signal) {
  const res = await http(resource + "/responses", {
    method: "POST",
    signal,
    timeoutMs: 50000,
    headers: { ...headers, "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ model, store: false, stream: true, instructions, input: [{ role: "user", content }] })
  });
  try {
    check(/^text\/event-stream\b/i.test(res.headers.get("content-type")), "incomplete");
    return await receive(res.body);
  } finally {
    res.cancel?.();
  }
}
module.exports = {
  Fault,
  check,
  fail,
  begin,
  finish,
  validateReturn,
  credentials,
  authorize,
  verify,
  revoke,
  models,
  respond,
  receive,
  rejectProvider
};
