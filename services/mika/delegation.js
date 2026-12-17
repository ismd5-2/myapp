"use strict";
const { z } = require("zod");
const { randomUUID } = require("node:crypto");
const { Proposal, Connection, Run } = require("../../models/Mika");
const { Client } = require("../../models/Mcp");
const p = require("./policy");
const jobs = require("./jobs");
const { hash } = require("./transport");
const tools = ["mika_task_propose", "mika_task_status", "mika_task_cancel"];
function permitted(user) {
  const f = p.flags();
  return f.enabled && f.mcpInbound && p.permit(user, "run") && p.permit(user, "approve") && p.permit(user, "cancel");
}
async function resolve(user, client) {
  if (!permitted(user) || client.tool !== tools[0] || String(client.owner) !== String(user._id)) return null;
  const c = await Connection.findOne({
    owner: user._id,
    device: client.mikaDevice,
    confirmed: true,
    disabled: { $ne: true },
    verifiedAt: { $ne: null }
  }).lean();
  if (
    !c ||
    p.binding(c) !== client.binding ||
    !(await require("../../models/AndroidDevice").exists(jobs.validDevice(user._id, c.device)))
  )
    return null;
  return c;
}
async function authorized(req) {
  const access = require("../mcp/policy");
  const client = await Client.findOne({
    _id: req.client,
    owner: req.owner,
    generation: req.generation,
    paused: { $ne: true }
  })
    .select("+binding +grant")
    .lean();
  p.check(
    client?.grant &&
      client.grant.revision === req.policy &&
      client.grant.refreshUntil > new Date() &&
      (await access.current(client, req.policy))
  );
  const actor = await access.principal(client, client.grant);
  p.check(
    actor && req.template === p.template && req.until > new Date() && String(client.mikaDevice) === String(req.device)
  );
  const c = await resolve(actor.user, client);
  p.check(c && c.revision === req.revision);
  return c;
}
async function decide(ctx, id, approve) {
  p.allowed(ctx.user, "approve");
  const req = await Proposal.findOneAndUpdate(
    { _id: id, owner: ctx.user._id, state: "pending", until: { $gt: new Date() } },
    { $set: { state: approve ? "admitting" : "declined" } },
    { returnDocument: "after" }
  ).lean();
  p.check(req);
  if (!approve) return { state: "declined" };
  try {
    const c = await authorized(req);
    const run = await jobs.launch(ctx, c, {
      source: "mcp",
      client: req.client,
      request: "mcp/" + req.receipt,
      validate: () => authorized(req)
    });
    await Proposal.updateOne({ _id: id }, { $set: { state: "submitted", run: run.id } });
    return { state: "submitted", run };
  } catch (e) {
    await Proposal.updateOne({ _id: id }, { $set: { state: "review" } });
    throw e;
  }
}
async function call(user, client, name, args) {
  const c = await resolve(user, client);
  p.check(c);
  const filter = { client: client._id, generation: client.generation, ...jobs.scope(c), policy: client.grant.revision };
  let row;
  if (name === tools[0]) {
    const receipt = hash(JSON.stringify([client._id, client.generation, args.eventId]));
    row = await Proposal.findOneAndUpdate(
      { ...filter, receipt },
      {
        $setOnInsert: {
          state: "pending",
          template: p.template,
          until: new Date(Date.now() + 300000),
          expires: new Date(Date.now() + 2592000000)
        }
      },
      { upsert: true, returnDocument: "after" }
    ).lean();
  } else row = await Proposal.findOne({ ...filter, _id: args.id }).lean();
  p.check(row);
  let run = await Run.findOne({ ...jobs.scope(c), client: client._id, request: "mcp/" + row.receipt }).lean();
  if (name === tools[2]) {
    if (run && !run.closed && !run.stop)
      await jobs.operate({ user, id: randomUUID() }, run._id, "cancel", null, run.version, client._id);
    else if (!run && row.state === "pending") {
      const result = await Proposal.updateOne({ _id: row._id, state: "pending" }, { $set: { state: "declined" } });
      p.check(result.matchedCount);
      row.state = "declined";
    }
    if (run) run = await Run.findById(run._id).lean();
  }
  return {
    id: String(row._id),
    state: run?.status || (row.state === "pending" && row.until <= new Date() ? "expired" : row.state),
    stopRequested: !!run?.stop,
    verified: run?.verified ?? null,
    step: run?.step ?? null
  };
}
function register(server, user, client, beforeSend) {
  const outputSchema = z.strictObject({
    id: z.string(),
    state: z.string(),
    stopRequested: z.boolean(),
    verified: z.boolean().nullable(),
    step: z.number().nullable()
  });
  const descriptions = [
    "Propose the fixed Agent version check on the bound lab phone. Admin approval required. Reuse eventId on retry.",
    "Read this registration's proposal status only.",
    "Request cancellation of this registration's proposal. Poll for final state."
  ];
  for (const [i, name] of tools.entries()) {
    const inputSchema =
      i === 0
        ? z.strictObject({ eventId: z.string().regex(/^[A-Za-z0-9_-]{1,72}$/) })
        : z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/) });
    server.registerTool(
      name,
      {
        description: descriptions[i],
        inputSchema,
        outputSchema,
        annotations: { readOnlyHint: i === 1, destructiveHint: i === 2, openWorldHint: true, idempotentHint: i !== 2 }
      },
      async args => {
        try {
          p.check(await beforeSend());
          const result = outputSchema.parse(await call(user, client, name, inputSchema.parse(args)));
          return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
        } catch {
          return { isError: true, content: [{ type: "text", text: "unavailable" }] };
        }
      }
    );
  }
}
module.exports = { tools, permitted, resolve, register, decide, call };
