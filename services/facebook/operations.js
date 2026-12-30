"use strict";
const { z } = require("zod");
const access = require("../mcp/policy");
const accounts = require("./accounts");
const { eligible, kind, slotPattern } = require("./config");
const { dispatch, claim, finish } = require("./mailbox");
const AppError = require("../appError");

const request = z.strictObject({
  slot: z
    .string()
    .regex(slotPattern)
    .refine(s => kind(s) === "personal"),
  revision: z.string().max(64),
  name: z.string().min(1).max(32),
  confirmed: z.boolean(),
  values: z.unknown()
});
async function execute(req) {
  const user = await access.adminActor(req);
  if (!eligible(user) || accounts.external()) throw new AppError(403, "errors.forbidden");
  const parsed = request.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, "mcp.fbBadOperation");
  const { revision, name } = parsed.data;
  const row = await accounts.read();
  if (row.host || row.owner !== String(user._id)) throw new AppError(403, "errors.forbidden");
  if (row.revision !== revision) throw new AppError(409, "mcp.stale");
  return dispatch(row, parsed.data, {
    audit: decision => access.receipt(req, "facebook_operation", null, decision, name),
    authorize: async () => eligible(await access.adminActor(req)),
    cancelled: () => req.res?.destroyed
  });
}
module.exports = { execute, claim, finish };
