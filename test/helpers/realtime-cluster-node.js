const http = require("node:http");
const mongoose = require("mongoose");

globalThis.configs = Object.freeze({
  analytics_enabled: true,
  session_single_device: false
});

const realtimeCluster = require("../../services/realtimeCluster");
const realtime = require("../../services/realtime");
const userPresence = require("../../services/userPresence");

let server;

function reply(requestId, data = null, error = null) {
  if (process.send) process.send({ type: "reply", requestId, data, error });
}

async function start() {
  await realtimeCluster.init();
  await mongoose.connect(process.env.MONGO_URI);
  await require("../../services/clusterCapacity").init();

  server = http.createServer((req, res) => {
    req.path = req.url.split("?")[0];
    require("../../services/sloCapacity").middleware(req, res, () => {
      res.statusCode = 200;
      res.end("ok");
    });
  });
  realtime.init(server);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  process.send?.({
    type: "ready",
    port: server.address().port,
    cluster: realtimeCluster.stats()
  });
}

process.on("message", async message => {
  const requestId = message?.requestId;
  try {
    switch (message?.action) {
      case "coordinator": {
        const owner = await require("../../services/clusterCapacity").coordinator();
        return reply(requestId, owner?.owner || null);
      }
      case "capacity": {
        const slo = require("../../services/sloCapacity");
        for (let i = 0; i < (message.count || 0); i++) slo.record("auth", message.duration || 10);
        return reply(requestId, await slo.snapshot({ force: true }));
      }
      case "persist-capacity": {
        const slo = require("../../services/sloCapacity");
        const value = await slo.snapshot({ force: true });
        const Node = require("../../models/ClusterCapacityNode");
        const local = await Node.findById(realtimeCluster.instanceId).lean();
        await require("../../services/clusterCapacity").persist(local.summary);
        return reply(requestId, value);
      }
      case "socket-state":
        return reply(
          requestId,
          [...realtime.io.sockets.sockets.values()]
            .filter(socket => socket.data.userId)
            .map(socket => ({ role: socket.data.role, invalid: socket.data.sessionInvalid }))
        );
      case "cluster-stop":
        await realtimeCluster.stop();
        return reply(requestId, realtimeCluster.stats());
      case "cluster-start":
        await realtimeCluster.init();
        realtimeCluster.setReconnectHandler(realtime.resyncCluster);
        await realtime.resyncCluster();
        return reply(requestId, realtimeCluster.stats());
      case "emit-user":
        realtime.emitLocalUser(message.userId, message.event, message.data);
        return reply(requestId, true);
      case "invalidate-session":
        realtime.invalidateSession(message.userId, message.sessionId);
        return reply(requestId, true);
      case "update-user":
        realtime.updateUserSnapshot(message.userId, message.user);
        return reply(requestId, true);
      case "presence":
        return reply(requestId, {
          snapshot: userPresence.snapshot(message.userId),
          onlineCount: userPresence.onlineCount()
        });
      case "rate-limit":
        return reply(
          requestId,
          await realtimeCluster.hitRateLimit(
            message.key,
            Number(message.windowMs) || 60_000,
            Number(message.now) || Date.now()
          )
        );
      case "shutdown":
        await shutdown();
        return reply(requestId, true);
      default:
        return reply(requestId, null, "unknown_action");
    }
  } catch (error) {
    reply(requestId, null, String(error?.stack || error?.message || error));
  }
});

async function shutdown() {
  realtime.close();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await realtimeCluster.stop();
  await mongoose.disconnect();
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    shutdown()
      .catch(() => {})
      .finally(() => process.exit(0));
  });
}

start().catch(error => {
  process.send?.({ type: "startup-error", error: String(error?.stack || error) });
  process.exit(1);
});
