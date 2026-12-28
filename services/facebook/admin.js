"use strict";
const { z } = require("zod");
const { Setup } = require("../../models/Facebook");
const { Client } = require("../../models/Mcp");
const access = require("../mcp/policy");
const { eligible, channels, tool, numeric, secret, fromEnv } = require("./config");
const accounts = require("./accounts");
const inbox = require("./inbox");
const { wrap, id } = require("../zaloBot/common");
const AppError = require("../appError");
const key = z.string().refine(secret);
const common = {
  account: z.string().refine(numeric),
  notify: z.strictObject({ url: z.string().max(1024), key }).optional()
};
const schema = {
  page: z.strictObject({ ...common, token: key, appSecret: key, verify: key }),
  personal: z.strictObject({ ...common, bridgeSecret: key })
};
const command = z.strictObject({
  channel: z.enum(channels),
  revision: z.string().max(64),
  action: z.enum(["save", "remove"]),
  values: z.unknown().optional()
});
const stale = () => {
  throw new AppError(409, "mcp.stale");
};
const invalid = () => {
  throw new AppError(400, "mcp.facebookInvalid");
};
function fieldsFor(channel, values, row, owner) {
  const parsed = schema[channel].safeParse(values);
  if (!parsed.success) invalid();
  const data = parsed.data;
  const fields =
    channel === "page"
      ? {
          FB_PAGE_ID: data.account,
          FB_PAGE_APP_SECRET: data.appSecret,
          FB_PAGE_ACCESS_TOKEN: data.token,
          FB_PAGE_VERIFY_TOKEN: data.verify
        }
      : { FB_PERSONAL_ID: data.account, FB_PERSONAL_BRIDGE_SECRET: data.bridgeSecret };
  if (data.notify) Object.assign(fields, { FB_MCP_EVENT_URL: data.notify.url, FB_MCP_EVENT_SECRET: data.notify.key });
  const cfg = fromEnv(channel, { ...fields, FB_MESSENGER_OWNER_ID: owner });
  if (!cfg || (data.notify && !cfg.notify)) invalid();
  const other = accounts.resolve(row, channel === "page" ? "personal" : "page");
  const secrets = c => [c?.token, c?.key, c?.verify, c?.notify?.key].filter(Boolean);
  if (secrets(cfg).some(k => secrets(other).includes(k))) invalid();
  return fields;
}
async function manage(req) {
  const user = await access.adminActor(req);
  if (!eligible(user) || accounts.external()) throw new AppError(403, "errors.forbidden");
  const parsed = command.safeParse(req.body);
  if (!parsed.success) invalid();
  const { channel, action, revision, values } = parsed.data;
  const row = await accounts.read(),
    owner = String(user._id);
  if (row.host || (row.owner && row.owner !== owner)) throw new AppError(403, "errors.forbidden");
  if (row.revision !== revision) stale();
  const remove = action === "remove";
  const client = await Client.findOne({ tool, facebookChannel: channel }).select("owner").lean();
  if (client && String(client.owner) !== owner) stale();
  if (client && !remove) throw new AppError(409, "mcp.facebookLinked");
  const $set = { revision: id(), owner },
    $unset = {};
  if (remove) {
    if (!row[channel] || values !== undefined) invalid();
    $unset[channel] = 1;
    if (!channels.some(c => c !== channel && row[c])) {
      delete $set.owner;
      $unset.owner = 1;
    }
  } else {
    const fields = fieldsFor(channel, values, row, owner),
      version = id();
    $set[channel] = { version, savedAt: new Date(), sealed: wrap({ scope: row._id, owner, channel, version, fields }) };
  }
  await access.receipt(req, "facebook_" + action, null, "admit", channel);
  try {
    const result = await Setup.updateOne({ _id: row._id, revision }, { $set, $unset }, { upsert: revision === "new" });
    if (!result.matchedCount && !result.upsertedCount) stale();
  } catch (error) {
    if (error.code === 11000) stale();
    if (error instanceof AppError) throw error;
    throw new AppError(503, "mcp.failed");
  }
  accounts.wake();
  // The version change already invalidates tokens, including in other Node processes.
  if (remove && client) {
    await Client.deleteOne({ _id: client._id, owner, tool, facebookChannel: channel });
    await inbox.cancel({ client: client._id });
  }
  access.changed(owner);
  await access.receipt(req, "facebook_" + action, null, "allow", channel);
  return { channel, configured: !remove };
}
module.exports = { manage };
