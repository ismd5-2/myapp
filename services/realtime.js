/**
 * Realtime qua Socket.IO (và Pusher nếu được cấu hình): kênh riêng theo người dùng,
 * kênh admin, theo dõi online và thu hồi phiên bị thay thế.
 */
const productionUpdate = require("./productionUpdate");
const notifyVn = require("./notifyVn");
const crypto = require("crypto");
const proxyaddr = require("proxy-addr");
const config = require("./config");
const auth = require("./auth");
const accountControl = require("./accountControl");
const analytics = require("./analytics");
const userPresence = require("./userPresence");
const tracking = require("./analyticsToggle");
const logger = require("./logger");
const systemHealth = require("./systemHealth");
const cacheMonitoring = require("./cacheMonitoring");
const sloCapacity = require("./sloCapacity");
const systemTasks = require("./systemTasks");
const tasks = require("./tasks");
const systemUpdates = require("./systemUpdates");
const dockerInventory = require("./dockerInventory");
const dockerObserve = require("./dockerObserve");
const dockerBuild = require("./dockerBuild");
const loadBalancer = require("./loadBalancer");
const vpsFleet = require("./vpsFleet");
const sshTerminal = require("./sshTerminal");
const nginxLive = require("./nginxLive");
const androidDevices = require("./androidDevices");
const realtimeCluster = require("./realtimeCluster");
let io = null;
const authenticating = new Set();
// These sets only narrow the search. Check the live session and grant on every delivery.
const adminSockets = new Set();
const apiMonitors = new Set();
const apiMonitorPeers = new Map();
let apiMonitorTimer = null;

function allowed(socket, grant) {
  return (
    socket.connected &&
    socket.data.userId &&
    !socket.data.sessionInvalid &&
    socket.data.adminAccessVerified &&
    Date.now() < socket.data.expiresAt &&
    require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, grant)
  );
}

function localApiMonitorWatching() {
  for (const socket of apiMonitors) if (allowed(socket, "api.read")) return true;
  return false;
}
function apiMonitorWatching() {
  const now = Date.now();
  for (const [id, expires] of apiMonitorPeers) if (expires <= now) apiMonitorPeers.delete(id);
  return apiMonitorPeers.size > 0 || localApiMonitorWatching();
}
function syncApiMonitorWatch() {
  const watching = localApiMonitorWatching();
  if (watching || apiMonitorTimer) clusterPublish("api-monitor-watch-state", { watching });
  if (watching && !apiMonitorTimer) {
    apiMonitorTimer = setInterval(syncApiMonitorWatch, 10000);
    apiMonitorTimer.unref?.();
  }
  if (!watching) {
    clearInterval(apiMonitorTimer);
    apiMonitorTimer = null;
  }
}

function setApiMonitor(socket, enabled) {
  if (enabled === apiMonitors.has(socket)) return;
  if (enabled) apiMonitors.add(socket);
  else apiMonitors.delete(socket);
  if (!apiMonitors.size || !apiMonitorTimer) syncApiMonitorWatch();
}

function cookieValue(header, name) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function clearAdminSubscriptions(socket, { revokeEditor = true } = {}) {
  if (revokeEditor && socket.data.editorRoom) require("./codeEditor").rooms.revoke(socket);
  adminSockets.delete(socket);
  setApiMonitor(socket, false);
  socket.data.adminFeed = null;
  vpsFleet.unsubscribe(socket);
  nginxLive.unsubscribe(socket);
  require("./adminOperations").unsubscribe(socket);
  systemHealth.unsubscribe(socket);
  if (!cacheMonitoring.allowed(socket)) cacheMonitoring.unsubscribe(socket);
  sloCapacity.unsubscribe(socket);
  systemTasks.unsubscribe(socket);
  tasks.unsubscribe(socket);
  systemUpdates.unsubscribe(socket);
  dockerInventory.unsubscribe(socket);
  dockerObserve.unsubscribe(socket);
  dockerBuild.unwatch(socket);
  loadBalancer.unsubscribe(socket);
  sshTerminal.close(socket, { emit: false });
  androidDevices.unwatch(socket);
  socket.leave(adminChannel());
}
function localInvalidateAdminAccess(userId) {
  if (!io || !userId) return;
  for (const socket of new Set([...io.sockets.sockets.values(), ...authenticating])) {
    if (socket.data.userId !== String(userId)) continue;
    socket.data.adminAccessVerified = false;
    clearAdminSubscriptions(socket);
    socket.emit("admin:device-required");
  }
}
function invalidateAdminAccess(userId) {
  localInvalidateAdminAccess(userId);
  clusterPublish("invalidate-admin-access", { userId: String(userId || "") });
}

function adminChannel() {
  return "private-admins";
}

function definitiveAuthFailure(error) {
  return (
    [401, 403].includes(Number(error?.statusCode)) ||
    ["TokenExpiredError", "JsonWebTokenError", "NotBeforeError"].includes(error?.name) ||
    error?.message === "invalid_session"
  );
}
function retryAuthentication(socket, error) {
  socket.data.adminAccessVerified = false;
  socket.data.role = "guest";
  clearTimeout(socket.data.expiryTimer);
  clearAdminSubscriptions(socket);
  socket.leave(userChannel(socket.data.userId));
  logger.warn("realtime.auth_unavailable", { error });
  // A transport close triggers automatic reconnection without deleting a valid cookie.
  socket.conn.close();
}
function notifyReplaced(socket) {
  if (socket.data.sessionInvalid && socket.data.invalidationSent) return;
  socket.data.sessionInvalid = true;
  socket.data.invalidationSent = true;
  socket.data.role = "guest";
  clearTimeout(socket.data.expiryTimer);
  clearAdminSubscriptions(socket);
  socket.leave(userChannel(socket.data.userId));
  socket.emit("auth:session-replaced");
  // Give the event packet time to reach the browser before closing its transport.
  setTimeout(() => socket.disconnect(true), 500).unref();
}

