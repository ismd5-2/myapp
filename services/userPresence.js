/**
 * Theo dõi trạng thái online/hoạt động của người dùng đã đăng nhập.
 */
const User = require("../models/User");
const analytics = require("./analytics");
const logger = require("./logger");

const live = new Map();
const STALE_MS = 45_000;

function cleanPath(value) {
  const path = String(value || "/").slice(0, 500);
  return path.startsWith("/") && !path.startsWith("//") ? path : "/";
}
function active(userId) {
  const entry = live.get(String(userId));
  if (!entry) return null;
  if (Date.now() - entry.seenAt > STALE_MS || !entry.sockets.size) {
    live.delete(String(userId));
    return null;
  }
  return entry;
}

function applyTouch({ userId, socketId, path = "/", client = {}, ip = "", userAgent = "", seenAt = Date.now() }) {
  const key = String(userId || "");
  if (!key || !socketId) return null;
  const entry = active(key) || { sockets: new Set(), lastWrite: 0 };
  entry.sockets.add(String(socketId));
  entry.path = cleanPath(path);
  entry.client = analytics.normalizeClient(client && typeof client === "object" ? client : {});
  entry.ip = String(ip || "").slice(0, 160);
  entry.userAgent = String(userAgent || "").slice(0, 1000);
  const timestamp = Number(seenAt);
  entry.seenAt = Math.max(Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(), entry.seenAt || 0);
  live.set(key, entry);
  return entry;
}

function applyDisconnect({ userId, socketId }) {
  const key = String(userId || "");
  const entry = live.get(key);
  if (!entry) return null;
  entry.sockets.delete(String(socketId || ""));
  if (!entry.sockets.size) live.delete(key);
  return entry;
}

function exportState() {
  const items = [];
  for (const key of [...live.keys()]) {
    const entry = active(key);
    if (!entry) continue;
    for (const socketId of entry.sockets) {
      items.push({
        userId: key,
        socketId,
        path: entry.path,
        client: entry.client,
        ip: entry.ip,
        userAgent: entry.userAgent,
        seenAt: entry.seenAt
      });
    }
  }
  return items;
}
function snapshot(userId) {
  const entry = active(userId);
  return entry
    ? {
        online: true,
        path: entry.path,
        lastSeenAt: new Date(entry.seenAt),
        client: entry.client,
        ip: entry.ip,
        userAgent: entry.userAgent
      }
    : { online: false };
}
async function touch(socket, payload = {}) {
  const userId = socket.data.userId;
  if (!userId) return;
  const data = payload && typeof payload === "object" ? payload : {};
  const key = String(userId);
  const now = Date.now();
  const entry = applyTouch({
    userId: key,
    socketId: socket.id,
    path: data.path,
    client: data.client,
    ip: socket.data.ip,
    userAgent: socket.data.userAgent,
    seenAt: now
  });
  if (now - entry.lastWrite < 15_000) return;
  entry.lastWrite = now;
  try {
    await User.updateOne(
      { _id: userId },
      {
        $set: {
          lastSeenAt: new Date(now),
          lastPath: entry.path,
          lastClient: entry.client
        }
      }
    );
  } catch (error) {
    logger.warn("presence.save_failed", { error });
  }
}
async function disconnect(socket) {
  const key = String(socket.data.userId || "");
  const entry = live.get(key);
  if (!entry) return;
  applyDisconnect({ userId: key, socketId: socket.id });
  if (live.has(key)) return;
  try {
    await User.updateOne(
      { _id: key },
      {
        $set: {
          lastSeenAt: new Date(),
          lastPath: entry.path,
          lastClient: entry.client
        }
      }
    );
  } catch (error) {
    logger.warn("presence.disconnect_failed", { error });
  }
}
function onlineCount() {
  let count = 0;
  for (const key of [...live.keys()]) if (active(key)) count += 1;
  return count;
}
function invalidate(userId) {
  live.delete(String(userId));
}
module.exports = {
  touch,
  disconnect,
  snapshot,
  onlineCount,
  invalidate,
  applyTouch,
  applyDisconnect,
  exportState
};
