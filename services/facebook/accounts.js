"use strict";
const { Setup } = require("../../models/Facebook");
const { current } = require("../releaseIdentity");
const { unwrap } = require("../zaloBot/common");
const { eligible, channels, fromEnv } = require("./config");

// Existing native/standalone installs stay under host control, including partial settings.
const keys = [
  "FB_MESSENGER_OWNER_ID",
  "FB_PAGE_ID",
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
async function read() {
  if (external()) return { host: true, owner: process.env.FB_MESSENGER_OWNER_ID };
  return (
    (await Setup.findById(scope()).select("+page.sealed +personal.sealed").lean()) || { _id: scope(), revision: "new" }
  );
}
function resolve(row, channel) {
  if (!channels.includes(channel)) return null;
  if (row.host) return fromEnv(channel);
  const saved = row[channel];
  if (!saved) return null;
  const payload = unwrap(saved.sealed);
  if (
    payload.scope !== row._id ||
    payload.owner !== row.owner ||
    payload.channel !== channel ||
    payload.version !== saved.version
  )
    throw Error("facebook_settings_invalid");
  const cfg = fromEnv(channel, { ...payload.fields, FB_MESSENGER_OWNER_ID: row.owner });
  if (!cfg) throw Error("facebook_settings_invalid");
  return { ...cfg, version: saved.version };
}
async function get(channel) {
  return resolve(await read(), channel);
}
async function overview(user) {
  if (!eligible(user)) return null;
  const row = await read();
  if ((row.host || row.owner) && row.owner !== String(user._id)) return null;
  return {
    external: !!row.host,
    revision: row.revision || "host",
    channels: channels.map(channel => {
      const slot = row[channel];
      let cfg;
      try {
        cfg = resolve(row, channel);
      } catch {
        return { channel, invalid: true, configured: false };
      }
      return {
        channel,
        configured: !!cfg,
        account: cfg ? "••••" + (cfg.account.length > 4 ? cfg.account.slice(-4) : "") : null,
        notify: !!cfg?.notify,
        savedAt: slot?.savedAt || null,
        verifiedAt: slot?.verifiedAt || null,
        lastSeenAt: slot?.lastSeenAt || null
      };
    })
  };
}
async function observe(cfg, verified = false) {
  if (!cfg.version) return;
  const field = cfg.channel + (verified ? ".verifiedAt" : ".lastSeenAt");
  const match = {
    _id: scope(),
    owner: cfg.owner,
    [cfg.channel + ".version"]: cfg.version,
    $or: [{ [field]: { $exists: false } }, { [field]: { $lt: new Date(Date.now() - 60000) } }]
  };
  await Setup.updateOne(match, { $set: { [field]: new Date() } });
}
// Only the absence of managed channels is cached. Never cache credentials or grants.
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
module.exports = { external, read, resolve, get, overview, observe, shouldPoll, wake };
