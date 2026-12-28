"use strict";
const assert = require("node:assert/strict");
const { randomBytes, createHash } = require("node:crypto");
const mongoose = require("mongoose");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { Client: Registration } = require("../../models/Mcp");
const secret = () => randomBytes(32).toString("base64url");
module.exports = async function connect({ client, channel, endpoint, callback, q }) {
  const verifier = secret(),
    state = secret();
  const params = {
    response_type: "code",
    client_id: client.id,
    redirect_uri: callback,
    scope: client.scope,
    resource: endpoint,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state
  };
  const redirect = await fetch(endpoint + "/oauth/authorize?" + new URLSearchParams(params), {
    redirect: "manual"
  });
  assert.equal(redirect.status, 303);
  const handle = redirect.headers.get("location").split("#mcp-request=")[1];
  const info = await q("mcp/consent/inspect", { request: handle });
  assert.equal(info.client[channel].groups[0].automatic, true);
  assert.equal(info.client.durationHours, 0);
  const consent = await q("mcp/consent/decide", {
    request: handle,
    accept: true,
    background: true,
    independent: true
  });
  const exchange = async body => {
    const response = await fetch(endpoint + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ ...body, client_id: client.id, resource: endpoint })
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await exchange({
    grant_type: "authorization_code",
    code: new URL(consent.redirect).searchParams.get("code"),
    redirect_uri: callback,
    code_verifier: verifier
  });
  // The approving browser and device no longer exist. Inbox and send policy still apply.
  await Registration.updateOne(
    { _id: client.id, "grant.independent": true },
    { $set: { "grant.session": new mongoose.Types.ObjectId(), "grant.device": new mongoose.Types.ObjectId() } }
  ).then(result => assert.equal(result.matchedCount, 1));
  const renewed = await exchange({ grant_type: "refresh_token", refresh_token: first.refresh_token });
  assert.notEqual(renewed.access_token, first.access_token);
  const sdk = new Client(
    { name: "quangit-" + channel + "-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, logger: {} }
  );
  await sdk.connect(
    new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { Authorization: "Bearer " + renewed.access_token } }
    }),
    { timeout: 5000 }
  );
  return { sdk, bearer: renewed.access_token };
};
