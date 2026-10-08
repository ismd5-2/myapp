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

function spawnNode(mongoUri, prefix, nodeRedisUrl = redisUrl) {
  const child = fork(helper, [], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      MONGO_URI: mongoUri,
      REDIS_URL: nodeRedisUrl,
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
  "R4 two real processes keep distinct capacity buckets and aggregate shared backlog once",
  { skip: !enabled && "requires disposable MongoDB and Redis" },
  async () => {
    const mongoUri = uri.replace(/app_ci$/, "app_ci_capacity_cluster");
    const nodes = [];
    await mongoose.connect(mongoUri);
    try {
      await mongoose.connection.dropDatabase();
      await require("../../models/CoreJob").collection.insertOne({ status: "queued", runAt: new Date() });
      const prefix = "capacity-" + crypto.randomUUID();
      const a = spawnNode(mongoUri, prefix),
        b = spawnNode(mongoUri, prefix);
      nodes.push(a, b);
      const [portA, portB] = await Promise.all(nodes.map(ready));
      for (let i = 0; i < 20; i++) assert.equal((await fetch("http://127.0.0.1:" + portA + "/")).status, 200);
      for (let i = 0; i < 5; i++) assert.equal((await fetch("http://127.0.0.1:" + portB + "/")).status, 200);
      await command(a, "capacity", { count: 100, duration: 10 });
      await command(b, "capacity", { count: 1, duration: 3000 });
      const value = await command(a, "capacity");
      assert.equal(value.cluster.activeNodes, 2);
      assert.equal(value.slo.auth.samples, 101);
      assert.equal(value.slo.publicPages.samples, 25);
      console.log(
        "R4 guest capacity report",
        JSON.stringify({
          activeNodes: value.cluster.activeNodes,
          requests: value.slo.publicPages.samples,
          latency: value.slo.publicPages.latency,
          backlog: value.capacity.jobs.backlog,
          nodes: value.cluster.nodes.map(item => ({
            sockets: item.capacity.socketConnections,
            rssMb: item.capacity.process.rssMb,
            cpuPct: item.capacity.process.cpuPct,
            publicRequests: item.slo.publicPages.samples
          }))
        })
      );
      assert.equal(value.slo.auth.latency.p95Ms, 10);
      assert.equal(value.capacity.jobs.backlog, 1);
      await Promise.all(nodes.map(node => command(node, "persist-capacity")));
      const rows = await require("../../models/ClusterCapacitySample").find().lean();
      assert.equal(rows.length, 2);
      assert.equal(new Set(rows.map(item => item.instanceId)).size, 2);
      const cluster = require("../../services/clusterCapacity");
      const owners = await Promise.all(nodes.map(node => command(node, "coordinator")));
      assert.equal(owners.filter(Boolean).length, 1);
      assert.equal(await cluster.coordinator(), null);
      await require("../../models/ClusterCapacityCoordinator").updateOne(
        { _id: "slo" },
        { $set: { leaseUntil: new Date(0), breaches: { "slo.auth": { streak: 2, lastAlertAt: 0 } } } }
      );
      const takeover = await cluster.coordinator();
      assert.equal(takeover.breaches["slo.auth"].streak, 2);
      const Coordination = require("../../models/ClusterCapacityCoordinator");
      const conflict = await Coordination.findById("slo").lean();
      assert.equal(conflict.owner, require("../../services/realtimeCluster").instanceId);
      const Node = require("../../models/ClusterCapacityNode");
      const dead = value.cluster.nodes[0];
      await Node.updateOne(
        { _id: dead.instanceId },
        { $set: { measuredAt: new Date(Date.now() - cluster.STALE_MS - 1) } }
      );
      const remaining = value.cluster.nodes.find(item => item.instanceId !== dead.instanceId);
      const local = (await Node.findById(remaining.instanceId).lean()).summary;
      const stale = cluster.aggregate(await Node.find().lean(), local, Date.now(), 2);
      assert.equal(stale.cluster.activeNodes, 1);
      assert.equal(stale.cluster.missingNodes, 1);
      assert.equal(stale.capacity.jobs.backlog, 1);
    } finally {
      for (const node of nodes) {
        if (node.child.connected) await command(node, "shutdown").catch(() => {});
        node.child.kill("SIGTERM");
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "R4 real Redis connection loss resyncs missed permissions, sessions and presence",
  { skip: !enabled && "requires disposable MongoDB and Redis" },
  async () => {
    const net = require("node:net");
    const redis = new URL(redisUrl);
    const links = new Set();
    const proxy = net.createServer(source => {
      const target = net.connect(Number(redis.port) || 6379, redis.hostname);
      links.add(source);
      links.add(target);
      source.pipe(target);
      target.pipe(source);
      source.on("error", () => target.destroy());
      target.on("error", () => source.destroy());
      source.on("close", () => {
        links.delete(source);
        target.destroy();
      });
      target.on("close", () => {
        links.delete(target);
        source.destroy();
      });
    });
    await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
    const proxyPort = proxy.address().port;
    const closeProxy = async () => {
      for (const link of links) link.destroy();
      if (proxy.listening) await new Promise(resolve => proxy.close(resolve));
    };
    const mongoUri = uri.replace(/app_ci$/, "app_ci_resync_cluster");
    const nodes = [];
    let client;
    await mongoose.connect(mongoUri);
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ analytics_enabled: true, session_single_device: false });
      const user = await User.create({
        name: "Resync User",
        username: "resync-user",
        email: "resync@example.invalid",
        passwordHash: "unused",
        role: "moderator",
        permissions: { login: true }
      });
      const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "resync-test" });
      const verified = await auth.verifySession(session.token);
      const prefix = "resync-" + crypto.randomUUID();
      const a = spawnNode(mongoUri, prefix),
        b = spawnNode(mongoUri, prefix, "redis://127.0.0.1:" + proxyPort);
      nodes.push(a, b);
      const [, portB] = await Promise.all(nodes.map(ready));
      client = await connect("ws://127.0.0.1:" + portB, session.token);
      assert.equal((await command(b, "socket-state"))[0].role, "moderator");
      await closeProxy();
      await User.updateOne({ _id: user._id }, { $set: { role: "user" } });
      await command(a, "update-user", {
        userId: String(user._id),
        user: { _id: String(user._id), role: "user", permissions: { login: true } }
      });
      assert.equal((await command(b, "socket-state"))[0].role, "moderator");
      await new Promise(resolve => proxy.listen(proxyPort, "127.0.0.1", resolve));
      await waitFor(async () => (await command(b, "socket-state"))[0]?.role === "user", 15000);
      const restored = await command(b, "capacity");
      assert.equal(restored.cluster.nodes.find(item => item.label)?.transport.configured, true);
      await closeProxy();
      await require("../../models/AuthSession").updateOne(
        { _id: verified.sessionId },
        { $set: { revokedAt: new Date() } }
      );
      await command(a, "invalidate-session", { userId: String(user._id), sessionId: String(verified.sessionId) });
      assert.equal(
        client.events.some(([name]) => name === "auth:session-replaced"),
        false
      );
      await new Promise(resolve => proxy.listen(proxyPort, "127.0.0.1", resolve));
      await waitFor(() => client.events.find(([name]) => name === "auth:session-replaced"), 15000);
      assert.equal(client.events.filter(([name]) => name === "auth:session-replaced").length, 1);
    } finally {
      client?.ws.close();
      for (const node of nodes) {
        if (node.child.connected) await command(node, "shutdown").catch(() => {});
        node.child.kill("SIGTERM");
      }
      await closeProxy();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
