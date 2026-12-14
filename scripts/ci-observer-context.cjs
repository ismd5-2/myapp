"use strict";
const { editorAuthor } = require("./ci-editor-policy.cjs");
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const id = n => Number.isSafeInteger(n) && n > 0;

function repositoryMatches(context, repo) {
  return (
    repo?.id === context.repositoryId &&
    repo.full_name === context.repository &&
    repo.private === (context.visibility === "private")
  );
}

function identityMatches(context, repo) {
  return (
    repositoryMatches(context, repo) &&
    repo.visibility === context.visibility &&
    repo.owner?.id === context.ownerId &&
    repo.owner?.type === context.ownerType &&
    repo.owner?.login === context.repository.split("/")[0] &&
    repo.default_branch === context.branch &&
    repo.fork === false &&
    repo.archived === false &&
    repo.disabled === false
  );
}

function validateContext(context, repo, passId) {
  return Boolean(
    context?.version === 1 &&
    context.passId === passId &&
    id(context.repositoryId) &&
    id(context.ownerId) &&
    id(context.botId) &&
    /^[A-Za-z0-9_-]{1,100}\[bot\]$/.test(context.botLogin || "") &&
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(context.repository || "") &&
    /^[1-9][0-9]{0,15}$/.test(context.appId || "") &&
    /^[1-9][0-9]{0,15}$/.test(context.installationId || "") &&
    ["User", "Organization"].includes(context.ownerType) &&
    ["public", "private"].includes(context.visibility) &&
    id(context.sourceRevision) &&
    (context.appRevision === null || id(context.appRevision)) &&
    id(context.verifiedAt) &&
    context.branch === "main" &&
    DIGEST.test(context.configDigest || "") &&
    DIGEST.test(context.policyDigest || "") &&
    identityMatches(context, repo)
  );
}

function observerEditor(pr, context) {
  return editorAuthor(pr, context, repo => repositoryMatches(context, repo), context.branch);
}

function trustedPr(context, pr) {
  return Boolean(
    pr?.state === "open" &&
    pr.draft === false &&
    repositoryMatches(context, pr.head?.repo) &&
    repositoryMatches(context, pr.base?.repo) &&
    SHA.test(pr.head.sha || "") &&
    SHA.test(pr.base.sha || "") &&
    pr.base.ref === context.branch &&
    typeof pr.head.ref === "string" &&
    pr.head.ref &&
    (observerEditor(pr, context) ||
      (!/^editor\/[a-f0-9]{24}$/.test(pr.head.ref) &&
        pr.user?.type === "User" &&
        require("./ci-repository.cjs").authorizedAuthor(pr, {
          type: context.ownerType,
          id: context.ownerId,
          login: context.repository.split("/")[0]
        })))
  );
}

module.exports = { repositoryMatches, identityMatches, validateContext, trustedPr, observerEditor };
