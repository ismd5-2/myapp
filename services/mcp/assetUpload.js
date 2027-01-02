"use strict";
const express = require("express");
const AppError = require("../appError");
const access = require("./policy");
const transport = require("./transport");
const limits = require("./attachmentLimits");
const raw = express.raw({ limit: limits.maxBytes, inflate: false });
const publicErrors = new Map([
  ["scanner_not_configured", 503],
  ["scanner_unavailable", 503],
  ["asset_rejected", 422],
  ["invalid_asset_format", 400],
  ["asset_quota", 429]
]);

function rejectAsset(res, channel, err) {
  if (channel === "facebook") return res.status(400).json({ error: "invalid_or_unavailable_asset" });
  const code = err instanceof AppError && err.diagnosticCode;
  const status = publicErrors.get(code);
  if (status) {
    if (code === "asset_quota") res.set("Retry-After", "1800");
    return res.status(status).json({ error: code });
  }
  // Never distinguish a missing, expired or inaccessible conversation.
  if (err instanceof AppError && err.i18nKey === channel + ".unavailable")
    return res.status(403).json({ error: "asset_not_allowed" });
  return res.status(503).json({ error: "asset_unavailable" });
}

module.exports = function assetUpload({ channel, profile, tool, headerName, parse, prepare }) {
  return async function upload(req, res, origin) {
    res.locals.mcpPrivate = true;
    const { client, digest, challenge } = await transport.bearer(req, origin);
    if (!client) return res.set(challenge.headers).status(401).end();
    const permitted = c => c.tool === profile.tool && profile.granted(c).includes(tool);
    if (!permitted(client)) return res.status(403).end();
    if (
      !req.is("application/octet-stream") ||
      req.originalUrl !== "/mcp/" + channel + "/assets" ||
      req.get("content-encoding")
    )
      return res.status(415).json({ error: "expected_octet_stream" });
    const headers = [limits.metaHeader, headerName].filter(name => req.headersDistinct[name]);
    if (headers.length !== 1 || req.headersDistinct[headers[0]].length !== 1)
      return res.status(415).json({ error: "expected_metadata" });
    let input;
    try {
      input = parse(req.get(headers[0]), headers[0] === limits.metaHeader);
    } catch {
      return res.status(400).json({ error: "invalid_metadata" });
    }
    const length = Number(req.get("content-length"));
    if (!Number.isSafeInteger(length) || length <= 0) return res.status(411).json({ error: "content_length_required" });
    if (length > limits.maxBytes) return res.status(413).json({ error: "file_too_large", maxBytes: limits.maxBytes });
    const actor = await access.principal(client, client.grant);
    const plan = actor && (await prepare(input, actor.user, client));
    if (!plan) return res.status(403).json({ error: "asset_not_allowed" });
    const release = limits.acquire();
    if (!release) return res.set("Retry-After", "2").status(503).json({ error: "upload_busy" });
    try {
      if (!(await transport.reserve(client, digest)))
        return res.set("Retry-After", "60").status(429).json({ error: "rate_limited" });
      if (!(await limits.reserve(client, length)))
        return res.set("Retry-After", "1800").status(429).json({ error: "asset_quota" });
      const record = decision =>
        access.receipt(req, "request", client, decision, "upload", { method: "tools/call", tool });
      const guard = async () => {
        const fresh = await transport.authenticate(digest, origin, req);
        return (
          !res.destroyed &&
          fresh?._id === client._id &&
          fresh.binding === client.binding &&
          fresh.generation === client.generation &&
          permitted(fresh) &&
          !!(await access.principal(fresh, fresh.grant))
        );
      };
      await record("admit");
      try {
        await new Promise((ok, fail) => raw(req, res, err => (err ? fail(err) : ok())));
        if (!Buffer.isBuffer(req.body) || req.body.length !== length) {
          await record("deny");
          return res.status(400).json({ error: "invalid_body" });
        }
        if (!(await guard())) {
          await record("deny");
          return res.status(403).end();
        }
        const base64 = req.body.toString("base64");
        req.body = undefined;
        const result = await plan.stage(base64, guard);
        if (!(await guard())) {
          await record("deny");
          return res.status(403).end();
        }
        await record("allow");
        if (!(await guard())) {
          await record("deny");
          return res.status(403).end();
        }
        res.status(201).json(result);
      } catch (err) {
        await record("deny");
        if (!res.destroyed && !res.headersSent) rejectAsset(res, channel, err);
      } finally {
        req.body = undefined;
      }
    } finally {
      release();
    }
  };
};
