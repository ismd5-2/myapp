"use strict";
const crypto = require("node:crypto");
const Profile = require("../models/AdminAssistantProfile");
const Settings = require("../models/AdminAssistantSettings");
const profiles = require("./adminAssistantProfiles");
const provider = require("./adminAssistantProvider");
const usage = require("./adminAssistantUsage");
const audit = require("./audit");
const AppError = require("./appError");
async function probe(req, id) {
  profiles.assertAdmin(req);
  const profile = await profiles.read(id);
  if (!profile.enabled || (profile.authMode !== "none" && !profile.apiKey))
    throw new AppError(409, "admin_ai.not_configured");
  if (
    !(await audit.record(req, {
      action: "admin_ai.profile_probe",
      resource: "admin-assistant",
      target: id,
      metadata: { revision: profile.revision }
    }))
  )
    throw new AppError(503, "admin_ai.audit_unavailable");
  const nonce = crypto.randomBytes(8).toString("hex");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: { nonce: { type: "string", enum: [nonce] } },
    required: ["nonce"]
  };
  const common = {
    instructions:
      "This is a connection capability check. Return only the requested nonce or structured value; no other text.",
    messages: [{ role: "user", content: nonce }],
    maxTokens: 128
  };
  const results = {};
  const check = async (name, input, verify) => {
    const started = Date.now();
    try {
      const result = await usage.run(req, profile, input, () => provider.complete(profile, input));
      if (!verify(result)) throw new AppError(502, "admin_ai.incomplete");
      results[name] = { ok: true, durationMs: Date.now() - started, usage: result.usage };
    } catch (error) {
      results[name] = {
        ok: false,
        code: error instanceof AppError ? error.i18nKey : "admin_ai.provider_unavailable",
        durationMs: Date.now() - started
      };
    }
  };
  await check("chat", common, result => result.content.trim() === nonce);
  await check(
    "json",
    { ...common, schema, messages: [{ role: "user", content: "Return the JSON object with nonce " + nonce }] },
    result =>
      JSON.parse(result.content).nonce === nonce && Object.keys(JSON.parse(result.content)).join(",") === "nonce"
  );
  await check(
    "tools",
    {
      ...common,
      instructions: "Call assistant_probe once with the supplied nonce. Do not answer with text.",
      tools: [
        {
          type: "function",
          name: "assistant_probe",
          description: "Return the connection check nonce.",
          strict: true,
          parameters: schema
        }
      ]
    },
    result =>
      result.calls.length === 1 &&
      result.calls[0].name === "assistant_probe" &&
      JSON.parse(result.calls[0].arguments).nonce === nonce &&
      Object.keys(JSON.parse(result.calls[0].arguments)).join(",") === "nonce"
  );
  await check("stream", { ...common, stream: true }, result => result.content.trim() === nonce);
  const capabilities = {
    checkedAt: new Date().toISOString(),
    basis: "provider_probe",
    ...Object.fromEntries(["chat", "json", "tools", "stream"].map(name => [name, results[name]?.ok === true]))
  };
  const Model = id === "legacy" ? Settings : Profile;
  const revisionFilter =
    profile.revision === 0
      ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] }
      : { revision: profile.revision };
  if (id === "legacy") await Settings.updateOne({ _id: "openai" }, { $setOnInsert: { revision: 0 } }, { upsert: true });
  const saved = await Model.updateOne(
    { _id: id === "legacy" ? "openai" : id, ...revisionFilter },
    { $set: { capabilities } }
  );
  if (!saved.matchedCount) throw new AppError(409, "admin_ai.profile_conflict");
  return { profile: profiles.publicProfile(await profiles.read(id)), results };
}
module.exports = { probe };
