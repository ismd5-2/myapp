// SPDX-License-Identifier: AGPL-3.0-only
// Single-node runtime. Channel membership and channel authorization are provided by Soketi.
const http = require("node:http");
const crypto = require("node:crypto");
const { WebSocketServer } = require("ws");
const { WsHandler } = require("./upstream/dist/ws-handler");
const { LocalAdapter } = require("./upstream/dist/adapters/local-adapter");
const Directory = require("./directory");

const noop = () => {};
const engine = {
  options: {
    debug: false,
    presence: { maxMembersPerChannel: 100, maxMemberSizeInKb: 2 },
    channelLimits: { maxNameLength: 164 },
    eventLimits: { maxChannelsAtOnce: 10, maxNameLength: 128, maxPayloadInKb: 10, maxBatchSize: 10 }
  },
  webhookSender: {
    sendChannelOccupied: noop,
    sendChannelVacated: noop,
    sendMemberAdded: noop,
    sendMemberRemoved: noop
  },
  metricsManager: { markWsMessageReceived: noop, markDisconnection: noop }
};
engine.adapter = new LocalAdapter(engine);
engine.appManager = new Directory(engine);
const handler = new WsHandler(engine);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
const usage = new Map();
const windows = new Map();
const channelOk = value =>
  typeof value === "string" && /^[a-zA-Z0-9_=@,.;-]{1,164}$/.test(value) && !/^(private-|presence-)?cache-/.test(value);
function counters(id) {
  // A full ledger must never make the heartbeat exceed the core request limit.
  if (!usage.has(id) && usage.size >= 1000) throw Error("capacity");
  if (!usage.has(id))
    usage.set(id, {
      id,
      connected: 0,
      events: 0,
      deliveries: 0,
      inBytes: 0,
      outBytes: 0,
      rejections: 0,
      signature: 0,
      quota: 0,
      invalid: 0,
      unavailable: 0
    });
  return usage.get(id);
}
function allow(key, limit, n = 1) {
  const now = Math.floor(Date.now() / 1000);
  let row = windows.get(key);
  if (!row || row.now !== now) windows.set(key, (row = { now, count: 0 }));
  row.count += n;
  return row.count <= limit;
}
function authorized(req, url, body, app) {
  const query = Object.fromEntries(url.searchParams);
  if (
    url.searchParams.size !== Object.keys(query).length ||
    query.auth_key !== app.key ||
    query.auth_version !== "1.0" ||
    !/^\d{10}$/.test(query.auth_timestamp) ||
    Math.abs(Date.now() / 1000 - Number(query.auth_timestamp)) > 300 ||
    !/^[a-f0-9]{64}$/.test(query.auth_signature)
  )
    return false;
  const token = app.signingTokenFromRequest({ method: req.method, url: url.pathname, query, rawBody: body });
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(query.auth_signature));
}

