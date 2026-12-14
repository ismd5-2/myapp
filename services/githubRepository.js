"use strict";

// Resolve the expected source independently of a webhook, OIDC token or
// signed report. A failed host read must not silently select another repo.
const slug = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
function id(value) {
  if (!["string", "number"].includes(typeof value)) return null;
  const number = Number(value);
  return /^[1-9][0-9]{0,15}$/.test(String(value)) && Number.isSafeInteger(number) ? number : null;
}
function source(value) {
  const repositoryId = id(value?.repositoryId);
  if (
    !repositoryId ||
    (value.repository != null &&
      (typeof value.repository !== "string" || !slug.test(value.repository) || /\/\.{1,2}$/.test(value.repository)))
  )
    return null;
  const [owner, name] = (value.repository || "").split("/");
  if (
    ["ownerId", "installationId", "sourceRevision", "appRevision"].some(key => value[key] != null && !id(value[key])) ||
    (value.visibility != null && !["public", "private"].includes(value.visibility)) ||
    (value.ownerType != null && !["Organization", "User"].includes(value.ownerType))
  )
    return null;
  return {
    repositoryId,
    repository: value.repository || null,
    owner,
    name,
    ownerId: id(value.ownerId),
    ownerType: value.ownerType,
    visibility: value.visibility,
    defaultBranch: value.defaultBranch,
    installationId: id(value.installationId),
    sourceRevision: id(value.sourceRevision),
    appRevision: id(value.appRevision)
  };
}
function configured(env = process.env) {
  return source({ repositoryId: env.UPDATE_GITHUB_REPOSITORY_ID, repository: env.UPDATE_GITHUB_REPOSITORY });
}
function fromApp(state) {
  if (!state?.configured || state.pending) return null;
  const desired = state.observerDesired;
  if (desired?.available) {
    if (!desired.repository || !desired.ownerId || !desired.installationId || !desired.visibility) return null;
    return source({ ...desired, defaultBranch: "main" });
  }
  if (desired && desired.reason !== "observer_active_source_required") return null;
  return id(state.active?.verifiedAt) && state.active.repository ? source(state.active) : null;
}
async function current(env = process.env, read) {
  if (!read && (!env.UPDATE_SSH_FINGERPRINT || String(env.UPDATE_SSH_ENABLED).toLowerCase() === "false"))
    return configured(env);
  try {
    const state = await (read || require("./githubAppConfig").read)();
    if (state.pending || typeof state.configured !== "boolean") return null;
    if (state.configured) return fromApp(state);
    // A newly saved draft does not grant access. Keep the existing explicit
    // pre-App binding until activation, without falling back after revocation.
    if (
      state.active?.repositoryId ||
      state.canRestore ||
      state.action === "apply" ||
      state.action === "restore" ||
      (state.observerDesired && state.observerDesired.reason !== "github_app_active_required")
    )
      return null;
    return configured(env);
  } catch {
    return null;
  }
}
module.exports = { configured, fromApp, current };
