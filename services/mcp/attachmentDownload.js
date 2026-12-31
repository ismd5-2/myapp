"use strict";
const { z, ref, day, hash, check } = require("../zaloBot/common");
const botProfiles = require("../zaloBot/profiles");
const botTools = require("../zaloBot/mediaTools");
const botInbox = require("../zaloBot/inbox");
const botPolicy = require("../zaloBot/policy");
const facebook = require("../facebook/delegation");
const accounts = require("../facebook/accounts");
const actions = require("../facebook/agentActions");
const transport = require("./transport");
const access = require("./policy");
const limits = require("./attachmentLimits");
const cache = require("./downloadCache");
const incoming = require("./incomingFile");
const metadata = z.strictObject({ messageRef: ref, attachmentRef: ref });

async function source(channel, client, refs, user) {
  if (channel === "facebook") {
    const file = await actions.fileSource(client, refs);
    return { ...file, load: async guard => file.fetch(await accounts.get(client.facebookChannel), guard) };
  }
  const select = service => (channel === "telegram" ? service.telegram : service);
  const flags = await select(botPolicy).flags();
  check(flags.media && !flags.stopped && refs.messageRef === refs.attachmentRef);
  const file = await select(botInbox).attachment(client, refs.attachmentRef);
  check(!file.policy.stopped && file.item.type !== "link");
  return {
    ...file,
    load: async guard => {
      const resolved = await select(botProfiles).resolve(user, client);
      check(resolved);
      return select(botTools).fetchBytes(client, resolved.bot, file.item, guard);
    }
  };
}
const deadline = file => Math.min(+file.receivedAt + day, +file.expires);
module.exports = function download(channel) {
  const profile = channel === "facebook" ? facebook : channel === "telegram" ? botProfiles.telegram : botProfiles;
  const tool = channel + "_attachment_read";
  const permitted = client => client.tool === profile.tool && profile.granted(client).includes(tool);
  return async (req, res, origin) => {
    res.locals.mcpPrivate = true;
    if (req.method !== "GET") return res.set("Allow", "GET").status(405).end();
    const { client, digest, challenge } = await transport.bearer(req, origin);
    if (!client) return res.set(challenge.headers).status(401).end();
    const deny = () => res.status(403).json({ error: "unavailable" });
    if (!permitted(client)) return deny();
    let refs;
    try {
      check(
        req.originalUrl === "/mcp/" + channel + "/attachments" &&
          req.headersDistinct[limits.metaHeader]?.length === 1 &&
          !req.get("range") &&
          !req.get("transfer-encoding") &&
          !Number(req.get("content-length"))
      );
      refs = metadata.parse(limits.metadata(req.get(limits.metaHeader)));
    } catch {
      return res.status(400).json({ error: "invalid_metadata" });
    }
    if (!(await transport.reserve(client, digest)))
      return res.set("Retry-After", "60").status(429).json({ error: "rate_limited" });
    const actor = await access.principal(client, client.grant);
    if (!actor) return deny();
    const record = decision =>
      access.receipt(req, "request", client, decision, "download", { method: "tools/call", tool });
    const release = limits.acquire();
    if (!release) return res.set("Retry-After", "2").status(503).json({ error: "download_busy" });
    try {
      const file = await source(channel, client, refs, actor.user);
      const expires = deadline(file);
      if (expires <= Date.now()) return res.status(410).json({ error: "expired" });
      check(Number.isFinite(expires));
      const key = hash(channel, client.owner, client._id, client.generation, client.binding, refs, file.item, expires);
      async function guard() {
        const fresh = await transport.authenticate(digest, origin, req);
        if (
          !fresh ||
          fresh._id !== client._id ||
          fresh.binding !== client.binding ||
          fresh.generation !== client.generation ||
          !permitted(fresh) ||
          !(await access.principal(fresh, fresh.grant))
        )
          return false;
        const current = await source(channel, fresh, refs, actor.user);
        return (
          !res.destroyed &&
          !req.aborted &&
          expires > Date.now() &&
          deadline(current) === expires &&
          hash(current.item) === hash(file.item)
        );
      }
      await record("admit");
      const large = () => res.status(413).json({ error: "file_too_large", maxBytes: limits.maxBytes });
      if (file.item.size > limits.maxBytes || file.item.bytes > limits.maxBytes) return large();
      const quota = () => res.set("Retry-After", "1800").status(429).json({ error: "download_quota" });
      const settle = await limits.claimDownload(client);
      if (!settle) return quota();
      const cached = await cache.read(key, expires);
      let bytes = cached;
      if (!bytes) {
        try {
          bytes = await file.load(guard);
        } catch (error) {
          if (error.message === "file_too_large") return large();
          if (!(await guard())) return deny();
          return res.status(502).json({ error: "source_unavailable" });
        }
      }
      if (bytes.length > limits.maxBytes) return large();
      if (!(await settle(bytes.length))) return quota();
      let verified;
      try {
        verified = await incoming.validate(channel, file.item, bytes);
      } catch {
        return res.status(415).json({ error: "invalid_media" });
      }
      if (!cached) {
        check(await guard());
        await cache.put(key, expires, bytes);
      }
      await record("allow");
      check(await guard());
      res
        .set({
          "Content-Type": verified.mime,
          "Content-Length": String(bytes.length),
          "Content-Disposition": 'attachment; filename="attachment.' + verified.format + '"',
          "X-Content-Type-Options": "nosniff",
          "X-MCP-Expires-At": new Date(expires).toISOString(),
          "X-Accel-Buffering": "no"
        })
        .end(bytes);
    } catch {
      await record("deny");
      if (!res.destroyed && !res.headersSent) return deny();
    } finally {
      release();
    }
  };
};