function clusterPublish(type, payload = {}) {
  realtimeCluster
    .publish(type, payload)
    .catch(error => logger.warn("realtime.cluster_publish_failed", { error, type }));
}

// The current web shell requests only the feed used by its mounted Admin view.
// Legacy clients keep their existing delivery contract. Feed selection never grants access.
const adminFeeds = new Map([
  ["analytics:online", "analytics"],
  ["analytics:changed", "analytics"],
  ["api-monitor:journey", "journey"],
  ["admin:user-presence", "users"],
  ["core:database-health", "database"],
  ["security:defense:metrics", "defense"],
  ["management:changed", "management"],
  ["operations:changed", "operations"]
]);

const adminFeedNames = new Set(adminFeeds.values());

function managementWatching() {
  if (!io) return false;
  for (const socket of adminSockets) {
    if (socket.data.scopedAdminFeeds && socket.data.adminFeed !== "management") continue;
    if (allowed(socket, "modules.read")) return true;
  }
  return false;
}

function managementChanged(change) {
  // Each web process observes the same MongoDB state. Relaying through the cluster would duplicate updates.
  localEmitPermission("modules.read", "management:changed", change);
}

function localEmitPermission(grant, event, data, createData) {
  if (!io) return;
  const feed = adminFeeds.get(event);
  const candidates = event.startsWith("api-monitor:") && !feed ? apiMonitors : adminSockets;
  for (const socket of candidates) {
    if (feed && socket.data.scopedAdminFeeds && socket.data.adminFeed !== feed) continue;
    if (feed === "journey" && !socket.data.scopedAdminFeeds && !apiMonitors.has(socket)) continue;
    if (!allowed(socket, grant)) continue;
    if (createData && data === undefined) data = createData();
    socket.emit(event, data);
  }
}

// Presence state changes immediately. Bound the cost of sorting and serializing
// full snapshots during bursts without postponing updates under sustained load.
let presenceTimer = null;
let onlineDirty = false;
let analyticsChange = null;
const changedUsers = new Set();
function flushPresence() {
  presenceTimer = null;
  if (onlineDirty) {
    onlineDirty = false;
    localEmitPermission("analytics.read", "analytics:online", undefined, analytics.onlineSnapshot);
  }
  if (analyticsChange) {
    const notice = analyticsChange;
    analyticsChange = null;
    emitLocalPermission("analytics.read", "analytics:changed", notice);
  }
  let totals;
  for (const userId of changedUsers) {
    localEmitPermission("users.read", "admin:user-presence", undefined, () => {
      totals ??= { onlineCount: userPresence.onlineCount() };
      return { userId, ...userPresence.snapshot(userId), ...totals };
    });
  }
  changedUsers.clear();
}
function schedulePresence() {
  if (presenceTimer) return;
  presenceTimer = setTimeout(flushPresence, 250);
  presenceTimer.unref?.();
}
function broadcastOnline() {
  if (!adminSockets.size) return;
  onlineDirty = true;
  schedulePresence();
}
function analyticsRecorded(proxyWarning) {
  // Peers may have an active dashboard even when this process has none.
  analyticsChange ??= { proxyWarning: false };
  if (proxyWarning) analyticsChange.proxyWarning = true;
  broadcastOnline();
  schedulePresence();
}
function broadcastUserPresence(userId) {
  if (!adminSockets.size) return;
  changedUsers.add(userId);
  schedulePresence();
}

async function resyncCluster() {
  await require("./cache").resync();
  if (!io) return;
  const sockets = [...new Set([...io.sockets.sockets.values(), ...authenticating])];
  for (let i = 0; i < sockets.length; i += 16) {
    await Promise.all(
      sockets.slice(i, i + 16).map(async socket => {
        if (!socket.data.authToken || socket.data.sessionInvalid) return;
        let verified;
        try {
          verified = await auth.verifySession(socket.data.authToken);
        } catch (error) {
          // DB/network failures must retry reconciliation; only known auth failures revoke.
          if (!definitiveAuthFailure(error)) throw error;
          notifyReplaced(socket);
          return;
        }
        try {
          accountControl.assertAccess(verified.user, { allowPasswordChange: true });
        } catch {
          notifyReplaced(socket);
          return;
        }
        if (verified.user.accountControl?.forcePasswordChange) {
          notifyReplaced(socket);
          return;
        }
        const user = verified.user;
        socket.data.user = user;
        socket.data.role = user.role;
        socket.data.expiresAt = verified.expiresAt.getTime();
        socket.data.adminAccessVerified = await require("./adminDeviceTrust").authorize(
          require("./adminDeviceTrust").socketRequest(user, verified.sessionId, socket)
        );
        if (socket.data.sessionInvalid || !socket.connected) return;
        if (socket.data.adminAccessVerified) adminSockets.add(socket);
        else clearAdminSubscriptions(socket);
        if (user.role !== "admin" || !socket.data.adminAccessVerified) socket.leave(adminChannel());
        if (
          socket.data.editorRoom &&
          (!socket.data.adminAccessVerified || !require("./adminPermissions").can(user, "layout.code"))
        )
          require("./codeEditor").rooms.revoke(socket);
        socket.emit("permissions:changed", {
          grants: require("./permissionEngine").effective(user).grants,
          roles: user.permissions?.roles || []
        });
        if (!allowed(socket, "api.read")) setApiMonitor(socket, false);
        if (!allowed(socket, "loadbalancer.read")) vpsFleet.unsubscribe(socket);
        if (socket.data.adminAccessVerified && !require("./adminPermissions").can(user, "system.read")) {
          nginxLive.unsubscribe(socket);
          require("./adminOperations").unsubscribe(socket);
          systemHealth.unsubscribe(socket);
          if (!cacheMonitoring.allowed(socket)) cacheMonitoring.unsubscribe(socket);
          sloCapacity.unsubscribe(socket);
          systemTasks.unsubscribe(socket);
          if (!tasks.access.canRead(user)) tasks.unsubscribe(socket);
          systemUpdates.unsubscribe(socket);
          dockerInventory.unsubscribe(socket);
          dockerObserve.unsubscribe(socket);
          dockerBuild.unwatch(socket);
          loadBalancer.unsubscribe(socket);
        }
        sshTerminal.close(socket, { emit: false });
        androidDevices.unwatch(socket);
      })
    );
  }
  for (const item of userPresence.exportState())
    if (!io.sockets.sockets.has(item.socketId)) userPresence.applyDisconnect(item);
  for (const item of analytics.exportPresence())
    if (!io.sockets.sockets.has(item.socketId)) analytics.disconnectPresence(item);
  // Refresh only locally owned live presence; peers never re-export stale replicas.
  for (const socket of io.sockets.sockets.values())
    if (socket.data.userId && !socket.data.sessionInvalid) {
      const state = userPresence.snapshot(socket.data.userId, socket.id);
      const payload = { path: state.path || "/", client: state.client || {} };
      userPresence.applyTouch({
        userId: socket.data.userId,
        socketId: socket.id,
        ...payload,
        ip: socket.data.ip,
        userAgent: String(socket.data.userAgent || "").slice(0, 1000)
      });
      publishUserPresence(socket, payload);
    }
  await realtimeCluster.publish("presence-sync-request", {});
  broadcastOnline();
}

