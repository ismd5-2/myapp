"use strict";
const AppError = require("./appError");
const updates = require("./systemUpdates");
const { observerState } = require("./ciCoordinator");

function validate(body) {
  const allowed = ["action", "revision", "operationId", "appId", "installationId", "privateKeyPem", "repositoryId"];
  if (
    !body ||
    Object.keys(body).some(key => !allowed.includes(key)) ||
    !["save", "test", "apply", "restore"].includes(body.action) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    typeof body.operationId !== "string" ||
    !/^[a-f0-9]{32}$/.test(body.operationId)
  )
    throw new AppError(400, "errors.validation");
  const result = { action: body.action, revision: body.revision, operationId: body.operationId };
  if (body.repositoryId !== undefined) {
    if (body.action !== "test" || !Number.isSafeInteger(body.repositoryId) || body.repositoryId < 1)
      throw new AppError(400, "errors.validation");
    result.repositoryId = body.repositoryId;
  }
  if (body.action === "save") {
    if (
      typeof body.appId !== "string" ||
      !/^[1-9][0-9]{0,15}$/.test(body.appId) ||
      typeof body.installationId !== "string" ||
      !/^[1-9][0-9]{0,15}$/.test(body.installationId) ||
      (body.privateKeyPem !== undefined &&
        (typeof body.privateKeyPem !== "string" || body.privateKeyPem.length > 16384))
    )
      throw new AppError(400, "errors.validation");
    Object.assign(result, {
      appId: body.appId,
      installationId: body.installationId,
      privateKeyPem: body.privateKeyPem || ""
    });
  }
  return result;
}

function publicState(value) {
  const fields = [
    "appId",
    "installationId",
    "keyFingerprint",
    "botId",
    "botLogin",
    "repository",
    "repositoryId",
    "ownerId",
    "ownerType",
    "visibility",
    "defaultBranch",
    "verifiedAt",
    "permissions"
  ];
  const metadata = item =>
    item ? Object.fromEntries(fields.filter(key => Object.hasOwn(item, key)).map(key => [key, item[key]])) : null;
  if (!Number.isSafeInteger(value?.revision)) throw new Error("invalid_update_agent_response");
  return {
    revision: value.revision,
    configured: value.configured === true,
    hasKey: value.hasKey === true,
    active: metadata(value.active),
    draft: metadata(value.draft),
    canRestore: value.canRestore === true,
    operationId: value.operationId || null,
    action: value.action || null,
    ...(value.observerDesired == null ? {} : { observerDesired: observerState(value.observerDesired) }),
    pending:
      value.pending &&
      ["apply", "restore"].includes(value.pending.action) &&
      /^[a-f0-9]{32}$/.test(value.pending.operationId || "")
        ? { action: value.pending.action, operationId: value.pending.operationId }
        : null
  };
}

async function read() {
  return publicState(await updates.run("production-app status"));
}
async function write(input, owner) {
  const { action, ...payload } = validate(input);
  const result = publicState(await updates.run("production-app " + action, JSON.stringify({ ...payload, owner })));
  updates.notifyAppConfiguration(result.revision);
  return result;
}
module.exports = { validate, publicState, read, write };
