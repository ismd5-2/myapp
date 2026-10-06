const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { fork } = require("node:child_process");
const mongoose = require("mongoose");
const auth = require("../../services/auth");
const User = require("../../models/User");

const uri = String(process.env.MONGO_URI || "");
const redisUrl = String(process.env.REDIS_URL || "");
const enabled = /^mongodb:\/\/(?:127\.0\.0\.1|mongodb):27017\/app_ci$/.test(uri) && /^redis:\/\//.test(redisUrl);
const helper = path.resolve(__dirname, "../helpers/realtime-cluster-node.js");

async function waitFor(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for cluster state");
}

function spawnNode(mongoUri, prefix) {
  const child = fork(helper, [], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      MONGO_URI: mongoUri,
      REDIS_URL: redisUrl,
      REDIS_PREFIX: prefix,
      REALTIME_DRIVER: "redis",
      CACHE_DRIVER: "memory",
      RATE_LIMIT_STORE: "redis",
      JWT_SECRET: process.env.JWT_SECRET,
      TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY,
      APP_NAME: process.env.APP_NAME || "Test Application",
      APP_URL: process.env.APP_URL || "http://localhost:3000"
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  const messages = [];
  child.on("message", message => messages.push(message));
  child.stderr?.on("data", () => {});
  child.stdout?.on("data", () => {});
  return { child, messages, sequence: 0 };
}

async function ready(node) {
  const message = await waitFor(() => node.messages.find(item => item.type === "ready"), 10_000);
  assert.equal(message.cluster.status, "up");
  return message.port;
}

async function command(node, action, payload = {}) {
  const requestId = ++node.sequence + "-" + crypto.randomUUID();
  node.child.send({ requestId, action, ...payload });
  const message = await waitFor(
    () => node.messages.find(item => item.type === "reply" && item.requestId === requestId),
    5000
  );
  if (message.error) throw new Error(message.error);
  return message.data;
}

async function connect(base, token) {
  const ws = new WebSocket(base + "/socket.io/?EIO=4&transport=websocket");
  const events = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket handshake timed out")), 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ token }));
      else if (packet.startsWith("40")) {
        clearTimeout(timer);
        resolve();
      } else if (packet.startsWith("42")) events.push(JSON.parse(packet.slice(2)));
      else if (packet === "2") ws.send("3");
    });
  });
  return { ws, events };
}

test(
  "two real Node realtime instances share rooms, presence, permission updates, session invalidation and Redis quota",
  { skip: !enabled && "requires disposable app_ci MongoDB and Redis" },
  async () => {
    const mongoUri = uri.replace(/app_ci$/, "app_ci_realtime_cluster");
    const prefix = "cluster-e2e-" + crypto.randomUUID();
    const nodes = [];
    let client;
    await mongoose.connect(mongoUri);
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ analytics_enabled: true, session_single_device: false });

      const user = await User.create({
        name: "Cluster User",
        username: "cluster-user",
        email: "cluster-user@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { login: true }
      });
      const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "cluster-test" });
      const verified = await auth.verifySession(session.token);

      const nodeA = spawnNode(mongoUri, prefix);
      const nodeB = spawnNode(mongoUri, prefix);
      nodes.push(nodeA, nodeB);
      const [portA, portB] = await Promise.all([ready(nodeA), ready(nodeB)]);
      assert.notEqual(portA, portB);

      client = await connect("ws://127.0.0.1:" + portB, session.token);
      client.ws.send(
        "42" +
          JSON.stringify([
            "auth:activity",
            { path: "/profile", client: { platform: "Android", timezone: "Asia/Ho_Chi_Minh" } }
          ])
      );

      const remotePresence = await waitFor(async () => {
        const value = await command(nodeA, "presence", { userId: String(user._id) });
        return value.snapshot.online && value.snapshot.path === "/profile" ? value : null;
      });
      assert.equal(remotePresence.onlineCount, 1);
      assert.equal(remotePresence.snapshot.client.platform, "Android");

      await command(nodeA, "emit-user", {
        userId: String(user._id),
        event: "cluster:test",
        data: { from: "node-a" }
      });
      await waitFor(() => client.events.find(([event]) => event === "cluster:test"));
      assert.equal(client.events.filter(([event]) => event === "cluster:test").length, 1);

      await command(nodeA, "update-user", {
        userId: String(user._id),
        user: {
          _id: String(user._id),
          role: "moderator",
          permissions: { login: true, admin: [] }
        }
      });
      const permissionEvent = await waitFor(() => client.events.find(([event]) => event === "permissions:changed"));
      assert.deepEqual(permissionEvent[1].roles, []);

      const now = Date.now();
      const firstHit = await command(nodeA, "rate-limit", { key: "auth:198.51.100.20", windowMs: 60_000, now });
      const secondHit = await command(nodeB, "rate-limit", { key: "auth:198.51.100.20", windowMs: 60_000, now });
      assert.deepEqual([firstHit.count, secondHit.count], [1, 2]);
      assert.equal(firstHit.resetAt, secondHit.resetAt);

      await command(nodeA, "invalidate-session", {
        userId: String(user._id),
        sessionId: String(verified.sessionId)
      });
      await waitFor(() => client.events.find(([event]) => event === "auth:session-replaced"));
      assert.equal(client.events.filter(([event]) => event === "auth:session-replaced").length, 1);
    } finally {
      client?.ws.close();
      for (const node of nodes) {
        try {
          await command(node, "shutdown");
        } catch {}
        node.child.kill("SIGTERM");
      }
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
