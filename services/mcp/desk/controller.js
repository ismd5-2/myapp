"use strict";
const { z } = require("zod");
const access = require("../policy");
const { Agent } = require("../../../models/Mcp");
const { Record } = require("../../../models/McpDesk");
const AppError = require("../../appError");
const team = require("./team");
const data = require("./sources");
const report = require("../report");
const agents = require("../agents");
const optionalModel = z
  .strictObject({
    id: z.string().regex(/^(legacy|[a-f\d]{24})$/),
    revision: z.number().int().nonnegative(),
    shareAggregates: z.literal(true)
  })
  .optional();
const base = { plan: team.plan, ai: optionalModel };
const context = z.string().regex(/^[a-f0-9]{64}$/);
const rev = data.version.nullable();
const schemas = {
  view: z.strictObject({}),
  plan: z.strictObject({ prompt: z.string().trim().min(1).max(360), context }),
  execute: z.strictObject({ ...base, context }),
  schedule: z
    .strictObject({
      ...base,
      context,
      revision: rev,
      background: z.literal(true),
      notify: z.boolean(),
      hour: z.number().int().min(0).max(23).optional(),
      interval: z.union([z.literal(1), z.literal(6)]).optional()
    })
    .refine(v => (v.hour !== undefined) !== (v.interval !== undefined)),
  memory: z.strictObject({
    context,
    revision: rev,
    data: z
      .strictObject({ note: z.string().trim().min(1).max(600), plan: team.plan, days: z.number().int().min(1).max(90) })
      .nullable()
  }),
  import: z.strictObject({ context, revision: rev, slot: z.enum(Object.keys(data.schemas)), data: z.unknown() }),
  preview: z.strictObject({ context, plan: team.plan }),
  draft: z.strictObject({
    context,
    subject: z
      .string()
      .trim()
      .min(2)
      .max(90)
      .regex(/^[^<>\p{Cc}]+$/u),
    lang: z.enum(["vi", "en"]),
    kind: z.enum(["news", "guide", "product"])
  })
};
const forbidden = () => new AppError(403, "errors.forbidden");
const invalid = () => new AppError(400, "mcp.invalid");
const stale = () => new AppError(409, "mcp.stale");
const options = u => Object.keys(team.roles).filter(k => team.allowed(u, k));
async function view(user, project, policy) {
  const owner = user._id;
  const [memory, scheduled, quota, profiles, inputs] = await Promise.all([
    data.read(owner, project, "memory"),
    Agent.findOne({ owner, kind: "team" })
      .select(
        "enabled revision config profile history nextAt lastAt state interval hour notify operationsRevision leaseUntil"
      )
      .lean(),
    data.quota(owner),
    report.available(user).catch(() => []),
    user.role === "admin"
      ? Record.find({ owner, project, slot: { $in: Object.keys(data.schemas) }, expiresAt: { $gt: new Date() } })
          .select("slot revision updatedAt expiresAt")
          .lean()
      : []
  ]);
  const ok =
    scheduled?.config?.project === project &&
    scheduled.operationsRevision === policy.operationsRevision &&
    team.permitted(user, scheduled.config);
  const usable = options(user);
  return {
    context: project,
    profiles,
    canNotify: access.scoped(user, "notifications.write"),
    admin: user.role === "admin",
    canDraft: access.scoped(user, "seo.read"),
    choices: usable.map(role => ({
      role,
      tools: team.roles[role],
      source: user.role === "admin" ? team.extra[role] : undefined
    })),
    memory:
      memory && memory.data.plan.steps.every(s => usable.includes(s.role))
        ? memory
        : memory
          ? { revision: memory.revision, expiresAt: memory.expiresAt }
          : null,
    quota,
    inputs: inputs.map(({ slot, revision, updatedAt, expiresAt }) => ({ slot, revision, updatedAt, expiresAt })),
    schedule: {
      enabled: !!scheduled?.enabled,
      revision: scheduled?.revision || null,
      ...(ok
        ? {
            plan: { steps: scheduled.config.steps, budget: scheduled.config.budget },
            profile: scheduled.profile,
            nextAt: scheduled.nextAt,
            lastAt: scheduled.lastAt,
            state: scheduled.state === "running" && !(scheduled.leaseUntil > new Date()) ? "unknown" : scheduled.state,
            hour: scheduled.hour,
            interval: scheduled.interval,
            notify: scheduled.notify,
            history: scheduled.history || []
          }
        : {})
    }
  };
}
function draft({ subject, lang, kind }) {
  const labels = (lang === "vi" ? require("../../../locales/vi.json") : require("../../../locales/en.json")).mcp;
  const part = key => labels["deskCopy_" + kind + "_" + key].replaceAll("{topic}", () => subject);
  return { title: part("title"), description: part("description"), body: part("body"), review: true };
}
async function handle(req) {
  const action = req.params.operation;
  if (!Object.hasOwn(schemas, action)) throw invalid();
  const parsed = schemas[action].safeParse(req.body);
  if (!parsed.success) throw invalid();
  const args = parsed.data;
  const first = await access.policy();
  if (!first.operations || first.halted) throw forbidden();
  const project = await data.project();
  if (args.context && args.context !== project) throw stale();
  const role = req.user.role;
  let config;
  const check = async () => {
    const [user, p] = await Promise.all([access.adminActor(req), access.policy()]);
    if (
      !user ||
      role !== user.role ||
      !p.operations ||
      p.halted ||
      first.operationsRevision !== p.operationsRevision ||
      first.emergencyEpoch !== p.emergencyEpoch
    )
      throw forbidden();
    access.requireGrant(user);
    access.requireGrant(user, "system.write");
    if (action === "import" && role !== "admin") throw forbidden();
    if (action === "draft") access.requireGrant(user, "seo.read");
    if (config && !team.permitted(user, config)) throw forbidden();
    return user;
  };
  const user = await check();
  if (args.plan || (args.data?.plan && action === "memory")) {
    config = team.signed(args.plan || args.data.plan, project, user);
    if (team.units(config.steps, role === "admin") > config.budget) throw invalid();
    if (!team.permitted(user, config)) throw forbidden();
  }
  const verify = async () => {
    await check();
    if ((await data.project()) !== project) throw stale();
  };
  const receipt = decision =>
    access.receipt(req, "desk_" + action, null, decision, action, { ai: !!args.ai, steps: config?.steps.length || 0 });
  await receipt("admit");
  try {
    let result;
    switch (action) {
      case "view":
        result = await view(user, project, first);
        break;
      case "plan":
        result = team.suggest(args.prompt, options(user));
        break;
      case "preview":
        result = {
          units: team.units(config.steps, role === "admin"),
          steps: config.steps.map(s => ({
            ...s,
            tools: team.roles[s.role],
            source: user.role === "admin" ? team.extra[s.role] : undefined
          }))
        };
        break;
      case "draft":
        result = draft(args);
        break;
      case "memory":
      case "import": {
        const slot = action === "memory" ? "memory" : args.slot;
        if (action === "import" && args.data !== null && !data.validate(slot, args.data, Date.now())) throw invalid();
        const lifetime = action === "memory" ? args.data?.days : data.lifetimes[slot];
        const since = action === "memory" ? Date.now() : Date.parse(args.data?.at);
        await verify();
        await data.write(
          user._id,
          project,
          slot,
          args.revision,
          args.data,
          args.data === null ? null : new Date(since + lifetime * data.day)
        );
        access.changed(user._id);
        result = { saved: args.data !== null };
        break;
      }
      case "schedule": {
        const { plan, context, ...params } = args;
        await verify();
        result = await agents.save({ ...req, user, params: { kind: "team" }, body: params }, config, first);
        break;
      }
      case "execute": {
        const rule = { profile: args.ai?.id, profileRevision: args.ai?.revision };
        const model = async () =>
          report.model(rule, await check()).catch(() => {
            throw new AppError(409, "mcp.agentProfile");
          });
        const selected = await model();
        const signal = AbortSignal.timeout(36000);
        const observed = await team.execute(user, config, { check, signal });
        await verify();
        const priority = await report.prioritize(user, selected, observed, {
          check: async () => {
            await verify();
            await model();
          },
          signal
        });
        await model();
        result = { ...observed, ...priority, at: new Date(), quota: await data.quota(user._id) };
        break;
      }
    }
    await verify();
    await receipt("allow");
    return result;
  } catch (e) {
    await receipt("deny");
    throw e;
  }
}
module.exports = { handle, draft, schemas };
