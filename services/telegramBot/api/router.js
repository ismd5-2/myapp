"use strict";
const { validation, z, ref, alias, unwrap, hash, sensitive } = require("../../zaloBot/common");
const { schema, allowed, fixed, prepare } = require("./catalog");
const { owned, launch, guard, permit, redact } = require("./execute");
const { upload, download } = require("./wire");
const { Record, scope, list, open, remember } = require("./records");
const audit = require("../../audit");
const { check, parse } = validation("telegram");
const key = z.string().regex(/^[a-f0-9]{64}$/);
const base = {
  destination: ref.optional(),
  method: z.string().min(1).max(64),
  params: z.record(z.string(), z.unknown()),
  files: z.record(z.string().regex(/^f[0-9]{1,2}$/), ref).default({})
};
const action = z.strictObject(base);
const submit = z.strictObject({
  ...base,
  ticket: ref,
  confirm: z.literal(true),
  confirmMethod: z.string().max(64).optional()
});
const kind = z.enum(["inbox", "backup", "template", "log"]);
const item = z.strictObject({ kind: kind.exclude(["log"]), key });
function router() {
  const r = require("express").Router();
  r.use((req, res, next) => {
    check(req.authSessionId && permit(req.user), "unavailable", 403);
    next();
  });
  r.get("/:bot", async (req, res) => {
    parse(ref, req.params.bot);
    const b = await owned(req);
    res.apiSuccess({
      schema,
      updates: allowed(b),
      fixed: fixed(b),
      max: b.apiConnections || 40,
      active: b.active && b.verified,
      capture: b.apiCapture === true,
      store: b.purpose === "storefront",
      pending: !!b.apiPending
    });
  });
  r.use(
    require("../../../middleware/adminAction").requireAction,
    require("../../../middleware/recentAuth"),
    require("../../../middleware/rateLimit")({ windowMs: 60000, max: 125, scope: "telegram-explorer" })
  );
  r.post("/:bot/:action", async (req, res) => {
    parse(ref, req.params.bot);
    const b = await owned(req);
    const op = req.params.action;
    if (op === "preview" || op === "execute")
      return res.apiSuccess(
        await launch(req, b, parse(op === "preview" ? action : submit, req.body), op === "execute")
      );
    if (op === "upload")
      return res.apiSuccess(
        await upload(
          req,
          b,
          parse(
            z.strictObject({
              part: z.number().int().min(0).max(49),
              body: z.string().max(1400000),
              ref: ref.optional(),
              name: z.string().max(100)
            }),
            req.body
          )
        )
      );
    if (op === "list") {
      const data = parse(
        z
          .strictObject({ kind, after: z.union([key, ref]).optional(), event: z.enum(schema.updates).optional() })
          .refine(input => !input.after || (input.kind === "log" ? ref : key).safeParse(input.after).success),
        req.body
      );
      return res.apiSuccess(await list(b, data.kind, data.after, data.event));
    }
    if (op === "rules")
      return res.apiSuccess({ enabled: b.apiCapture === true, rules: b.apiRules ? unwrap(b.apiRules) : [] });
    if (op === "open" || op === "remove") {
      const data = parse(item, req.body);
      await audit.record(
        req,
        {
          action: "telegram.api." + op,
          resource: "telegram",
          target: b._id,
          metadata: { kind: data.kind, ref: data.key }
        },
        { strict: true }
      );
      if (op === "remove") {
        await Record.deleteOne({ ...scope(b, data.kind), _id: data.key });
        return res.apiSuccess({ removed: true });
      }
      return res.apiSuccess(redact(await open(b, data.kind, data.key), unwrap(b.token)));
    }
    if (op === "template") {
      const { name, method, params } = parse(
        z.strictObject({ name: alias, method: base.method, params: base.params }),
        req.body
      );
      const p = prepare(b, method, params);
      check(
        !p.files.length &&
          !sensitive.test(JSON.stringify(params)) &&
          !p.params.provider_token &&
          !["access", "money"].includes(p.risk) &&
          !JSON.stringify(params).includes(unwrap(b.token)),
        "apiTemplateGuard",
        400
      );
      await remember(b, "template", name, { method, params });
      return res.apiSuccess({ saved: true });
    }
    if (op === "download") {
      const { file_id } = parse(z.strictObject({ file_id: z.string().regex(/^[\w-]{1,512}$/) }), req.body);
      check(b.active && b.verified, "groupUnavailable");
      await audit.record(
        req,
        { action: "telegram.api.download", resource: "telegram", target: b._id, metadata: { file: hash(file_id) } },
        { strict: true }
      );
      const bytes = await download(b, file_id, guard(b, "getFile", {}));
      return res.apiSuccess({ content: bytes.toString("base64") });
    }
    check(false, "invalid", 400);
  });
  return r;
}
module.exports = { router };