function init(server) {
  try {
    const app = server.listeners("request").find(listener => typeof listener.get === "function");
    const trustProxy = app?.get("trust proxy fn") || (() => false);
    const { Server } = require("socket.io");
    io = new Server(server, { cors: { origin: false }, serveClient: true, maxHttpBufferSize: 1_000_000 });
    androidDevices.init(io);
    realtimeCluster.setHandler(onClusterMessage);
    realtimeCluster.setReconnectHandler(resyncCluster);

    io.use(async (socket, next) => {
      try {
        // A transport close lets the client retry on the replacement node.
        if (require("./nodeLifecycle").isDraining()) return socket.conn.close();
        if (socket.handshake.auth?.updateOnly === true) {
          socket.data.updateOnly = true;
          return next();
        }
        socket.data.visitorId = require("./cookieConsent").analyticsAllowed(socket.handshake)
          ? cookieValue(socket.handshake.headers.cookie, "visitor_id") || ""
          : "";
        socket.data.sessionId = cookieValue(socket.handshake.headers.cookie, "session_id") || "";
        socket.data.userId = null;
        socket.data.role = "guest";
        socket.data.ip = require("proxy-addr")(socket.request, trustProxy);
        socket.data.userAgent = String(socket.handshake.headers["user-agent"] || "");

        const token =
          socket.handshake.auth?.loginApproval === true
            ? null
            : socket.handshake.auth?.token ||
              cookieValue(socket.handshake.headers.cookie, "__Host-auth_token") ||
              cookieValue(socket.handshake.headers.cookie, "auth_token");
        if (token) {
          try {
            const initial = await auth.verifySession(token);
            socket.data.userId = String(initial.userId);
            socket.data.authSessionId = String(initial.sessionId);
            authenticating.add(socket);
            socket.conn.once("close", () => authenticating.delete(socket));
            // Đã theo dõi socket đang bắt tay: thu hồi giữa lúc đọc DB và join không bị bỏ lỡ.
            const verified = await auth.verifySession(token);
            if (socket.data.sessionInvalid) throw new Error("invalid_session");
            const user = verified.user;
            accountControl.assertAccess(user, { allowPasswordChange: true });
            if (user.accountControl?.forcePasswordChange === true) {
              // Cookie vẫn hợp lệ cho đổi mật khẩu; socket chỉ dùng kênh công khai.
              socket.data.userId = null;
              socket.data.role = "guest";
              return next();
            }
            if (user) {
              socket.data.userId = String(verified.userId);
              socket.data.authSessionId = String(verified.sessionId);
              socket.data.role = user.role || "user";
              socket.data.user = user;
              socket.data.authToken = token;
              socket.data.expiresAt = verified.expiresAt.getTime();
              socket.data.adminAccessVerified = await require("./adminDeviceTrust").authorize(
                require("./adminDeviceTrust").socketRequest(user, verified.sessionId, socket)
              );
              if (socket.data.sessionInvalid) throw new Error("invalid_session");
              socket.join(userChannel(verified.userId));
              if (user.role === "admin" && socket.data.adminAccessVerified) socket.join(adminChannel());
            }
          } catch (error) {
            if (!definitiveAuthFailure(error)) {
              authenticating.delete(socket);
              retryAuthentication(socket, error);
              return next(new Error("auth_unavailable"));
            }
            // Never join authenticated rooms with an invalid or replaced cookie.
            socket.data.sessionInvalid = true;
            socket.data.userId = null;
            socket.data.role = "guest";
            authenticating.delete(socket);
          }
        }
        return next();
      } catch (error) {
        logger.warn("realtime.handshake_failed", { error });
        return next();
      }
    });

    io.on("connection", socket => {
      authenticating.delete(socket);
      productionUpdate.connected(
        socket,
        socket.handshake.auth?.maintenanceLogin === true &&
          cookieValue(socket.handshake.headers.cookie, "maintenance_admin") === "1"
      );
      socket.on("error", () => {});
      if (socket.data.updateOnly) return;
      socket.emit("release:maintenance", require("./releaseCenter").banner);
      if (socket.data.sessionInvalid) {
        if (socket.data.invalidationSent) setTimeout(() => socket.disconnect(true), 500).unref();
        notifyReplaced(socket);
        return;
      }
      const canAdmin = (grant = null) =>
        socket.data.adminAccessVerified &&
        (grant ? require("./adminPermissions").can(socket.data.user, grant) : socket.data.role === "admin") &&
        !socket.data.sessionInvalid &&
        Date.now() < socket.data.expiresAt;
      if (socket.data.adminAccessVerified) adminSockets.add(socket);
      if (socket.data.userId) {
        socket.data.expiryTimer = setTimeout(
          () => notifyReplaced(socket),
          Math.max(0, socket.data.expiresAt - Date.now())
        );
        socket.data.expiryTimer.unref();
        // Xác thực lại trước mỗi gói tin, kể cả khi trạng thái thay đổi từ tiến trình khác.
        socket.use(async (_packet, next) => {
          try {
            if (socket.data.sessionInvalid) throw new Error("invalid_session");
            const verified = await auth.verifySession(socket.data.authToken);
            accountControl.assertAccess(verified.user);
            if (verified.user.role !== socket.data.role || socket.data.sessionInvalid)
              throw new Error("invalid_session");
            socket.data.user = verified.user;
            socket.data.adminAccessVerified = await require("./adminDeviceTrust").authorize(
              require("./adminDeviceTrust").socketRequest(verified.user, verified.sessionId, socket)
            );
            if (socket.data.sessionInvalid || !socket.connected) return next(new Error("invalid_session"));
            if (socket.data.adminAccessVerified) {
              adminSockets.add(socket);
              if (apiMonitors.has(socket) && !allowed(socket, "api.read")) setApiMonitor(socket, false);
            } else if (adminSockets.has(socket)) {
              clearAdminSubscriptions(socket);
            }
            next();
          } catch (error) {
            if (!definitiveAuthFailure(error)) {
              retryAuthentication(socket, error);
              return next(new Error("auth_unavailable"));
            }
            notifyReplaced(socket);
            next(new Error("invalid_session"));
          }
        });
      }
      // Explicit opt-in: sensitive API telemetry is sent only while the
      // authorized Admin has the API Monitor screen open.
      socket.on("api-monitor:watch", (enabled, ack) => {
        const authorized = canAdmin("api.read");
        setApiMonitor(socket, authorized && enabled === true);
        if (typeof ack === "function") ack(authorized ? { watching: apiMonitors.has(socket) } : { error: "forbidden" });
      });
      socket.on("admin-operations:watch", (input, ack) => {
        try {
          const result = require("./adminOperations").subscribe(
            socket,
            input && typeof input === "object" ? input : {}
          );
          if (typeof ack === "function") ack(result);
        } catch {
          if (typeof ack === "function") ack({ error: "forbidden" });
        }
      });
      socket.on("nginx:unsubscribe", () => nginxLive.unsubscribe(socket));
      socket.on("nginx:subscribe", async (input, ack) => {
        if (typeof ack !== "function") return;
        try {
          if (!canAdmin("nginx.logs.read")) throw new Error("forbidden");
          const data = await nginxLive.subscribe(socket, input || {});
          if (!canAdmin("nginx.logs.read")) {
            nginxLive.unsubscribe(socket);
            throw new Error("forbidden");
          }
          ack({ ok: true, ...data });
        } catch {
          ack({ ok: false, message: "Nginx subscription unavailable" });
        }
      });
      socket.on("cache:watch", (enabled, ack) => {
        if (enabled !== true) {
          cacheMonitoring.unsubscribe(socket);
          return typeof ack === "function" && ack({ watching: false });
        }
        if (!canAdmin("cache.read") || !cacheMonitoring.allowed(socket))
          return typeof ack === "function" && ack({ error: "forbidden" });
        if (typeof ack === "function") ack(cacheMonitoring.subscribe(socket));
      });
      let lastHealthWatch = 0;
      socket.on("system:health-watch", async (enabled, ack) => {
        if (!canAdmin("system.read")) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemHealth.unsubscribe(socket);
          if (!cacheMonitoring.allowed(socket)) cacheMonitoring.unsubscribe(socket);
          lastHealthWatch = 0;
          return typeof ack === "function" && ack({ watching: false });
        }
        if (typeof ack !== "function") return;
        if (Date.now() - lastHealthWatch < 1000) return ack({ error: "busy" });
        lastHealthWatch = Date.now();
        try {
          const data = await systemHealth.subscribe(socket);
          if (!canAdmin("system.read")) {
            systemHealth.unsubscribe(socket);
            if (!cacheMonitoring.allowed(socket)) cacheMonitoring.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });
      let lastCapacityWatch = 0;
      socket.on("system:capacity-watch", async (enabled, ack) => {
        if (!canAdmin("system.read")) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          sloCapacity.unsubscribe(socket);
          lastCapacityWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (Date.now() - lastCapacityWatch < 1000) return ack({ error: "busy" });
        lastCapacityWatch = Date.now();
        try {
          const data = await sloCapacity.subscribe(socket);
          if (!canAdmin("system.read")) {
            sloCapacity.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });
      socket.on("system:tasks-watch", async (enabled, ack) => {
        if (!canAdmin("system.read")) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemTasks.unsubscribe(socket);
          return;
        }
        if (typeof ack !== "function") return;
        try {
          const data = await systemTasks.subscribe(socket);
          if (!canAdmin("system.read")) {
            systemTasks.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });
      socket.on("task-center:summary", tasks.summaryHandler(socket));
      socket.on("task-center:watch", async (enabled, ack) => {
        if (!canAdmin("tasks.read") && !canAdmin("system.read"))
          return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          tasks.unsubscribe(socket);
          return typeof ack === "function" && ack({ watching: false });
        }
        if (typeof ack !== "function") return;
        try {
          const data = await tasks.subscribe(socket);
          if (!canAdmin("tasks.read") && !canAdmin("system.read")) {
            tasks.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch (error) {
          ack({ error: error?.status === 429 ? "busy" : "unavailable" });
        }
      });
      socket.on("system:updates-watch", async (enabled, ack) => {
        if (!canAdmin("updates.read")) return typeof ack === "function" && ack({ error: "forbidden" });
        if (enabled !== true) {
          systemUpdates.unsubscribe(socket);
          return;
        }
        if (typeof ack !== "function") return;
        try {
          const data = await systemUpdates.subscribe(socket);
          if (!canAdmin("updates.read")) {
            systemUpdates.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });

      socket.on("android:watch", async (id, ack) => {
        if (!canAdmin("android.read")) return typeof ack === "function" && ack({ error: "forbidden" });
        try {
          await androidDevices.watch(socket, id);
          if (typeof ack === "function") ack({ ok: true });
        } catch {
          if (typeof ack === "function") ack({ error: "unavailable" });
        }
      });

      let lastDockerWatch = 0;
      socket.on("system:docker-inventory-watch", async (enabled, ack) => {
        if (enabled !== true && enabled !== "summary") {
          dockerInventory.unsubscribe(socket);
          lastDockerWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (!canAdmin("docker.read")) return ack({ error: "forbidden" });
        if (Date.now() - lastDockerWatch < 1000) return ack({ error: "busy" });
        lastDockerWatch = Date.now();
        try {
          const data = await dockerInventory.subscribe(socket, enabled === "summary");
          if (!canAdmin("docker.read")) {
            dockerInventory.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });

      let lastDockerLogWatch = 0;
      socket.on("system:docker-log-watch", async (payload, ack) => {
        if (payload === null) {
          dockerObserve.unsubscribe(socket);
          lastDockerLogWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (!canAdmin("docker.logs")) return ack({ error: "forbidden" });
        if (Date.now() - lastDockerLogWatch < 1000) return ack({ error: "busy" });
        lastDockerLogWatch = Date.now();
        try {
          const data = await dockerObserve.subscribe(socket, payload);
          if (!canAdmin("docker.logs")) {
            dockerObserve.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });

      let lastBuildWatch = 0;
      socket.on("system:docker-build-watch", async (id, ack) => {
        if (id === null) {
          dockerBuild.unwatch(socket);
          lastBuildWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (!canAdmin("docker.deploy")) return ack({ error: "forbidden" });
        if (Date.now() - lastBuildWatch < 1000) return ack({ error: "busy" });
        lastBuildWatch = Date.now();
        try {
          const result = await dockerBuild.watch(socket, id);
          if (!canAdmin("docker.deploy")) {
            dockerBuild.unwatch(socket);
            return ack({ error: "forbidden" });
          }
          ack(result);
        } catch {
          ack({ error: "unavailable" });
        }
      });
      let lastLbWatch = 0;
      socket.on("vps:watch", async (request, ack) => {
        if (typeof ack !== "function") ack = () => {};
        const enabled = request?.enabled === true,
          generation = request?.generation;
        if (!Number.isSafeInteger(generation) || generation < 0) return ack({ error: "validation" });
        if (!enabled) {
          vpsFleet.unsubscribe(socket);
          return ack({ enabled: false, generation });
        }
        if (!canAdmin("loadbalancer.read")) return ack({ error: "forbidden", generation });
        try {
          const data = await vpsFleet.subscribe(socket);
          if (!canAdmin("loadbalancer.read")) {
            vpsFleet.unsubscribe(socket);
            return ack({ error: "forbidden", generation });
          }
          ack({ enabled: true, generation, data });
        } catch {
          ack({ error: "unavailable", generation });
        }
      });
      socket.on("system:loadbalancer-watch", async (enabled, ack) => {
        if (enabled !== true) {
          loadBalancer.unsubscribe(socket);
          lastLbWatch = 0;
          return;
        }
        if (typeof ack !== "function") return;
        if (!canAdmin("loadbalancer.read")) return ack({ error: "forbidden" });
        if (Date.now() - lastLbWatch < 1000) return ack({ error: "busy" });
        lastLbWatch = Date.now();
        try {
          const data = await loadBalancer.subscribe(socket);
          if (!canAdmin("loadbalancer.read")) {
            loadBalancer.unsubscribe(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch {
          ack({ error: "unavailable" });
        }
      });

      let lastSshConnect = 0;
      let sshGeneration = 0;
      let lastSshProbe = 0;
      let lastSshTrust = 0;
      socket.on("ssh:probe", async (payload, ack) => {
        if (typeof ack !== "function") return;
        if (!canAdmin()) return ack({ error: "forbidden" });
        if (Date.now() - lastSshProbe < 1500) return ack({ error: "busy" });
        lastSshProbe = Date.now();
        try {
          const result = await sshTerminal.probe(socket, payload || {});
          return ack(canAdmin() ? result : { error: "forbidden" });
        } catch (error) {
          return ack({ error: error.publicCode || (error.statusCode === 403 ? "forbidden" : "connection_failed") });
        }
      });
      socket.on("ssh:trust", async (payload, ack) => {
        if (typeof ack !== "function") return;
        if (!canAdmin()) return ack({ error: "forbidden" });
        if (Date.now() - lastSshTrust < 1500) return ack({ error: "busy" });
        lastSshTrust = Date.now();
        try {
          const result = await sshTerminal.trust(socket, payload || {});
          return ack(canAdmin() ? result : { error: "forbidden" });
        } catch (error) {
          return ack({ error: error.publicCode || (error.statusCode === 403 ? "forbidden" : "connection_failed") });
        }
      });
      socket.on("ssh:connect", async (payload, ack) => {
        if (typeof ack !== "function") return;
        if (!canAdmin()) return ack({ error: "forbidden" });
        if (Date.now() - lastSshConnect < 2000) return ack({ error: "busy" });
        lastSshConnect = Date.now();
        const generation = ++sshGeneration;
        try {
          await sshTerminal.verifyKnown(socket, payload || {});
          // Navigating away can cancel a request before an SSH client even exists.
          if (generation !== sshGeneration || !canAdmin()) return ack({ error: "forbidden" });
          const data = await sshTerminal.connect(socket, payload || {});
          if (!canAdmin()) {
            sshTerminal.close(socket, { emit: false });
            androidDevices.unwatch(socket);
            return ack({ error: "forbidden" });
          }
          ack(data);
        } catch (error) {
          ack({ error: error.publicCode || (error.statusCode === 403 ? "forbidden" : "connection_failed") });
        }
      });
      socket.on("ssh:input", value => {
        if (canAdmin()) sshTerminal.input(socket, value);
      });
      socket.on("ssh:resize", value => {
        if (canAdmin()) sshTerminal.resize(socket, value);
      });
      socket.on("ssh:disconnect", () => {
        sshGeneration++;
        if (canAdmin()) sshTerminal.close(socket);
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
        user: analytics.identity(socket.data.userId ? socket.data.user : null),
        ip: socket.data.ip,
        userAgent: String(socket.data.userAgent || "").slice(0, 1000)
      });

      socket.data.scopedAdminFeeds = socket.handshake.auth?.scopedAdminFeeds === true;
      if (socket.data.scopedAdminFeeds && socket.data.userId) {
        let revision = 0;
        socket.on("admin:feed", input => {
          // Async session verification can finish out of order during rapid tab changes.
          if (!Number.isSafeInteger(input?.revision) || input.revision <= revision) return;
          revision = input.revision;
          socket.data.adminFeed = socket.data.adminAccessVerified && adminFeedNames.has(input.feed) ? input.feed : null;
          if (socket.data.adminFeed === "analytics" && canAdmin("analytics.read"))
            socket.emit("analytics:online", analytics.onlineSnapshot());
          if (socket.data.adminFeed === "management" && canAdmin("modules.read"))
            require("./managementNodes")
              .observeManagement(true)
              .catch(error => logger.warn("management.snapshot_failed", { error }));
        });
      } else if (canAdmin("analytics.read")) socket.emit("analytics:online", analytics.onlineSnapshot());
      let visibleSince = 0,
        currentVisit = "",
        sourceVisit = "",
        sourceCheckedAt = 0;
      function untrack() {
        if (!socket.data.visitorId || !currentVisit) return;
        const data = { socketId: socket.id, visitorId: socket.data.visitorId };
        analytics.disconnectPresence(data);
        clusterPublish("visitor-presence-disconnect", { data });
        visibleSince = 0;
        currentVisit = "";
        sourceVisit = "";
        broadcastOnline();
      }
      socket.on("analytics:revoke", () => {
        untrack();
        socket.data.visitorId = "";
      });
      const eligible = payload =>
        socket.data.visitorId &&
        socket.data.sessionId &&
        /^[0-9a-f]{24}$/i.test(String(payload?.visitId || "")) &&
        require("../middleware/analytics").shouldTrack({
          method: "GET",
          headers: socket.handshake.headers,
          path: String(payload?.path || "/"),
          get: () => socket.data.userAgent
        });
      function activity(payload, leaving = false) {
        const now = Date.now();
        const span =
          visibleSince &&
          currentVisit === payload.visitId &&
          now > visibleSince &&
          now - visibleSince <= analytics.ONLINE_TTL_MS
            ? [visibleSince, now]
            : null;
        currentVisit = payload.visitId;
        visibleSince = leaving || !payload.visible ? 0 : now;
        return {
          ...base(),
          span,
          visitId: payload.visitId,
          path: String(payload.path || "").split(/[?#]/)[0],
          pageTitle: String(payload.pageTitle || "").slice(0, 300),
          client: analytics.normalizeClient(payload.client || {})
        };
      }
      const handleActivity = async payload => {
        if (!eligible(payload)) return untrack();
        const data = activity(payload);
        const valid = () =>
          socket.connected &&
          socket.data.visitorId === data.visitorId &&
          currentVisit === data.visitId &&
          !socket.data.sessionInvalid;
        try {
          const path = await analytics.updateActivity({ ...data, valid });
          if (!path || !valid()) return;
          data.path = path;
          analytics.touchPresence(data);
          clusterPublish("visitor-presence-touch", { data });
          // The HTTP recorder also updates local attribution. Reconcile other
          // nodes on a new visit and periodically, instead of on every heartbeat.
          if (sourceVisit !== data.visitId || Date.now() - sourceCheckedAt >= 60000) {
            const session = await require("../models/Session")
              .findOne({ sessionId: data.sessionId, visitorId: data.visitorId })
              .select("source lastVisitAt")
              .lean();
            if (!valid()) return;
            if (session?.source) {
              sourceVisit = data.visitId;
              sourceCheckedAt = Date.now();
              analytics.setSource(data.visitorId, data.sessionId, session.source, session.lastVisitAt);
            }
          }
        } catch (error) {
          logger.error("analytics.socket_activity_failed", { error });
        }
        broadcastOnline();
      };

      let initialClient;
      let activityRevision = 0;
      socket.on("auth:activity", async (payload, ack) => {
        if (!socket.data.userId) return;
        // Only a client that received this capability may omit the second packet.
        // Old clients already include visitId in auth:activity, so require explicit opt-in.
        // Keep one bounded, immutable baseline per socket. Never share it between
        // tabs or replace it with a delta whose verification might finish late.
        if (typeof ack === "function") {
          initialClient ??= analytics.normalizeClient(payload?.client || {});
          ack({ combined: true, initialClient: true });
        }
        if (initialClient && payload?.useInitialClient === true) payload = { ...payload, client: initialClient };
        if (payload?.trackVisit === true) void handleActivity(payload);
        const revision = ++activityRevision;
        await userPresence.touch(socket, payload);
        if (revision !== activityRevision || !socket.connected || socket.data.sessionInvalid) return;
        publishUserPresence(socket, payload);
        broadcastUserPresence(socket.data.userId);
      });

      socket.on("analytics:hello", handleActivity);
      socket.on("analytics:heartbeat", handleActivity);
      socket.on("analytics:page", handleActivity);
      socket.on("analytics:leave", async payload => {
        if (!eligible(payload)) return;
        const data = activity(payload, true);
        try {
          await analytics.endVisit(data);
        } catch (error) {
          logger.error("analytics.socket_leave_failed", { error });
        }
      });

      socket.on("disconnect", async () => {
        clearTimeout(socket.data.expiryTimer);
        // The editor handles transport loss separately so the user can rejoin.
        clearAdminSubscriptions(socket, { revokeEditor: false });
        if (tracking.enabled()) untrack();
        if (socket.data.userId) {
          await userPresence.disconnect(socket);
          clusterPublish("user-presence-disconnect", {
            data: { userId: socket.data.userId, socketId: socket.id }
          });
          broadcastUserPresence(socket.data.userId);
        }
      });
    });

    clusterPublish("presence-sync-request", {});
    logger.info("realtime.socket_enabled", { cluster: realtimeCluster.stats().status });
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

function localEmitRoom(channel, event, data) {
  if (event === "notification:new") notifyVn.wake(channel);
  io?.to(channel).emit(event, data);
}

async function emit(channel, event, data) {
  localEmitRoom(channel, event, data);
  await realtimeCluster.publish("emit-room", { channel, event, data });
  try {
    await pusherTrigger(channel, event, data);
  } catch (error) {
    logger.error("realtime.pusher_failed", { error, channel, event });
  }
}

function localInvalidateUserSessions(userId, keepSessionId = null) {
  if (!userId) return;
  userPresence.invalidate(userId);
  if (!io) return;
  for (const socket of new Set([...io.sockets.sockets.values(), ...authenticating])) {
    if (socket.data.userId !== String(userId) || (keepSessionId && socket.data.authSessionId === String(keepSessionId)))
      continue;
    notifyReplaced(socket);
  }
}

function invalidateUserSessions(userId, keepSessionId = null) {
  localInvalidateUserSessions(userId, keepSessionId);
  clusterPublish("invalidate-user", { userId: String(userId || ""), keepSessionId });
}

function localInvalidateSession(userId, sessionId) {
  if (!io) return;
  for (const socket of new Set([...io.sockets.sockets.values(), ...authenticating])) {
    if (socket.data.userId === String(userId) && socket.data.authSessionId === String(sessionId))
      notifyReplaced(socket);
  }
}

function invalidateSession(userId, sessionId) {
  localInvalidateSession(userId, sessionId);
  clusterPublish("invalidate-session", { userId: String(userId || ""), sessionId: String(sessionId || "") });
}

function approvalChannel(id) {
  return "login-approval-" + String(id);
}
function localApprovalState(id, state) {
  io?.to(approvalChannel(id)).emit("auth:approval-state", { state });
}
function approvalState(id, state) {
  localApprovalState(id, state);
  clusterPublish("approval-state", { id: String(id || ""), state });
}
function userChannel(userId) {
  return `private-user-${userId}`;
}

function emitLocalPermission(grant, event, data) {
  localEmitPermission(grant, event, data);
  clusterPublish("emit-permission", { grant, event, data });
}
function emitLocalAdmins(event, data) {
  const grant = event === "admin:audit" ? "audit.read" : event === "system:log" ? "system.read" : "users.read";
  emitLocalPermission(grant, event, data);
}

function localEmitUser(userId, event, data) {
  const grant =
    event === "telegram:changed"
      ? "telegram.read"
      : event === "zalo:changed"
        ? "zalo.read"
        : event === "mcp:changed"
          ? "mcp.read"
          : event.startsWith("repair:dispatch")
            ? "repair.read"
            : event.startsWith("code-editor:")
              ? "layout.code"
              : event.startsWith("admin:assistant:")
                ? "assistant.read"
                : null;
  if (grant) {
    for (const socket of adminSockets)
      if (socket.data.userId === String(userId) && allowed(socket, grant)) socket.emit(event, data);
    return;
  }
  io?.to(userChannel(userId)).emit(event, data);
}
function emitLocalUser(userId, event, data) {
  localEmitUser(userId, event, data);
  clusterPublish("emit-user", { userId: String(userId || ""), event, data });
}

function localUpdateUserSnapshot(userId, user) {
  if (!io || !userId || !user) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId !== String(userId)) continue;
    socket.data.user = user;
    socket.data.role = user.role || socket.data.role;
    socket.emit("permissions:changed", {
      grants: require("./permissionEngine").effective(user).grants,
      roles: user.permissions?.roles || []
    });
  }
}
function updateUserSnapshot(userId, user) {
  localUpdateUserSnapshot(userId, user);
  clusterPublish("update-user", { userId: String(userId || ""), user });
}

function localEmitRoles(roles, event, data) {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId && roles.includes(socket.data.role)) socket.emit(event, data);
  }
}
function emitLocalRoles(roles, event, data) {
  const safeRoles = Array.isArray(roles) ? roles.map(String) : [];
  localEmitRoles(safeRoles, event, data);
  clusterPublish("emit-roles", { roles: safeRoles, event, data });
}

function publishUserPresence(socket, payload = {}) {
  clusterPublish("user-presence-touch", {
    data: {
      userId: socket.data.userId,
      socketId: socket.id,
      path: String(payload?.path || "/").slice(0, 500),
      client: analytics.normalizeClient(payload?.client || {}),
      ip: socket.data.ip,
      userAgent: String(socket.data.userAgent || "").slice(0, 1000),
      seenAt: Date.now()
    }
  });
}

async function onClusterMessage(message) {
  const payload = message?.payload || {};
  switch (message?.type) {
    case "facebook-inbox-wake":
      return require("./zaloBot/waiters").facebook.receive(payload);
    case "telegram-inbox-wake":
      return require("./zaloBot/waiters").telegram.receive(payload);
    case "zalo-inbox-wake":
      return require("./zaloBot/waiters").receive(payload);
    case "production-gate":
      return productionUpdate.receive(payload);
    case "release-maintenance":
      return require("./releaseCenter").receiveBanner(payload);
    case "api-monitor-watch-state":
      if (typeof message.source === "string" && message.source.length <= 120) {
        if (payload.watching === true && (apiMonitorPeers.has(message.source) || apiMonitorPeers.size < 256))
          apiMonitorPeers.set(message.source, Date.now() + 25000);
        else apiMonitorPeers.delete(message.source);
      }
      return;
    case "emit-room":
      return localEmitRoom(payload.channel, payload.event, payload.data);
    case "emit-permission":
      return localEmitPermission(payload.grant, payload.event, payload.data);
    case "emit-user":
      return localEmitUser(payload.userId, payload.event, payload.data);
    case "emit-roles":
      return localEmitRoles(Array.isArray(payload.roles) ? payload.roles : [], payload.event, payload.data);
    case "invalidate-admin-access":
      return localInvalidateAdminAccess(payload.userId);
    case "invalidate-user":
      return localInvalidateUserSessions(payload.userId, payload.keepSessionId || null);
    case "invalidate-session":
      return localInvalidateSession(payload.userId, payload.sessionId);
    case "update-user":
      return localUpdateUserSnapshot(payload.userId, payload.user);
    case "approval-state":
      return localApprovalState(payload.id, payload.state);
    case "nginx-stream":
      return nginxLive.deliver(payload);
    case "system-tasks-changed":
      systemTasks.notifyLocal?.();
      return payload.taskId
        ? tasks.notifyLocal?.(payload.taskId, payload.change || "updated")
        : tasks.notifyAllLocal?.("legacy_refresh");
    case "task-center-changed":
      return tasks.notifyLocal?.(payload.taskId, payload.change);
    case "vps-operation-event":
      return vpsFleet.publishEvent(payload);
    case "vps-fleet-changed":
      require("./adminOperations").invalidateHosts();
      return require("./vpsFleet").publish();
    case "user-presence-touch": {
      userPresence.applyTouch(payload.data || {});
      const userId = String(payload.data?.userId || "");
      if (userId) broadcastUserPresence(userId);
      return;
    }
    case "user-presence-disconnect": {
      userPresence.applyDisconnect(payload.data || {});
      const userId = String(payload.data?.userId || "");
      if (userId) broadcastUserPresence(userId);
      return;
    }
    case "visitor-presence-connect":
      analytics.connectPresence(payload.data || {});
      return broadcastOnline();
    case "visitor-presence-touch":
      analytics.touchPresence(payload.data || {});
      return broadcastOnline();
    case "visitor-presence-disconnect":
      analytics.disconnectPresence(payload.data || {});
      return broadcastOnline();
    case "presence-sync-request":
      syncApiMonitorWatch();
      return clusterPublish("presence-sync-state", {
        target: message.source,
        users: userPresence
          .exportState()
          .filter(item => io?.sockets.sockets.has(item.socketId))
          .slice(0, 2000),
        visitors: analytics
          .exportPresence()
          .filter(item => io?.sockets.sockets.has(item.socketId))
          .slice(0, 2000)
      });
    case "presence-sync-state":
      if (payload.target !== realtimeCluster.instanceId) return;
      for (const item of Array.isArray(payload.users) ? payload.users : []) userPresence.applyTouch(item);
      analytics.importPresence(payload.visitors || []);
      broadcastOnline();
      return;
    default:
      return;
  }
}

function close() {
  notifyVn.close();
  nginxLive.stop();
  require("./adminOperations").stop();
  clearInterval(apiMonitorTimer);
  apiMonitorTimer = null;
  apiMonitorPeers.clear();
  apiMonitors.clear();
  adminSockets.clear();
  clearTimeout(presenceTimer);
  presenceTimer = null;
  onlineDirty = false;
  analyticsChange = null;
  changedUsers.clear();
  systemHealth.stop();
  systemUpdates.close();
  dockerInventory.close();
  dockerObserve.close();
  dockerBuild.close();
  loadBalancer.close();
  androidDevices.close();
  realtimeCluster.setHandler(null);
  productionUpdate.stop();
  realtimeCluster.setReconnectHandler(null);
  if (io) io.close();
  authenticating.clear();
  io = null;
}

module.exports = {
  init,
  close,
  resyncCluster,
  emit,
  userChannel,
  adminChannel,
  broadcastOnline,
  analyticsRecorded,
  apiMonitorWatching,
  managementWatching,
  managementChanged,
  emitLocalAdmins,
  emitLocalPermission,
  emitLocalUser,
  updateUserSnapshot,
  emitLocalRoles,
  invalidateUserSessions,
  invalidateAdminAccess,
  invalidateSession,
  approvalState,
  pusherTrigger,
  pusherAuth,
  get io() {
    return io;
  }
};
