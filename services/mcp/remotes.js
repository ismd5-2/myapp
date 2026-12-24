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
const providers = z.enum(["docs", "github"]);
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
  return {
    items: Object.entries(transport.definitions).flatMap(([provider, profile]) => {
      const row = entries.find(r => r.provider === provider),
        canUse = allowed(req.user, provider);
      if (!canUse && !row) return [];
      return [
        {
          provider,
          canUse,
          ...profile,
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
    git = key.provider === "github";
  const data = parse(
    z.strictObject(git ? { token: z.string().regex(/^github_pat_[A-Za-z0-9_]{40,200}$/) } : {}),
    req.body
  );
  const binding = git ? fingerprint(await source.current()) : undefined;
  const encrypted = git ? cipher.encrypt(data.token) : undefined;
  const emergencyEpoch = await require("./safety").guard();
  await Remote.init();
  await access.receipt(req, "remote_add", null, "admit", key.provider);
  try {
    await Remote.create({ ...key, emergencyEpoch, encrypted, binding, revision: access.nonce() });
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
    git = key.provider === "github";
  const args = parse(
    z.strictObject({ revision, topic: (git ? z.literal("open") : z.enum(Object.keys(transport.topics))).optional() }),
    req.body
  );
  const filter = { ...key, revision: args.revision };
  const entry = await Remote.findOne(filter).select("+encrypted +binding").lean();
  if (!entry) throw new AppError(409, "mcp.stale");
  const repository = git ? await source.current() : null;
  if (git && fingerprint(repository) !== entry.binding) throw new AppError(409, "mcp.remoteSource");
  const check = async () => {
    await require("./safety").guard(entry);
    const current = await access.adminActor(req);
    if (!current || !allowed(current, key.provider)) throw new AppError(403, "errors.forbidden");
    if (!(await Remote.exists(filter))) throw new AppError(409, "mcp.stale");
    if (git && fingerprint(await source.current()) !== entry.binding) throw new AppError(409, "mcp.remoteSource");
  };
  await check();
  const action = args.topic ? "remote_read" : "remote_test";
  await access.receipt(req, action, null, "admit", key.provider);
  let output;
  try {
    output = await transport.run({
      provider: key.provider,
      topic: args.topic,
      repository,
      token: git ? cipher.decrypt(entry.encrypted) : null,
      check
    });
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
  return output;
}
module.exports = { list, add, remove, run };
