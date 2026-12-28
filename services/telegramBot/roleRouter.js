"use strict";
const { z, ref, validation } = require("../zaloBot/common");
const { parse, check } = validation("telegram");
const service = require("./roleTransfer");
const preview = z
  .object({
    key: z.string().regex(/^[a-f0-9]{64}$/),
    to: z.enum(["login", "core", "addon", "restore"]).optional(),
    backup: ref.optional()
  })
  .strict()
  .refine(x => (x.to === "restore") === !!x.backup);
const confirmation = z.object({ ticket: ref, confirm: z.literal(true) }).strict();
function router() {
  const r = require("express").Router();
  r.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    check(req.authSessionId && req.user?.role === "admin", "unavailable", 403);
    next();
  });
  r.get("/", async (req, res) => res.apiSuccess(await service.inventory(req.user._id)));
  r.use(
    require("../../middleware/adminAction").requireAction,
    require("../../middleware/recentAuth"),
    require("../../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "telegram-roles" })
  );
  r.post("/preview", async (req, res) => res.apiSuccess(await service.preview(req, parse(preview, req.body))));
  for (const op of ["apply", "recover"])
    r.post("/" + op, async (req, res) => res.apiSuccess(await service[op](req, parse(confirmation, req.body).ticket)));
  return r;
}
module.exports = { router };
