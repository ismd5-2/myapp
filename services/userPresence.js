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
  const entry = active(key) || { sockets: new Set(), lastWrite: 0 };
  entry.sockets.add(socket.id);
  entry.path = cleanPath(data.path);
  entry.client = analytics.normalizeClient(data.client && typeof data.client === "object" ? data.client : {});
  entry.ip = String(socket.data.ip || "").slice(0, 160);
  entry.userAgent = String(socket.data.userAgent || "").slice(0, 1000);
  entry.seenAt = now;
  live.set(key, entry);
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
  entry.sockets.delete(socket.id);
  if (entry.sockets.size) return;
  live.delete(key);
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
module.exports = { touch, disconnect, snapshot, onlineCount, invalidate };
