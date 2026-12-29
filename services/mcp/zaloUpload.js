"use strict";
// Optional companion for local files that cannot fit inside a 16 KiB MCP request.
// Authenticate, check the signed destination and reserve a slot before reading any bytes.
const express = require("express");
const access = require("./policy");
const transport = require("./transport");
const zalo = require("../zaloBot/profiles");
const media = require("../zaloBot/media");
const tools = require("../zaloBot/mediaTools");
const tool = "zalo_asset_upload";
const metadata = tools.specs[tool][0].omit({ url: true, base64: true, sticker: true });
async function upload(req, res, origin) {
  res.locals.mcpPrivate = true;
  const { client, digest, challenge } = await transport.bearer(req, origin);
  if (!client) return res.set(challenge.headers).status(401).end();
  if (client.tool !== zalo.tool || !zalo.granted(client).includes(tool)) return res.status(403).end();
  if (
    !req.is("application/octet-stream") ||
    req.originalUrl !== "/mcp/zalo/assets" ||
    req.headersDistinct["x-zalo-meta"]?.length !== 1
  )
    return res.status(415).end();
  let input;
  try {
    const header = req.get("x-zalo-meta");
    if (!/^[a-zA-Z0-9_-]{1,1800}$/.test(header)) throw Error();
    input = metadata.parse(JSON.parse(Buffer.from(header, "base64url").toString()));
  } catch {
    return res.status(400).end();
  }
  const actor = await access.principal(client, client.grant);
  const resolved = actor && (await zalo.resolve(actor.user, client));
  const p = input.groupRef
    ? resolved?.snapshot.groups.find(g => g.groupRef === input.groupRef)?.policy
    : resolved?.snapshot.privatePolicy;
  if (
    !p?.upload ||
    p.stopped ||
    !p.types.includes(input.format) ||
    input.format === "sticker" ||
    !(input.replyToMessageRef ? p.allowReply : input.groupRef && p.allowInitiate)
  )
    return res.status(403).end();
  const limit = media.limit(input.format);
  const length = Number(req.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > limit) return res.status(413).end();
  if (!(await transport.reserve(client, digest))) return res.status(429).end();
  const record = decision => access.receipt(req, "request", client, decision, "upload", { method: "tools/call", tool });
  const guard = async () => {
    const fresh = await transport.authenticate(digest, origin, req);
    return (
      !res.destroyed &&
      fresh?._id === client._id &&
      fresh.binding === client.binding &&
      fresh.generation === client.generation &&
      !!(await access.principal(fresh, fresh.grant))
    );
  };
  await record("admit");
  try {
    await new Promise((ok, fail) => express.raw({ limit, inflate: false })(req, res, err => (err ? fail(err) : ok())));
    if (!Buffer.isBuffer(req.body) || req.body.length !== length || !(await guard())) throw Error();
    const result = await tools.run(tool, { ...input, base64: req.body.toString("base64") }, client, resolved, guard);
    await record("allow");
    if (!(await guard())) return res.status(403).end();
    res.status(201).json(result);
  } catch {
    await record("deny");
    if (!res.destroyed) res.status(400).json({ error: "unavailable" });
  }
}
module.exports = { upload };
