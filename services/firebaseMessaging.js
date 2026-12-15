"use strict";
const crypto = require("node:crypto");
const AppError = require("./appError");
const pkg = "com.ismd5.notifyvn";
const authUrl = "https://oauth2.googleapis.com/token";
const base64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");

// Accept only these fields. The uploaded files never control URLs, scopes or message bodies.
function credentials(android, account) {
  try {
    const { project_id: projectId, project_number: senderId } = android.project_info;
    const entry = android.client.find(x => x.client_info?.android_client_info?.package_name === pkg);
    const appId = entry.client_info.mobilesdk_app_id;
    const apiKey = entry.api_key.find(k => /^AIza[\w-]{35}$/.test(k.current_key))?.current_key;
    const email = account.client_email;
    if (
      typeof projectId !== "string" ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      account.type !== "service_account" ||
      account.project_id !== projectId ||
      typeof senderId !== "string" ||
      !/^\d{5,22}$/.test(senderId) ||
      typeof appId !== "string" ||
      !/^1:\d+:android:[a-f0-9]+$/.test(appId) ||
      appId.split(":")[1] !== senderId ||
      typeof apiKey !== "string" ||
      typeof email !== "string" ||
      !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(email) ||
      !email.endsWith("@" + projectId + ".iam.gserviceaccount.com") ||
      typeof account.private_key !== "string" ||
      account.private_key.length > 8192
    )
      throw Error();
    const key = crypto.createPrivateKey(account.private_key);
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) throw Error();
    return { client: { projectId, senderId, appId, apiKey }, email, key: key.export({ type: "pkcs8", format: "pem" }) };
  } catch {
    throw new AppError(400, "fcm.invalid");
  }
}

let cache;
async function issue({ email, key }) {
  const iat = Math.floor(Date.now() / 1000);
  const payload =
    base64({ alg: "RS256", typ: "JWT" }) +
    "." +
    base64({
      iss: email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: authUrl,
      iat,
      exp: iat + 3600
    });
  const assertion = payload + "." + crypto.sign("RSA-SHA256", Buffer.from(payload), key).toString("base64url");
  const response = await fetch(authUrl, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  if (!response.ok) return null;
  const auth = await response.json();
  if (typeof auth.access_token !== "string" || !auth.access_token) return null;
  return { token: auth.access_token, until: Date.now() + (Math.min(Number(auth.expires_in) || 300, 3600) - 60) * 1000 };
}

async function token(config, revision) {
  if (cache?.revision === revision && cache.until > Date.now()) return cache.token;
  if (cache?.revision === revision && cache.pending) return cache.pending;
  const entry = { revision };
  cache = entry;
  entry.pending = issue(config)
    .then(value => {
      if (value) Object.assign(entry, value);
      return value?.token;
    })
    .finally(() => {
      delete entry.pending;
    });
  return entry.pending;
}

async function send(config, revision, device) {
  try {
    const auth = await token(config, revision);
    if (!auth) return "auth";
    const message = {
      ...(device ? { token: device } : { topic: "notifyvn_validation" }),
      data: { kind: "notifyvn_sync" },
      android: { priority: "NORMAL", ttl: "300s", collapse_key: "notifyvn_sync", restricted_package_name: pkg }
    };
    const url = "https://fcm.googleapis.com/v1/projects/" + config.client.projectId + "/messages:send";
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + auth },
      body: JSON.stringify({ validate_only: !device, message })
    });
    const result = await response.json().catch(() => null);
    if (response.ok) return !device || result?.name ? "accepted" : "provider";
    if (response.status === 401) {
      if (cache?.revision === revision) cache = undefined;
      return "auth";
    }
    if (response.status === 403) return "permission";
    if (response.status === 429) return "quota";
    if (response.status === 404 && result?.error?.details?.some(d => d.errorCode === "UNREGISTERED"))
      return "unregistered";
    return "provider";
  } catch {
    return "network";
  }
}
module.exports = { credentials, send };
