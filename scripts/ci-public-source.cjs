"use strict";

const repository = "ismd5-2/myapp";
const repositoryId = 1414460988;
const owner = "ismd5-2";
const ownerId = 362780920;

function publicSourceRepository(value) {
  return value?.id === repositoryId && value.full_name === repository && value.private === false;
}

function publicSourceIdentity(identity) {
  return (
    publicSourceRepository(identity) &&
    identity.owner?.id === ownerId &&
    identity.owner?.login === owner &&
    identity.owner?.type === "User"
  );
}

function approvedPublicSource(identity, repo) {
  return (
    repo === repository &&
    publicSourceIdentity(identity) &&
    identity.visibility === "public" &&
    identity.default_branch === "main" &&
    identity.fork === false &&
    identity.archived === false
  );
}

function ownedPublicSourcePr(pr) {
  return (
    pr.user?.id === ownerId &&
    pr.user?.login === owner &&
    pr.user?.type === "User" &&
    publicSourceRepository(pr.base?.repo) &&
    publicSourceRepository(pr.head?.repo)
  );
}

module.exports = { approvedPublicSource, ownedPublicSourcePr, publicSourceIdentity };
