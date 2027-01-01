"use strict";
const { Setup } = require("../../models/Facebook");
const { current } = require("../releaseIdentity");
const { wrap, unwrap, id } = require("../zaloBot/common");
const { eligible, channels, fromEnv, kind, connectionIssues, goDiagnostic } = require("./config");

const keys = [
  "FB_MESSENGER_OWNER_ID",
  "FB_PAGE_ID",
  "FB_PAGE_APP_ID",
  "FB_PAGE_APP_SECRET",
  "FB_PAGE_ACCESS_TOKEN",
  "FB_PAGE_VERIFY_TOKEN",
  "FB_PERSONAL_ID",
  "FB_PERSONAL_BRIDGE_SECRET",
  "FB_MCP_EVENT_URL",
  "FB_MCP_EVENT_SECRET"
];
const external = () => keys.some(k => !!process.env[k]);
const scope = () => "messenger-" + current().environment;
const slots = row => [...channels, ...Object.keys(row.extra || {}).filter(k => kind(k) && !channels.includes(k))];
const path = name => (channels.includes(name) ? name : "extra." + name);
const stored = (row, name) => (channels.includes(name) ? row[name] : row.extra?.[name]);
async function read() {
  if (external()) return { host: true, owner: process.env.FB_MESSENGER_OWNER_ID };
  return (
    (await Setup.findById(scope()).select("+page.sealed +personal.sealed +extra").lean()) || {
      _id: scope(),
      revision: "new"
    }
  );
}
function resolve(row, slot) {
  const channel = kind(slot);
  if (!channel) return null;
  if (row.host) return slot === channel ? fromEnv(channel) : null;
  const saved = stored(row, slot);
  if (!saved) return null;
  const payload = unwrap(saved.sealed);
  if (
    payload.scope !== row._id ||
    payload.owner !== row.owner ||
    payload.channel !== slot ||
    payload.version !== saved.version
  )
    throw Error("facebook_settings_invalid");
  const cfg = fromEnv(channel, { ...payload.fields, FB_MESSENGER_OWNER_ID: row.owner });
  if (!cfg) throw Error("facebook_settings_invalid");
  return { ...cfg, slot, version: saved.version, session: payload.session, label: payload.label };
}
// Only after resolve() has verified the sealed slot and the owner has stopped it.
function audience(saved, allPeers) {
  const payload = unwrap(saved.sealed);
  payload.session.allPeers = allPeers;
  payload.version = id();
  return { version: payload.version, savedAt: new Date(), monitor: saved.monitor, sealed: wrap(payload) };
}
// Only after re-verifying the same UID on a stopped slot. The OAuth binding,
// signing key, audience, webhook and encryption mode stay unchanged.
function renew(saved, cookie) {
  const payload = unwrap(saved.sealed);
  payload.session.cookie = cookie;
  return { version: saved.version, savedAt: new Date(), monitor: saved.monitor, sealed: wrap(payload) };
}
function valid(row, channel) {
  const result = [];
  for (const slot of slots(row)) {
    if (kind(slot) !== channel) continue;
    try {
      const cfg = resolve(row, slot);
      if (cfg) result.push(cfg);
    } catch {
      /* A broken slot can still be removed by its owner. */
    }
  }
  return result;
}
async function get(slot) {
  return resolve(await read(), slot);
}
async function overview(user) {
  if (!eligible(user)) return null;
  const row = await read();
  if ((row.host || row.owner) && row.owner !== String(user._id)) return null;
  return {
    external: !!row.host,
    revision: row.revision || "host",
    channels: slots(row).map(slot => {
      const channel = kind(slot);
      const saved = stored(row, slot);
      let cfg;
      try {
        cfg = resolve(row, slot);
      } catch {
        return { channel, slot, invalid: true, configured: false };
      }
      return {
        channel,
        slot,
        configured: !!cfg,
        label: cfg?.label,
        account: cfg ? "••••" + (cfg.account.length > 4 ? cfg.account.slice(-4) : "") : null,
        notify: !!cfg?.notify,
        managed: !!cfg?.session,
        e2ee: !!cfg?.session?.e2ee,
        allPeers: cfg?.session?.allPeers === true,
        running: !!saved?.run,
        monitor: !!cfg?.session && (saved?.monitor ?? (!!saved?.run && !saved?.probe)),
        sessionCheckedAt: saved?.sessionCheckedAt || null,
        sessionIssue: connectionIssues.includes(saved?.sessionIssue) ? saved.sessionIssue : null,
        state:
          saved?.run && saved.state === "online" && +saved.until <= Date.now() ? "starting" : saved?.state || "stopped",
        connectionIssue:
          saved?.state === "failed" && connectionIssues.includes(saved.connectionIssue) ? saved.connectionIssue : null,
        goDiagnostic:
          cfg?.session?.e2ee && saved?.state === "failed" && saved.goDiagnostic
            ? (goDiagnostic.safeParse(saved.goDiagnostic).data ?? null)
            : null,
        checkedAt: saved?.checkedAt || null,
        savedAt: saved?.savedAt || null,
        verifiedAt: saved?.verifiedAt || null,
        lastSeenAt: saved?.lastSeenAt || null
      };
    })
  };
}
async function observe(cfg, verified = false) {
  if (!cfg.version) return;
  const prefix = path(cfg.slot);
  const field = prefix + (verified ? ".verifiedAt" : ".lastSeenAt");
  const match = {
    _id: scope(),
    owner: cfg.owner,
    [prefix + ".version"]: cfg.version,
    $or: [{ [field]: { $exists: false } }, { [field]: { $lt: new Date(Date.now() - 60000) } }]
  };
  await Setup.updateOne(match, { $set: { [field]: new Date() } });
}
let idleUntil = 0;
function wake() {
  idleUntil = 0;
}
async function shouldPoll() {
  if (external()) return !!(fromEnv("page") || fromEnv("personal")?.notify);
  if (Date.now() < idleUntil) return false;
  const active = await Setup.exists({ _id: scope(), owner: { $exists: true } });
  if (!active) idleUntil = Date.now() + 15000;
  return !!active;
}
module.exports = {
  external,
  scope,
  read,
  resolve,
  slots,
  stored,
  path,
  valid,
  get,
  overview,
  audience,
  renew,
  observe,
  shouldPoll,
  wake
};
