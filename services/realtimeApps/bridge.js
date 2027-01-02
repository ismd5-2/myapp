const fs = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");
const App = require("../../models/RealtimeApp");
const User = require("../../models/User");
const secrets = require("../secretCrypto");

const enabled = { blocked: false, paused: false };
async function resolve({ by, value }, allowed = () => true) {
  if (!["key", "appId"].includes(by) || typeof value !== "string" || !/^[A-Za-z0-9_-]{12,64}$/.test(value)) return null;
  const row = await App.findOne({ [by]: value, ...enabled })
    .select("+secretEncrypted")
    .lean();
  if (!row) return null;
  const owner = await User.findOne({ _id: row.ownerId, status: "active", archivedAt: null })
    .select("role status active permissions.roles accountControl.lockedUntil")
    .lean();
  if (!owner || !allowed(owner)) return null;
  const secret = secrets.decrypt(row.secretEncrypted);
  if (!secret) return null;
  return {
    id: row.appId,
    key: row.key,
    secret,
    revision: row.revision,
    origins: row.origins,
    maxConnections: row.connections,
    maxBackendEventsPerSecond: row.rate,
    maxReadRequestsPerSecond: row.reads,
    maxEventPayloadInKb: row.payload,
    maxEventChannelsAtOnce: row.channels,
    enableClientMessages: false
  };
}
async function live(active, allowed = () => true) {
  if (!Array.isArray(active) || active.length > 500) throw Error();
  if (!active.length) return [];
  const ids = active.map(item => item.split(".")[0]);
  const rows = await App.find({ ...enabled, appId: { $in: ids } })
    .select("ownerId appId revision")
    .lean();
  const owners = new Set(
    (
      await User.find({ _id: { $in: rows.map(r => r.ownerId) }, status: "active", archivedAt: null })
        .select("role status active permissions.roles accountControl.lockedUntil")
        .lean()
    )
      .filter(allowed)
      .map(u => String(u._id))
  );
  return rows.filter(r => owners.has(String(r.ownerId))).map(r => r.appId + "." + r.revision);
}
async function listen(file, onSync, available = () => true, allowed = () => true) {
  const service = http.createServer({ requestTimeout: 2000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (req.method !== "POST" || !["/sync", "/resolve", "/validate"].includes(req.url)) throw Error();
      let raw = "";
      for await (const buf of req) {
        raw += buf;
        if (raw.length > 524288) throw Error();
      }
      const data = JSON.parse(raw);
      const serving = await available();
      if (req.url === "/resolve") return res.end(JSON.stringify(serving ? await resolve(data, allowed) : null));
      const active = serving ? await live(data.active, allowed) : [];
      if (req.url === "/sync") onSync(data, active);
      res.end(JSON.stringify({ active }));
    } catch {
      res.writeHead(503);
      res.end();
    }
  });
  if (fs.existsSync(file) && fs.lstatSync(file).isSocket()) fs.unlinkSync(file);
  service.listen(file);
  await once(service, "listening");
  fs.chmodSync(file, 0o660);
  return service;
}
module.exports = { listen, resolve, live };
