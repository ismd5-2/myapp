const app = require("../package.json");

function current() {
  const sha = String(process.env.RELEASE_SHA || "")
    .trim()
    .toLowerCase();
  const releaseSha = /^[a-f0-9]{40}$/.test(sha) ? sha : "";
  const environment = process.env.NODE_ENV === "production" ? "production" : "test";
  return {
    coreVersion: app.version,
    releaseSha,
    environment,
    identity: releaseSha ? "known" : "unknown"
  };
}

function assertExpected(sha) {
  const release = current();
  if (!/^[a-f0-9]{40}$/.test(String(sha || "")) || release.releaseSha !== sha)
    throw new Error("release_identity_mismatch");
  return release;
}

module.exports = { current, assertExpected };
