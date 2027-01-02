const crypto = require("node:crypto");
const AppError = require("../appError");
const App = require("../../models/RealtimeApp");
const secrets = require("../secretCrypto");
const { find } = require("./manage");
const access = require("./policy");
const sign = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
async function probe(req) {
  const { socketId, nonce, send } = req.body;
  if (
    typeof socketId !== "string" ||
    !/^\d{1,16}\.\d{1,16}$/.test(socketId) ||
    typeof nonce !== "string" ||
    !/^[a-f0-9-]{36}$/.test(nonce)
  )
    throw new AppError(400, "errors.validation");
  const app = await App.findOne({ ...find(req.user, req.params.id), paused: false, blocked: false })
    .select("+secretEncrypted")
    .lean();
  if (!app || !(await access.policy()).enabled) throw new AppError(403, "errors.forbidden");
  const secret = secrets.decrypt(app.secretEncrypted);
  const channel = "private-qrt-test-" + nonce;
  if (!send) return { channel, auth: app.key + ":" + sign(secret, socketId + ":" + channel) };
  const body = JSON.stringify({ name: "qrt-test", channels: [channel], data: JSON.stringify({ nonce }) });
  const path = "/apps/" + app.appId + "/events";
  const params = new URLSearchParams({
    auth_key: app.key,
    auth_timestamp: String(Math.floor(Date.now() / 1000)),
    auth_version: "1.0",
    body_md5: crypto.createHash("md5").update(body).digest("hex")
  });
  const signature = sign(secret, ["POST", path, params.toString()].join("\n"));
  params.set("auth_signature", signature);
  try {
    const response = await fetch("https://" + access.host + path + "?" + params, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(3500)
    });
    await response.body?.cancel();
    if (response.ok) return { accepted: true };
  } catch {}
  throw new AppError(503, "rt.failed");
}
module.exports = probe;