const server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
  let stat;
  function reply(code, out = {}) {
    if (code >= 400 && stat) {
      stat.rejections++;
      stat[code === 401 ? "signature" : code === 429 ? "quota" : code >= 500 ? "unavailable" : "invalid"]++;
    }
    const body = JSON.stringify(out);
    if (stat) stat.outBytes += Buffer.byteLength(body);
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(body);
  }
  try {
    const url = new URL(req.url, "http://local");
    if (req.url === "/ready") return reply(Date.now() - lastSync < 4000 ? 200 : 503);
    const path = url.pathname.match(/^\/apps\/(\d{12,18})\/(events|channels)$/);
    if (!path || req.method !== (path[2] === "events" ? "POST" : "GET")) return reply(404);
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 32768) return reply(413);
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    const app = await engine.appManager.findById(path[1]);
    if (!app) return reply(401);
    stat = counters(app.externalId);
    stat.inBytes += bytes;
    if (!authorized(req, url, body, app)) return reply(401);
    if (path[2] === "channels") {
      if (!allow("read" + stat.id, app.maxReadRequestsPerSecond)) return reply(429);
      const space = engine.adapter.getNamespace(app.id);
      return reply(200, {
        channels: Object.fromEntries([...space.channels].map(([name, set]) => [name, { subscription_count: set.size }]))
      });
    }
    let event;
    try {
      event = JSON.parse(body);
    } catch {
      return reply(400);
    }
    if (
      !event ||
      typeof event.name !== "string" ||
      !/^[a-zA-Z0-9_=:.-]{1,128}$/.test(event.name) ||
      /^pusher(_internal)?:/.test(event.name) ||
      typeof event.data !== "string" ||
      (event.socket_id !== undefined && !/^\d+\.\d+$/.test(event.socket_id))
    )
      return reply(400);
    const names = event.channels ?? [event.channel];
    if (!Array.isArray(names) || !names.length || names.length > app.maxEventChannelsAtOnce || !names.every(channelOk))
      return reply(400);
    if (Buffer.byteLength(event.data) > app.maxEventPayloadInKb * 1024) return reply(413);
    if (!allow("send" + stat.id, app.maxBackendEventsPerSecond, names.length)) return reply(429);
    for (const channel of names) {
      engine.adapter.send(
        app.id,
        channel,
        JSON.stringify({ event: event.name, channel, data: event.data }),
        event.socket_id
      );
    }
    stat.events++;
    stat.deliveries += names.length;
    return reply(200);
  } catch {
    return reply(503);
  }
});
function open(client, app) {
  const stat = counters(app.externalId);
  stat.connected++;
  const ws = {
    id: crypto.randomInt(100000000, 999999999) + "." + crypto.randomInt(100000000, 999999999),
    app,
    subscribedChannels: new Set(),
    presence: new Map(),
    end: code => client.close(code),
    sendJson(data) {
      if (client.readyState !== 1) return;
      if (client.bufferedAmount > 524288) return client.terminate();
      const value = JSON.stringify(data);
      stat.outBytes += Buffer.byteLength(value);
      client.send(value);
    }
  };
  client.revisionId = app.id;
  client.alive = true;
  client.on("pong", () => {
    client.alive = true;
  });
  client.on("error", () => client.terminate());
  client.on("close", () => {
    stat.connected--;
    handler.evictSocketFromMemory(ws).then(() => {
      if (!engine.adapter.getNamespace(app.id).sockets.size) engine.adapter.clearNamespace(app.id);
    });
  });
  engine.adapter.addSocket(app.id, ws);
  ws.sendJson({
    event: "pusher:connection_established",
    data: JSON.stringify({ socket_id: ws.id, activity_timeout: 30 })
  });
  client.on("message", (raw, binary) => {
    stat.inBytes += raw.length;
    if (binary || !allow("frame" + ws.id, 40)) return client.close(1008);
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return client.close(1007);
    }
    if (msg?.event === "pusher:ping") return handler.handlePong(ws);
    if (!["pusher:subscribe", "pusher:unsubscribe"].includes(msg?.event)) return;
    const channel = msg.data?.channel;
    if (!channelOk(channel)) return client.close(1008);
    if (msg.event === "pusher:subscribe") {
      if (ws.subscribedChannels.has(channel)) return;
      if (ws.subscribedChannels.size >= 50) return client.close(1008);
      if (channel.startsWith("presence-")) {
        try {
          const data = JSON.parse(msg.data.channel_data);
          if (!["number", "string"].includes(typeof data.user_id) || !String(data.user_id).length) throw Error();
        } catch {
          return client.close(1008);
        }
      }
    } else if (!ws.subscribedChannels.has(channel)) return;
    if (channel.startsWith("private-") || channel.startsWith("presence-")) {
      if (msg.event === "pusher:subscribe" && (typeof msg.data.auth !== "string" || msg.data.auth.length > 180))
        return client.close(1008);
    }
    handler.onMessage(ws, msg, false);
  });
}
server.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  const reject = code => socket.end("HTTP/1.1 " + code + " Rejected\r\nConnection: close\r\n\r\n");
  try {
    const match = req.url.match(/^\/app\/([A-Za-z0-9_-]{20,64})(?:\?|$)/);
    if (!match || wss.clients.size >= 500) return reject(403);
    const app = await engine.appManager.findByKey(match[1]);
    if (!app || (app.origins.length && !app.origins.includes(req.headers.origin))) return reject(403);
    const stat = counters(app.externalId);
    if (!(await engine.appManager.valid(app.id))) return reject(403);
    if (wss.clients.size >= 500 || stat.connected >= app.maxConnections) {
      stat.rejections++;
      stat.quota++;
      return reject(429);
    }
    if (!socket.destroyed) wss.handleUpgrade(req, socket, head, client => open(client, app));
  } catch {
    reject(503);
  }
});
let lastSync = 0,
  syncing = false;
let previousCpu = process.cpuUsage(),
  previousTime = Date.now();
function info() {
  const now = Date.now(),
    value = process.cpuUsage(),
    elapsed = Math.max(1, now - previousTime);
  const cpu = Math.max(
    0,
    Math.round((value.user + value.system - previousCpu.user - previousCpu.system) / (elapsed * 10))
  );
  previousCpu = value;
  previousTime = now;
  return { version: "1.6.1", rss: process.memoryUsage.rss(), cpu };
}
async function heartbeat() {
  if (syncing) return;
  syncing = true;
  const sockets = [...wss.clients];
  try {
    const active = [...new Set(sockets.map(c => c.revisionId))];
    const result = await engine.appManager.sync([...usage.values()], active, info());
    const valid = new Set(result.active);
    for (const c of sockets) if (!valid.has(c.revisionId)) c.terminate();
    lastSync = Date.now();
  } catch {
    if (Date.now() - lastSync > 3000) for (const c of wss.clients) c.terminate();
  } finally {
    for (const [key, row] of windows) if (row.now < Math.floor(Date.now() / 1000)) windows.delete(key);
    syncing = false;
  }
}
setInterval(heartbeat, 1000);
setInterval(() => {
  for (const c of wss.clients) {
    if (!c.alive) c.terminate();
    else {
      c.alive = false;
      c.ping();
    }
  }
}, 25000);
server.listen(6001, "0.0.0.0", heartbeat);
