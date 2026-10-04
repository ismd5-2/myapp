/**
 * Realtime qua Socket.IO (và Pusher nếu được cấu hình): kênh riêng theo người dùng,
 * kênh admin, theo dõi online và thu hồi phiên bị thay thế.
 */
const crypto = require("crypto");
const proxyaddr = require("proxy-addr");
const config = require("./config");
const auth = require("./auth");
const userService = require("./user");
const analytics = require("./analytics");
const userPresence = require("./userPresence");
const tracking = require("./analyticsToggle");
const logger = require("./logger");
const systemHealth = require("./systemHealth");
const systemTasks = require("./systemTasks");
const systemUpdates = require("./systemUpdates");
const sshTerminal = require("./sshTerminal");
let io = null;

function cookieValue(header, name) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function adminChannel() {
  return "private-admins";
}

function notifyReplaced(socket) {
  socket.leave(userChannel(socket.data.userId));
  socket.leave(adminChannel());
  socket.emit("auth:session-replaced");
  // Give the event packet time to reach the browser before closing its transport.
  setTimeout(() => socket.disconnect(true), 500).unref();
}

function broadcastOnline() {
  if (!io) return;
  io.to(adminChannel()).emit("analytics:online", analytics.onlineSnapshot());
}

function init(server) {
  try {
    const app = server.listeners("request").find(listener => typeof listener.get === "function");
    const trustProxy = app?.get("trust proxy fn") || (() => false);
    const { Server } = require("socket.io");
    io = new Server(server, { cors: { origin: false }, serveClient: true, maxHttpBufferSize: 100_000 });

    io.use(async (socket, next) => {
      try {
        socket.data.visitorId = cookieValue(socket.handshake.headers.cookie, "visitor_id") || "";
        socket.data.sessionId = cookieValue(socket.handshake.headers.cookie, "session_id") || "";
        socket.data.userId = null;
        socket.data.role = "guest";
        socket.data.ip = String(socket.handshake.headers["x-forwarded-for"] || socket.handshake.address || "")
          .split(",")[0]
          .trim();
        socket.data.userAgent = String(socket.handshake.headers["user-agent"] || "");

        const token =
          socket.handshake.auth?.loginApproval === true
            ? null
            : socket.handshake.auth?.token || cookieValue(socket.handshake.headers.cookie, "auth_token");
        if (token) {
          try {
            const verified = await auth.verifySession(token);
            const user = await userService.getById(verified.userId);
            if (
              user &&
              user.active !== false &&
              user.status !== "disabled" &&
              user.status !== "banned" &&
              user.permissions?.login !== false
            ) {
              socket.data.userId = String(verified.userId);
              socket.data.authSessionId = String(verified.sessionId);
              socket.data.role = user.role || "user";
              socket.join(userChannel(verified.userId));
              if (user.role === "admin") socket.join(adminChannel());
            }
          } catch {
            // Never join authenticated rooms with an invalid or replaced cookie.
            socket.data.sessionInvalid = true;
          }
        }
        return next();
      } catch (error) {
        logger.warn("realtime.handshake_failed", { error });
        return next();
      }
    });

    io.on("connection", socket => {
      if (socket.data.sessionInvalid) {
        notifyReplaced(socket);
        return;
      }
      const isAdmin = socket.data.role === "admin";
      let lastHealthWatch = 0;
      socket.on("system:health-watch", async (enabled, ack) => {
        if (!isAdmin) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemHealth.unsubscribe(socket);
          lastHealthWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (Date.now() - lastHealthWatch < 1000) return ack({ error: "busy" });
        lastHealthWatch = Date.now();
        try {
          ack(await systemHealth.subscribe(socket));
        } catch {
          ack({ error: "unavailable" });
        }
      });
      socket.on("system:tasks-watch", async (enabled, ack) => {
        if (!isAdmin) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemTasks.unsubscribe(socket);
          return;
        }
        if (typeof ack !== "function") return;
        try {
          ack(await systemTasks.subscribe(socket));
        } catch {
          ack({ error: "unavailable" });
        }
      });
      socket.on("system:updates-watch", async (enabled, ack) => {
        if (!isAdmin) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemUpdates.unsubscribe(socket);
          return;
        }
        if (typeof ack !== "function") return;
        try {
          ack(await systemUpdates.subscribe(socket));
        } catch {
          ack({ error: "unavailable" });
        }
      });

      let lastSshConnect = 0;
      socket.on("ssh:connect", async (payload, ack) => {
        if (typeof ack !== "function") return;
        if (!isAdmin) return ack({ error: "forbidden" });
        if (Date.now() - lastSshConnect < 2000) return ack({ error: "busy" });
        lastSshConnect = Date.now();
        try {
          ack(await sshTerminal.connect(socket, payload || {}));
        } catch (error) {
          ack({ error: error.publicCode || (error.statusCode === 403 ? "forbidden" : "connection_failed") });
        }
      });
      socket.on("ssh:input", value => {
        if (isAdmin) sshTerminal.input(socket, value);
      });
      socket.on("ssh:resize", value => {
        if (isAdmin) sshTerminal.resize(socket, value);
      });
      socket.on("ssh:disconnect", () => {
        if (isAdmin) sshTerminal.close(socket);
      });

      let lastApprovalWatch = 0;
      socket.on("auth:approval-watch", async (payload, ack) => {
        if (typeof ack !== "function") return;
        if (Date.now() - lastApprovalWatch < 500) return ack({ state: "unavailable" });
        lastApprovalWatch = Date.now();
        try {
          const req = {
            ip: proxyaddr(socket.request, trustProxy),
            get: name => socket.handshake.headers[name.toLowerCase()]
          };
          const security = require("./loginSecurity");
          const item = await security.watchApproval(payload?.challenge, req);
          if (socket.data.approvalId && socket.data.approvalId !== item.id)
            socket.leave(approvalChannel(socket.data.approvalId));
          socket.data.approvalId = item.id;
          await socket.join(approvalChannel(item.id));
          // Join before rereading so a decision during subscription cannot be missed.
          const current = await security.watchApproval(payload?.challenge, req);
          ack({ state: current.state, expiresAt: current.expiresAt });
        } catch (error) {
          if (socket.data.approvalId) socket.leave(approvalChannel(socket.data.approvalId));
          socket.data.approvalId = null;
          ack({ state: error.statusCode === 401 ? "invalid" : "unavailable" });
        }
      });
      const base = () => ({
        socketId: socket.id,
        visitorId: socket.data.visitorId,
        sessionId: socket.data.sessionId,
        userId: socket.data.userId,
        ip: socket.data.ip,
        userAgent: socket.data.userAgent
      });

      if (!isAdmin && socket.data.visitorId && tracking.enabled()) {
        analytics.connectPresence(base());
        broadcastOnline();
      } else if (isAdmin) {
        socket.emit("analytics:online", analytics.onlineSnapshot());
      }

      const handleActivity = async payload => {
        if (isAdmin || !socket.data.visitorId || !tracking.enabled()) return;
        const data = {
          ...base(),
          visitId: String(payload?.visitId || ""),
          path: String(payload?.path || ""),
          pageTitle: String(payload?.pageTitle || ""),
          client: payload?.client || {}
        };
        analytics.touchPresence(data);
        try {
          await analytics.updateActivity(data);
        } catch (error) {
          logger.error("analytics.socket_activity_failed", { error });
        }
        broadcastOnline();
      };

      socket.on("auth:activity", async payload => {
        if (!socket.data.userId) return;
        await userPresence.touch(socket, payload);
        io?.to(adminChannel()).emit("admin:user-presence", {
          userId: socket.data.userId,
          ...userPresence.snapshot(socket.data.userId),
          onlineCount: userPresence.onlineCount()
        });
      });

      socket.on("analytics:hello", handleActivity);
      socket.on("analytics:heartbeat", handleActivity);
      socket.on("analytics:page", handleActivity);
      socket.on("analytics:leave", async payload => {
        if (isAdmin || !socket.data.visitorId) return;
        const data = {
          ...base(),
          visitId: String(payload?.visitId || ""),
          path: String(payload?.path || ""),
          pageTitle: String(payload?.pageTitle || ""),
          client: payload?.client || {}
        };
        try {
          await analytics.endVisit(data);
        } catch (error) {
          logger.error("analytics.socket_leave_failed", { error });
        }
      });

      socket.on("disconnect", async () => {
        systemHealth.unsubscribe(socket);
        systemTasks.unsubscribe(socket);
        systemUpdates.unsubscribe(socket);
        sshTerminal.close(socket, { emit: false });
        if (socket.data.userId) {
          await userPresence.disconnect(socket);
          io?.to(adminChannel()).emit("admin:user-presence", {
            userId: socket.data.userId,
            ...userPresence.snapshot(socket.data.userId),
            onlineCount: userPresence.onlineCount()
          });
        }
        if (!isAdmin && socket.data.visitorId && tracking.enabled()) {
          analytics.disconnectPresence(base());
          broadcastOnline();
        }
      });
    });

    logger.info("realtime.socket_enabled");
  } catch (error) {
    logger.warn("realtime.socket_disabled", { reason: error?.message || "socket.io unavailable" });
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
  const response = await fetch(`https://api-${cluster}.pusher.com${path}?${query}&auth_signature=${signature}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body
  });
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
  try {
    await pusherTrigger(channel, event, data);
  } catch (error) {
    logger.error("realtime.pusher_failed", { error, channel, event });
  }
}

function invalidateUserSessions(userId, keepSessionId = null) {
  if (!userId) return;
  userPresence.invalidate(userId);
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId !== String(userId) || (keepSessionId && socket.data.authSessionId === String(keepSessionId)))
      continue;
    notifyReplaced(socket);
  }
}

function invalidateSession(userId, sessionId) {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId === String(userId) && socket.data.authSessionId === String(sessionId))
      notifyReplaced(socket);
  }
}

function approvalChannel(id) {
  return "login-approval-" + String(id);
}
function approvalState(id, state) {
  io?.to(approvalChannel(id)).emit("auth:approval-state", { state });
}
function userChannel(userId) {
  return `private-user-${userId}`;
}

function emitLocalAdmins(event, data) {
  if (io) io.to(adminChannel()).emit(event, data);
}

function emitLocalUser(userId, event, data) {
  io?.to(userChannel(userId)).emit(event, data);
}
function emitLocalRoles(roles, event, data) {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId && roles.includes(socket.data.role)) socket.emit(event, data);
  }
}

function close() {
  systemHealth.stop();
  systemUpdates.close();
  if (io) io.close();
  io = null;
}

module.exports = {
  init,
  close,
  emit,
  userChannel,
  adminChannel,
  broadcastOnline,
  emitLocalAdmins,
  emitLocalUser,
  emitLocalRoles,
  invalidateUserSessions,
  invalidateSession,
  approvalState,
  pusherTrigger,
  pusherAuth,
  get io() {
    return io;
  }
};
