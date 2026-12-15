const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const lifecycle = require("../../services/nodeLifecycle");
test("explicit proxy trust rejects spoofed chain entries and retains HTTPS semantics", async () => {
  const app = express();
  app.set("trust proxy", lifecycle.trustProxy("loopback"));
  app.get("/", (req, res) => res.json({ ip: req.ip, secure: req.secure }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const r = await fetch("http://127.0.0.1:" + server.address().port, {
      headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.10", "x-forwarded-proto": "https" }
    });
    assert.deepEqual(await r.json(), { ip: "203.0.113.10", secure: true });
    app.set("trust proxy", lifecycle.trustProxy("false"));
    const direct = await fetch("http://127.0.0.1:" + server.address().port, {
      headers: { "x-forwarded-for": "198.51.100.99", "x-forwarded-proto": "https" }
    });
    assert.deepEqual(await direct.json(), { ip: "127.0.0.1", secure: false });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
test("drain ends NotifyVN streams, rejects late subscriptions and still waits for ordinary HTTP", async t => {
  const notify = require("../../services/notifyVn");
  const { promise, resolve } = Promise.withResolvers();
  t.mock.method(require("../../services/auth"), "authenticateApiKey", () => promise);
  const app = express();
  app.use(lifecycle.middleware);
  const pending = Promise.withResolvers();
  const ordinary = Promise.withResolvers();
  const subscribe = (req, res) => {
    req.user = { _id: "subscriber" };
    notify.events(req, res);
  };
  app.get("/events", subscribe);
  app.get("/late", (req, res) => pending.resolve(() => subscribe(req, res)));
  app.get("/ordinary", (req, res) => ordinary.resolve(() => res.end("done")));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    resolve(null);
    notify.close();
    server.closeAllConnections();
    server.close();
  });
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const get = path => fetch(url + path, { signal: AbortSignal.timeout(8000) });
  const events = await get("/events");
  assert.match(events.headers.get("content-type"), /text\/event-stream/);
  const late = get("/late");
  const other = get("/ordinary");
  const [resume, finish] = await Promise.all([pending.promise, ordinary.promise]);
  assert.equal(lifecycle.active(), 3);
  lifecycle.beginDrain();
  assert.equal(await events.text(), "");
  assert.equal(lifecycle.active(), 2);
  resume();
  const rejected = await late;
  assert.equal(rejected.status, 503);
  assert.equal(rejected.headers.get("retry-after"), "2");
  assert.equal((await rejected.json()).error.code, "node_draining");
  assert.equal(lifecycle.active(), 1);
  finish();
  assert.equal(await (await other).text(), "done");
  assert.equal(lifecycle.active(), 0);
});
test("drain blocks new application requests but keeps liveness/readiness readable", () => {
  assert.equal(lifecycle.trustProxy(""), 1);
  assert.deepEqual(lifecycle.trustProxy("127.0.0.1/32,172.30.88.1/32"), ["127.0.0.1/32", "172.30.88.1/32"]);
  lifecycle.beginDrain();
  let code, body, retry;
  const response = {
    set(k, v) {
      retry = [k, v];
    },
    status(c) {
      code = c;
      return this;
    },
    json(b) {
      body = b;
    }
  };
  lifecycle.middleware({ path: "/api/admin/core/storage" }, response, () => assert.fail("drained request passed"));
  assert.equal(code, 503);
  assert.equal(body.error.code, "node_draining");
  assert.deepEqual(retry, ["Retry-After", "2"]);
  let allowed = 0;
  for (const path of ["/api/system/ready", "/api/system/health"])
    lifecycle.middleware({ path }, response, () => allowed++);
  assert.equal(allowed, 2);
  assert.equal(require("../../services/health").ready().checks.node, "draining");
});
test("managed fleet readiness withdraws nodes when the shared Redis bridge is degraded", t => {
  const health = require("../../services/health"),
    cluster = require("../../services/realtimeCluster");
  const previous = process.env.VPS_NODE_ID;
  process.env.VPS_NODE_ID = "a".repeat(24);
  t.after(() => {
    if (previous === undefined) delete process.env.VPS_NODE_ID;
    else process.env.VPS_NODE_ID = previous;
  });
  t.mock.method(cluster, "stats", () => ({ status: "degraded" }));
  assert.equal(health.ready().ready, false);
  assert.equal(health.ready().checks.realtime, "down");
  t.mock.method(cluster, "stats", () => ({ status: "up" }));
  assert.equal(health.ready().checks.realtime, "up");
});
