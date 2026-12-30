"use strict";
const { z, ref, id, hash, alias, message, sensitive, day, parse, check } = require("../zaloBot/common");
const { requireAction } = require("../../middleware/adminAction");
const recent = require("../../middleware/recentAuth");
const rateLimit = require("../../middleware/rateLimit");
const access = require("../mcp/policy");
const audit = require("../audit");
const records = require("./records")("ChannelApiRecord", "zalo", account => account.revision);
const { Record, scope, issue, consume, remember, list, open } = records;
const key = z.string().regex(/^[a-f0-9]{64}$/);
const preview = z.strictObject({ method: z.string().min(1).max(50), params: z.record(z.string(), z.unknown()) });
const submit = preview.extend({ ticket: ref, confirm: z.literal(true), confirmMethod: z.string().max(50) });
const template = z.strictObject({ name: alias, text: message });
const listing = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("log"), after: ref.optional() }),
  z.strictObject({ kind: z.literal("template"), after: key.optional() })
]);
const record = z.strictObject({ key });

module.exports = function router(adapter) {
  const r = require("express").Router();
  const channel = adapter.channel;
  r.use(
    (req, res, next) => {
      res.locals.mcpPrivate = true;
      res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
      check(req.authSessionId, "unavailable", 403);
      next();
    },
    requireAction,
    recent,
    rateLimit({ windowMs: 60000, max: 45, scope: channel + "-explorer" })
  );
  r.post("/:account/:action", async (req, res) => {
    const { account, action } = req.params;
    const resolve = async () => {
      const actor = await access.adminActor(req);
      check(actor?.role === "admin" && String(actor._id) === String(req.user._id), "unavailable", 403);
      return adapter.resolve(actor, account);
    };
    const context = await resolve();
    const bot = { _id: channel + "." + context.key, owner: req.user._id, revision: context.revision };
    const fresh = async () => {
      const latest = await resolve();
      return latest.key === context.key && latest.revision === context.revision;
    };
    const receipt = (operation, method) =>
      audit.record(
        req,
        {
          action: channel + ".api." + operation,
          resource: channel,
          target: account,
          metadata: { method }
        },
        { strict: true }
      );
    if (action === "catalog") {
      parse(z.strictObject({}), req.body);
      return res.apiSuccess({ methods: context.methods });
    }
    if (action === "list") {
      const { kind, after } = parse(listing, req.body);
      return res.apiSuccess(await list(bot, kind, after));
    }
    if (action === "template") {
      const { name, text } = parse(template, req.body);
      check(
        !sensitive.test(name) && !context.secrets.some(s => s && (name.includes(s) || text.includes(s))),
        "invalid",
        400
      );
      await receipt(action, "template");
      await remember(bot, "template", name, { text });
      return res.apiSuccess({ saved: true });
    }
    if (action === "open" || action === "remove") {
      const { key } = parse(record, req.body);
      await receipt(action, "template");
      if (action === "open") return res.apiSuccess(await open(bot, "template", key));
      const result = await Record.deleteOne({ ...scope(bot, "template"), _id: key });
      check(result.deletedCount, "stale");
      return res.apiSuccess({ removed: true });
    }
    const execute = action === "execute";
    check(execute || action === "preview", "invalid", 400);
    const input = parse(execute ? submit : preview, req.body);
    const { method } = input;
    check(context.methods.includes(method), "invalid", 400);
    const plan = await adapter.plan(context, method, input.params);
    const digest = hash(method, input.params, plan.binding);
    if (!execute) {
      const ticket = await issue(req, bot, method, digest);
      return res.apiSuccess({ ticket, method, preview: plan.preview });
    }
    check(input.confirmMethod === method, "invalid", 400);
    await consume(req, bot, method, digest, input.ticket);
    await receipt("execute", method);
    check(await fresh(), "stale");
    // Persist the attempt before any remote call. Never replay an uncertain result.
    const log = await Record.create({
      ...scope(bot, "log"),
      _id: id(),
      name: method,
      status: "unknown",
      expires: new Date(Date.now() + 30 * day)
    });
    const result = await plan.run(fresh, input.ticket);
    check((await fresh()) || plan.changesRevision, "stale");
    await Record.updateOne(
      { _id: log._id },
      { $set: { status: result.state || (result.verified === false ? "failed" : "ok") } }
    );
    res.apiSuccess(result);
  });
  return r;
};
