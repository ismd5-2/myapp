"use strict";

const { repositoryContext, authorizedAuthor, matchesIdentity } = require("./ci-repository.cjs");
function publicSourceRepository(value, context) {
  return Boolean(
    context.repositoryId &&
    context.repository &&
    value?.id === context.repositoryId &&
    value.full_name === context.repository &&
    value.private === false
  );
}
function publicSourceIdentity(identity, context = repositoryContext()) {
  return (
    publicSourceRepository(identity, context) &&
    Number.isSafeInteger(identity.owner?.id) &&
    identity.owner.id > 0 &&
    (!context.ownerId || identity.owner.id === context.ownerId) &&
    identity.owner.login === context.owner &&
    ["User", "Organization"].includes(identity.owner.type)
  );
}
function approvedPublicSource(identity, repo) {
  return (
    identity?.visibility === "public" &&
    identity.private === false &&
    identity.fork === false &&
    identity.archived === false &&
    matchesIdentity(identity, repo)
  );
}
function ownedPublicSourcePr(pr, owner = pr.base?.repo?.owner, context = repositoryContext()) {
  const expected = owner || { id: context.ownerId, login: context.owner, type: "User" };
  return (
    publicSourceRepository(pr.base?.repo, context) &&
    publicSourceRepository(pr.head?.repo, context) &&
    expected.login === context.owner &&
    (!context.ownerId || expected.id === context.ownerId) &&
    pr.user?.type === "User" &&
    authorizedAuthor(pr, expected)
  );
}

module.exports = { approvedPublicSource, ownedPublicSourcePr, publicSourceIdentity };
