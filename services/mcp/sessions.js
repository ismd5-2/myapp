"use strict";
// Read bundles have independent grants. A login-bound grant never becomes
// a background grant by refresh, by changing sessions or by upgrading.
const { randomBytes, createHmac, timingSafeEqual } = require("node:crypto");
const { isIP } = require("node:net");
const { z } = require("zod");
const { Client } = require("../../models/Mcp");
const AppError = require("../appError");

const hour = 3600000;
const idle = 30 * 24 * hour;
const maxSessions = 5;
const durations = [8, 24, 168, 720, 2160, 0];
const managed = client => client?.tool === "bundle";
const background = client => durations.includes(client?.durationHours) && client.durationHours !== 8;
function normalize(ip) {
  if (typeof ip !== "string" || ip.includes("%") || !isIP(ip)) return null;
  if (isIP(ip) === 4) return ip;
  if (/^::ffff:/i.test(ip) && isIP(ip.slice(7)) === 4) return ip.slice(7);
  return new URL("http://[" + ip + "]").hostname.slice(1, -1);
}
const options = {
  durationHours: z
    .number()
    .int()
    .refine(value => durations.includes(value))
    .default(8),
  allowedIps: z.array(z.string().trim().max(45).transform(normalize).refine(Boolean)).max(8).default([]),
  perHour: z.number().int().min(1).max(1800).optional(),
  perDay: z.number().int().min(1).max(43200).optional()
};
function permittedIp(req, client) {
  return !client.allowedIps?.length || client.allowedIps.includes(normalize(req.ip || req.socket?.remoteAddress));
}
// A fresh random value plus a family-specific tag lets us detect replay
// of ANY spent refresh token without keeping an unbounded list. The tag
// identifies a family only. Issuance still requires the exact current hash.
function tag(key, bytes) {
  return createHmac("sha256", key).update(bytes).digest().subarray(0, 16);
}
function rotate(key) {
  const bytes = randomBytes(16);
  return Buffer.concat([bytes, tag(key, bytes)]).toString("base64url");
}
function family(grant, value) {
  if (!grant.familyKey) return false;
  const bytes = Buffer.from(value, "base64url");
  return (
    bytes.length === 32 &&
    bytes.toString("base64url") === value &&
    timingSafeEqual(bytes.subarray(16), tag(grant.familyKey, bytes.subarray(0, 16)))
  );
}
function newSession(client, now, nonce) {
  const hours = client.durationHours ?? 8;
  if (!durations.includes(hours)) throw new AppError(400, "mcp.invalid");
  const absoluteUntil = hours ? new Date(now + hours * hour) : null;
  return {
    ref: nonce(),
    issuedAt: new Date(now),
    absoluteUntil,
    familyKey: nonce(),
    background: background(client),
    refreshUntil: new Date(Math.min(absoluteUntil?.getTime() ?? Infinity, now + idle))
  };
}
function expiry(grant, actor, now) {
  return Math.min(actor.until, grant.absoluteUntil?.getTime() ?? Infinity, now + idle);
}
function active(client, revision, now = Date.now()) {
  if (client.paused || !require("./limits").live(client, now)) return [];
  const grants = managed(client) ? client.sessions || [] : [client.grant];
  return grants.filter(g => g && g.revision === revision && g.refreshUntil?.getTime() > now);
}
function project(g) {
  return {
    id: g.ref,
    issuedAt: g.issuedAt,
    renewedAt: g.renewedAt || null,
    lastRequestAt: g.lastRequestAt || null,
    background: g.background === true,
    independent: g.independent === true,
    authorizedUntil: g.refreshUntil,
    accessUntil: g.accessUntil
  };
}
async function insert(match, grant, now) {
  // Consent consumes a generation exactly once. Other established sessions
  // remain valid. Never evict a working connection to admit an incoming one.
  const live = {
    $filter: {
      input: { $ifNull: ["$sessions", []] },
      as: "g",
      cond: { $and: [{ $eq: ["$$g.revision", grant.revision] }, { $gt: ["$$g.refreshUntil", new Date(now)] }] }
    }
  };
  const generation = randomBytes(32).toString("base64url");
  return Client.updateOne(
    { ...match, tool: "bundle", $expr: { $lt: [{ $size: live }, maxSessions] } },
    [{ $set: { generation, sessions: { $concatArrays: [live, [{ $literal: grant }]] } } }],
    { updatePipeline: true }
  );
}
async function drop(client, ref) {
  const result = await Client.updateOne(
    { _id: client._id, owner: client.owner, tool: "bundle", "sessions.ref": ref },
    { $pull: { sessions: { ref } } }
  );
  return result.modifiedCount === 1;
}
async function revokeOne(req) {
  const access = require("./policy");
  access.requireGrant(req.user);
  if (!access.isClient(req.params.id) || !/^[\w-]{43}$/.test(req.params.ref))
    throw new AppError(404, "errors.not_found");
  const client = await Client.findOne({ _id: req.params.id, owner: req.user._id, tool: "bundle" }).lean();
  if (!client || !(await drop(client, req.params.ref))) throw new AppError(404, "errors.not_found");
  access.changed(client.owner);
  await access.receipt(req, "revoke", client, "allow", "session");
  return { revoked: true };
}
module.exports = {
  maxSessions,
  durations,
  options,
  managed,
  background,
  normalize,
  permittedIp,
  rotate,
  family,
  newSession,
  expiry,
  active,
  project,
  insert,
  drop,
  revokeOne
};
