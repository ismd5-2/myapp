"use strict";
const { z } = require("zod");
const { Remote } = require("../../models/Mcp");
const AppError = require("../appError");
const cipher = require("../secretCrypto");
const source = require("../githubRepository");
const access = require("./policy");
const transport = require("./remoteTransport");
const parse = (schema, input) => {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, "mcp.invalid");
  return result.data;
};
const providers = z.enum(Object.keys(transport.definitions));
const report = require("./report");
async function operations(row) {
  const p = await access.policy();
  if (!p.operations || (row && p.operationsRevision !== row.operationsRevision)) throw new AppError(409, "mcp.stale");
  return p.operationsRevision;
}
const revision = z.string().regex(/^[\w-]{43}$/);
const allowed = (user, provider) =>
  access.scoped(user) &&
  access.scoped(user, "system.write") &&
  (provider === "docs" || (access.scoped(user, "secrets.write") && access.scoped(user, "updates.read")));
function scope(req, remove = false) {
  access.requireGrant(req.user);
  const provider = parse(providers, req.params.provider);
  if (!remove && !allowed(req.user, provider)) throw new AppError(403, "errors.forbidden");
  return { owner: req.user._id, provider };
}
async function list(req) {
  access.requireGrant(req.user);
  const entries = await Remote.find({ owner: req.user._id }).lean();
  const policy = await access.policy();
  const profiles =
    policy.operations && allowed(req.user, "github_review") ? await report.available(req.user).catch(() => []) : [];
  return {
    items: Object.entries(transport.definitions).flatMap(([provider, profile]) => {
      const row = entries.find(r => r.provider === provider),
        canUse =
          allowed(req.user, provider) &&
          (provider !== "github_review" ||
            (policy.operations && (!row || row.operationsRevision === policy.operationsRevision)));
      if (!canUse && !row) return [];
      return [
        {
          provider,
          canUse,
          ...profile,
          ...(provider === "github_review" && canUse ? { profiles } : {}),
          revision: row?.revision,
          ok: row?.ok,
          lastUsedAt: row?.lastUsedAt,
          calls: row?.calls || 0
        }
      ];
    })
  };
}
function fingerprint(repo) {
  if (!repo?.repository) throw new AppError(409, "mcp.remoteSource");
  return access.hash(
    JSON.stringify([repo.repository, repo.repositoryId, repo.installationId, repo.sourceRevision, repo.appRevision])
  );
}
async function add(req) {
  const key = scope(req),
    git = key.provider !== "docs";
  const data = parse(
    z.strictObject(git ? { token: z.string().regex(/^github_pat_[A-Za-z0-9_]{40,200}$/) } : {}),
    req.body
  );
  const operationsRevision = key.provider === "github_review" ? await operations() : undefined;
  const binding = git ? fingerprint(await source.current()) : undefined;
  const encrypted = git ? cipher.encrypt(data.token) : undefined;
  const emergencyEpoch = await require("./safety").guard();
  await Remote.init();
  await access.receipt(req, "remote_add", null, "admit", key.provider);
  try {
    await Remote.create({ ...key, emergencyEpoch, operationsRevision, encrypted, binding, revision: access.nonce() });
  } catch (e) {
    if (e.code === 11000) throw new AppError(409, "mcp.stale");
    throw e;
  }
  access.changed(key.owner);
  return { connected: true };
}
async function remove(req) {
  const key = scope(req, true);
  const version = parse(revision, req.params.revision);
  if (!(await Remote.deleteOne({ ...key, revision: version })).deletedCount) throw new AppError(409, "mcp.stale");
  access.changed(key.owner);
  await access.receipt(req, "remote_remove", null, "allow", key.provider);
  return { connected: false };
}
async function run(req) {
  const key = scope(req),
    git = key.provider !== "docs";
  const args = parse(
    key.provider === "github_review"
      ? require("./githubReview").input(revision)
      : z.strictObject({
          revision,
          topic: (git ? z.literal("open") : z.enum(Object.keys(transport.topics))).optional()
        }),
    req.body
  );
  const filter = { ...key, revision: args.revision };
  const entry = await Remote.findOne(filter).select("+encrypted +binding").lean();
  if (!entry) throw new AppError(409, "mcp.stale");
  const repository = git ? await source.current() : null;
  if (git && fingerprint(repository) !== entry.binding) throw new AppError(409, "mcp.remoteSource");
  const check = async () => {
    await require("./safety").guard(entry);
    if (key.provider === "github_review") await operations(entry);
    const current = await access.adminActor(req);
    if (!current || !allowed(current, key.provider)) throw new AppError(403, "errors.forbidden");
    if (!(await Remote.exists(filter))) throw new AppError(409, "mcp.stale");
    if (git && fingerprint(await source.current()) !== entry.binding) throw new AppError(409, "mcp.remoteSource");
    if (args.ai && current.role !== "admin") throw new AppError(403, "errors.forbidden");
    return current;
  };
  const current = await check();
  const rule = { profile: args.ai?.id, profileRevision: args.ai?.revision };
  const profile = await report.model(rule, current).catch(() => {
    throw new AppError(409, "mcp.agentProfile");
  });
  const action = args.topic ? "remote_read" : "remote_test";
  await access.receipt(req, action, null, "admit", key.provider, { topic: args.topic, ai: !!args.ai });
  let output;
  try {
    output = await transport.run({
      provider: key.provider,
      input: args,
      topic: args.topic,
      repository,
      token: git ? cipher.decrypt(entry.encrypted) : null,
      check
    });
    if (output.analysis) {
      const guard = {
        signal: AbortSignal.timeout(22000),
        check: async () => {
          const user = await check();
          await report.model(rule, user);
        }
      };
      Object.assign(output.analysis, await report.prioritize(current, profile, output.analysis, guard));
      await guard.check();
    }
  } catch {
    await Remote.updateOne(filter, { $set: { ok: false, lastUsedAt: new Date() }, $inc: { calls: 1 } });
    await access.receipt(req, action, null, "deny", key.provider);
    throw new AppError(502, "mcp.remoteError");
  }
  await check();
  await access.receipt(req, action, null, "allow", key.provider);
  if (
    !(await Remote.updateOne(filter, { $set: { ok: true, lastUsedAt: new Date() }, $inc: { calls: 1 } })).matchedCount
  )
    throw new AppError(409, "mcp.stale");
  await check();
  return output;
}
module.exports = { list, add, remove, run };
