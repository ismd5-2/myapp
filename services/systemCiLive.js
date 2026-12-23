/** Signed GitHub progress is display-only; GitHub run/jobs remain the CI authority. */
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const Model = require("../models/SystemCiLive");
const identity = require("./releaseIdentity");
const AppError = require("./appError");
const ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE =
  process.env.CI_LIVE_AUDIENCE ||
  new URL("/api/system/ci-progress", process.env.APP_URL || "http://localhost:3000").href;
const repositories = require("./githubRepository");
let cache = null;
let keyRequest = null;
async function keys() {
  if (cache && Date.now() < cache.until) return cache.keys;
  if (!keyRequest)
    keyRequest = (async () => {
      const response = await fetch(ISSUER + "/.well-known/jwks", {
        redirect: "error",
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw Error("oidc_unavailable");
      const text = await response.text();
      if (text.length > 65536) throw Error("oidc_unavailable");
      const data = JSON.parse(text);
      if (!Array.isArray(data.keys) || data.keys.length > 20) throw Error("oidc_unavailable");
      cache = { keys: data.keys, until: Date.now() + 3600000 };
      return cache.keys;
    })().finally(() => {
      keyRequest = null;
    });
  return keyRequest;
}
function claims(token, jwks, sha, source = repositories.configured(), action = null) {
  const gate = action === "start" || action === "finish";
  const workflow = gate ? "deploy" : "full-ci";
  if (typeof token !== "string" || token.length > 16384) throw Error("invalid_oidc");
  const header = jwt.decode(token, { complete: true })?.header;
  if (header?.alg !== "RS256" || typeof header.kid !== "string") throw Error("invalid_oidc");
  const jwk = jwks.find(key => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) throw Error("invalid_oidc");
  const value = jwt.verify(token, crypto.createPublicKey({ key: jwk, format: "jwk" }), {
    algorithms: ["RS256"],
    issuer: ISSUER,
    audience: gate ? AUDIENCE + "/deployment/" + action : AUDIENCE,
    clockTolerance: 10,
    maxAge: gate ? "45s" : "1h"
  });
  if (
    !Number.isFinite(value.exp) ||
    !Number.isFinite(value.iat) ||
    typeof value.repository !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value.repository) ||
    !source ||
    value.repository_id !== String(source.repositoryId) ||
    (source.ownerId && value.repository_owner_id !== String(source.ownerId)) ||
    (source.visibility && value.repository_visibility !== source.visibility) ||
    value.workflow_ref !== value.repository + "/.github/workflows/" + workflow + ".yml@refs/heads/main" ||
    (gate && (value.workflow_sha !== sha || value.repository !== source.repository)) ||
    value.ref !== "refs/heads/main" ||
    value.event_name !== "workflow_dispatch" ||
    value.sha !== sha ||
    !/^[1-9][0-9]{0,15}$/.test(value.run_id || "") ||
    !/^[1-9][0-9]{0,3}$/.test(value.run_attempt || "")
  )
    throw Error("invalid_oidc");
  return value;
}
// Deployment has a separate audience per action and authenticates the new
// main commit. A full CI log packet can never establish a maintenance lease.
async function deployment(req) {
  const { action } = req.params;
  const sha = req.body?.sha;
  if (!["start", "finish"].includes(action) || !/^[a-f0-9]{40}$/.test(sha || ""))
    throw new AppError(400, "errors.validation");
  const header = req.get("authorization") || "";
  if (!/^Bearer [A-Za-z0-9_.-]{1,16384}$/.test(header)) throw new AppError(401, "errors.unauthorized");
  let signed;
  try {
    signed = claims(header.slice(7), await keys(), sha, await repositories.current(), action);
  } catch {
    throw new AppError(401, "errors.unauthorized");
  }
  const run = { sha, runId: Number(signed.run_id), attempt: Number(signed.run_attempt) };
  require("./productionUpdate").signal(run, action === "start", signed.iat * 1000);
  return { accepted: true };
}
function clean(text) {
  return String(text)
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .split("\n")
    .map(line => {
      if (
        /(?:password|secret|authorization|cookie|(?:api|access)[_-]?key|token)\s*["']?\s*[:=]/i.test(line) ||
        /-----.*PRIVATE KEY|\b(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{12})/.test(line)
      )
        return "[REDACTED]";
      return line
        .replace(/((?:mongodb(?:\+srv)?|https?):\/\/)[^/@\s]+@/gi, "$1[REDACTED]@")
        .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
        .slice(0, 1000);
    })
    .join("\n");
}
function packet(body) {
  if (
    !body ||
    typeof body.text !== "string" ||
    Buffer.byteLength(body.text) > 16384 ||
    !["checks", "browser"].includes(body.phase) ||
    !Number.isSafeInteger(body.sequence) ||
    body.sequence < 1 ||
    !/^[0-9a-f]{40}$/.test(body.sha || "")
  )
    throw new AppError(400, "errors.validation");
  return { sha: body.sha, phase: body.phase, sequence: body.sequence, text: clean(body.text) };
}
async function receive(req) {
  const body = packet(req.body);
  const sha = identity.current().releaseSha;
  if (!sha || body.sha !== sha) throw new AppError(409, "errors.validation");
  if (!/^Bearer [A-Za-z0-9_.-]+$/.test(req.get("authorization") || "")) throw new AppError(401, "errors.unauthorized");
  let signed;
  try {
    signed = claims(
      String(req.get("authorization") || "").replace(/^Bearer /, ""),
      await keys(),
      sha,
      await repositories.current()
    );
  } catch {
    throw new AppError(401, "errors.unauthorized");
  }
  await Model.init();
  const query = {
    repositoryId: Number(signed.repository_id),
    sha,
    runId: signed.run_id,
    attempt: Number(signed.run_attempt)
  };
  try {
    await Model.updateOne(
      query,
      {
        $setOnInsert: {
          ...query,
          sequence: 0,
          checksText: "",
          browserText: "",
          expiresAt: new Date(Date.now() + 86400000)
        }
      },
      { upsert: true }
    );
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
  // The sender supplies the entire bounded tail, so retries/reordering cannot duplicate log lines.
  const changed = await Model.findOneAndUpdate(
    { ...query, sequence: { $lt: body.sequence } },
    {
      $set: {
        sequence: body.sequence,
        phase: body.phase,
        [body.phase + "Text"]: body.text,
        receivedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000)
      }
    },
    { returnDocument: "after" }
  ).lean();
  if (changed)
    await require("./systemUpdates")
      .refreshAndPublish()
      .catch(() => {});
  return { accepted: true };
}
async function snapshot(fullCi) {
  if (!fullCi?.runId || !fullCi.sha) return null;
  const source = await repositories.current();
  if (!source || (fullCi.repositoryId && Number(fullCi.repositoryId) !== source.repositoryId)) return null;
  const data = await Model.findOne({
    repositoryId: source.repositoryId,
    sha: fullCi.sha,
    runId: String(fullCi.runId),
    attempt: fullCi.attempt || 1,
    expiresAt: { $gt: new Date() }
  }).lean();
  return data
    ? { checks: data.checksText, browser: data.browserText, phase: data.phase, receivedAt: data.receivedAt }
    : null;
}
module.exports = { receive, deployment, snapshot, claims, packet, clean, AUDIENCE };
