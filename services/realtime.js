const crypto = require("crypto");
const config = require("./config");
const auth = require("./auth");
const logger = require("./logger");
let io = null;

function cookieValue(header, name) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}
function init(server) {
  try {
    const { Server } = require("socket.io");
    io = new Server(server, { cors: { origin: false }, serveClient: true });
    io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token || cookieValue(socket.handshake.headers.cookie, "auth_token");
        if (!token) return next(new Error("unauthorized"));
        const verified = await auth.verifySession(token);
        socket.data.userId = String(verified.userId);
        socket.join(userChannel(verified.userId));
        return next();
      } catch { return next(new Error("unauthorized")); }
    });
    logger.info("realtime.socket_enabled");
  } catch {
    logger.warn("realtime.socket_disabled", { reason: "socket.io unavailable" });
  }
  return io;
}
function credentials() {
  return {
    appId: config.get("pusher_app_id", process.env.PUSHER_APP_ID),
    key: config.get("pusher_key", process.env.PUSHER_KEY),
    secret: config.get("pusher_secret", process.env.PUSHER_SECRET),
    cluster: config.get("pusher_cluster", process.env.PUSHER_CLUSTER || "ap1")
  };
}
async function pusherTrigger(channel, event, data) {
  const { appId, key, secret, cluster } = credentials();
  if (!appId || !key || !secret) return false;
  const body = JSON.stringify({ name: event, channels: [channel], data: JSON.stringify(data) });
  const timestamp = Math.floor(Date.now() / 1000);
  const bodyMd5 = crypto.createHash("md5").update(body).digest("hex");
  const path = `/apps/${appId}/events`;
  const query = `auth_key=${encodeURIComponent(key)}&auth_timestamp=${timestamp}&auth_version=1.0&body_md5=${bodyMd5}`;
  const signature = crypto.createHmac("sha256", secret).update(`POST\n${path}\n${query}`).digest("hex");
  const response = await fetch(`https://api-${cluster}.pusher.com${path}?${query}&auth_signature=${signature}`, { method: "POST", headers: { "content-type": "application/json" }, body });
  if (!response.ok) throw new Error(`Pusher HTTP ${response.status}`);
  return true;
}
function pusherAuth(socketId, channel) {
  const { key, secret } = credentials();
  if (!key || !secret) return null;
  const signature = crypto.createHmac("sha256", secret).update(`${socketId}:${channel}`).digest("hex");
  return { auth: `${key}:${signature}` };
}
async function emit(channel, event, data) {
  if (io) io.to(channel).emit(event, data);
  try { await pusherTrigger(channel, event, data); } catch (error) { logger.error("realtime.pusher_failed", { error, channel, event }); }
}
function userChannel(userId) { return `private-user-${userId}`; }
function close() {
  if (io) io.close();
  io = null;
}
module.exports = { init, close, emit, userChannel, pusherTrigger, pusherAuth, get io() { return io; } };
