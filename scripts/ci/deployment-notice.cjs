"use strict";

// Only the main release gate has this permission. Never send the Actions
// request token to the application, and never follow a redirect with a token.
async function notify(action, env = process.env) {
  if (!["start", "finish"].includes(action) || !env.UPDATE_NOTICE_ORIGIN) return;
  const target = new URL(env.UPDATE_NOTICE_ORIGIN);
  if (target.protocol !== "https:" || target.origin !== env.UPDATE_NOTICE_ORIGIN) throw Error("invalid_origin");
  const audience = target.origin + "/api/system/ci-progress/deployment/" + action;
  const issuer = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  if (issuer.protocol !== "https:" || !issuer.hostname.endsWith(".actions.githubusercontent.com"))
    throw Error("invalid_issuer");
  issuer.searchParams.set("audience", audience);
  const options = { redirect: "error", signal: AbortSignal.timeout(8000) };
  const issued = await fetch(issuer, {
    ...options,
    headers: { Authorization: "Bearer " + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN }
  });
  if (!issued.ok) throw Error("issuer_unavailable");
  const { value } = await issued.json();
  if (typeof value !== "string" || value.length > 16384) throw Error("invalid_identity");
  const response = await fetch(audience, {
    ...options,
    method: "POST",
    headers: { Authorization: "Bearer " + value, "Content-Type": "application/json" },
    body: JSON.stringify({ sha: env.GITHUB_SHA })
  });
  if (!response.ok) throw Error("notice_unavailable");
  console.log("Production update notice accepted (" + action + ")");
}

if (require.main === module)
  notify(process.argv[2]).catch(() => {
    console.log("::warning::Early update notice unavailable. Host maintenance remains enabled during deployment.");
  });
module.exports = { notify };
