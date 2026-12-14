"use strict";

// Actions supplies GITHUB_* independently of the event payload. Host tools
// receive UPDATE_GITHUB_* from their protected deployment configuration.
function numericId(raw) {
  return /^[1-9][0-9]{0,15}$/.test(String(raw)) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
}
function repositoryContext(env = process.env) {
  // Keep each binding atomic. Partial Actions metadata must never inherit
  // an ID or owner from an unrelated local installation.
  const actions = ["GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER_ID"].some(
    key => env[key] !== undefined
  );
  const fullName = actions ? env.GITHUB_REPOSITORY : env.UPDATE_GITHUB_REPOSITORY;
  const repository =
    /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(fullName) && !/\/\.{1,2}$/.test(fullName) ? fullName : null;
  const [owner, name] = repository?.split("/") || [];
  return {
    repository,
    owner,
    name,
    repositoryId: numericId(actions ? env.GITHUB_REPOSITORY_ID : env.UPDATE_GITHUB_REPOSITORY_ID),
    ownerId: numericId(actions ? env.GITHUB_REPOSITORY_OWNER_ID : env.UPDATE_GITHUB_REPOSITORY_OWNER_ID)
  };
}
function authorizedAuthor(pr, owner) {
  const user = pr?.user;
  if (!numericId(user?.id) || (user.type && user.type !== "User")) return false;
  if (owner?.type === "Organization")
    return user.type === "User" && ["MEMBER", "COLLABORATOR"].includes(pr.author_association);
  return user.id === owner?.id && user.login === owner.login;
}
function matchesIdentity(row, repository, context = repositoryContext()) {
  return Boolean(
    context.repositoryId &&
    row?.id === context.repositoryId &&
    row.full_name === repository &&
    (!context.repository || repository === context.repository) &&
    (row.private === true || row.private === false) &&
    (row.visibility == null || row.visibility === (row.private ? "private" : "public")) &&
    row.default_branch === "main" &&
    !row.fork &&
    !row.archived &&
    !row.disabled &&
    numericId(row.owner?.id) &&
    (!context.ownerId || row.owner.id === context.ownerId) &&
    ["User", "Organization"].includes(row.owner.type) &&
    row.owner.login === repository.split("/")[0]
  );
}
module.exports = { repositoryContext, numericId, authorizedAuthor, matchesIdentity };
