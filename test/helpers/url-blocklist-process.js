"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { connect } = mongoose;
const http = require("node:http");
const { AsyncLocalStorage } = require("node:async_hooks");
const createApp = require("../../app");
const cache = require("../../services/cache");
const policy = require("../../services/urlBlocklist");
const defense = require("../../services/securityDefense");

async function main() {
  assert.match(process.env.URL_BLOCKLIST_TEST_MONGO || "", /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
  assert.match(process.env.REDIS_URL || "", /^redis:\/\/127\.0\.0\.1:\d+$/);
  await connect(process.env.URL_BLOCKLIST_TEST_MONGO, { monitorCommands: true, serverSelectionTimeoutMS: 5000 });
  globalThis.configs = Object.freeze({ setup_completed: true, analytics_enabled: true });
  let commands = 0;
  let snapshotReads = 0;
  const requestScope = new AsyncLocalStorage();
  const snapshotCollection = require("../../models/UrlBlocklistSnapshot").collection.name;
  mongoose.connection.getClient().on("commandStarted", event => {
    if (requestScope.getStore()) commands++;
    if (event.commandName === "find" && event.command.find === snapshotCollection) snapshotReads++;
  });
  await cache.init();
  await policy.init();
  await defense.init();
  const app = createApp();
  const server = http.createServer((req, res) => requestScope.run(req, () => app(req, res)));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  process.send({ port: server.address().port });
  const actorId = "123456789012345678901234";
  const user = {
    _id: new mongoose.Types.ObjectId(actorId),
    role: "admin",
    status: "active",
    username: "fixture_actor",
    email: "actor@example.test"
  };
  const reviewer = {
    ...user,
    _id: new mongoose.Types.ObjectId("123456789012345678901235"),
    username: "fixture_reviewer",
    email: "reviewer@example.test"
  };
  const jobs = require("../../services/jobQueue");
  const handlers = {
    async configure(body) {
      await mongoose.connection.db
        .collection("users")
        .updateOne({ _id: user._id }, { $setOnInsert: user }, { upsert: true });
      return policy.configureAutomation({ user, body });
    },
    async heartbeat(id, capability = policy.status().capability) {
      process.env.URL_BLOCKLIST_V2_POLICY = "true";
      process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS = "fixture-a,fixture-b";
      await require("../../models/ManagementNode").updateOne(
        { _id: id },
        { $set: { nodeId: id, role: "web", lastSeenAt: new Date(), urlBlocklist: { ...policy.status(), capability } } },
        { upsert: true }
      );
    },
    async reviewDecision(id, revision, decision, reader = false) {
      await mongoose.connection.db
        .collection("users")
        .updateOne({ _id: reviewer._id }, { $setOnInsert: reviewer }, { upsert: true });
      return policy.reviewSignal({ user: reader ? { role: "user" } : reviewer, body: { revision, decision } }, id);
    },
    async setActorStatus(status) {
      await mongoose.connection.db.collection("users").updateOne({ _id: user._id }, { $set: { status } });
    },
    setEdgeExpiry(enabled) {
      process.env.URL_BLOCKLIST_V2_EDGE_EXPIRY = String(enabled);
    },
    reviews: policy.listSignalReviews,
    async enableFixtures() {
      const nginx = require("../../services/urlBlocklistNginx");
      const mgr = require("../../services/nginxManager");
      const edge = require("../../services/urlBlocklistEdge");
      const cf = require("../../services/urlBlocklistCloudflare");
      const zone = "1".repeat(32);
      const Delivery = require("../../models/UrlBlocklistDelivery");
      mgr.target = async () => ({ id: "primary" });
      nginx.inspectTarget = async () => ({});
      edge.inspect = async () => ({ proxied: true, quota: 5, zone, skipRules: 0 });
      function write(layer, host, target, snapshot) {
        const paths = snapshot.rules
          .filter(rule => rule.host === host && rule.layers.includes(layer))
          .map(rule => rule.path);
        const _id = layer === "nginx" ? "nginx:" + target + ":" + host : "cloudflare:" + host;
        return Delivery.findOneAndUpdate(
          { _id },
          {
            $set: {
              layer,
              site: host,
              target,
              desired: snapshot._id,
              verified: snapshot._id,
              state: "configured",
              observed: { hasRules: paths.length > 0, paths }
            }
          },
          { upsert: true, returnDocument: "after" }
        ).lean();
      }
      nginx.sync = (_req, host, target, snapshot) => write("nginx", host, target, snapshot);
      cf.observe = (host, snapshot) => write("cloudflare", host, zone, snapshot);
      cf.hasEvidence = async () => true;
      await jobs.init();
    },
    status: policy.status,
    reconcile: policy.reconcile,
    counter: defense.sensitiveCounterStatus,
    async allowlist(ips) {
      globalThis.configs = Object.freeze({ ...globalThis.configs, security_defense_allowlist: ips });
    },
    publish: (action, body, id) => policy.publish({ user, body }, action, id),
    importRules: (body, commit) => policy.importRules({ user, body }, commit),
    dashboard: policy.dashboard,
    pause: policy.stop,
    resume: policy.init,
    commands: () => commands,
    snapshotReads: () => snapshotReads,
    disconnectCache: cache.stop,
    reconnectCache: cache.init,
    async close() {
      await new Promise(resolve => server.close(resolve));
      await policy.stop();
      jobs.stop();
      await jobs.drain();
      await defense.stop();
      await cache.stop();
      await mongoose.disconnect();
      await require("../../instrumentation").shutdown();
    }
  };
  process.on("message", async ({ id, name, args }) => {
    try {
      const result = await handlers[name](...args);
      process.send({ id, result }, () => {
        if (name === "close") process.exit(0);
      });
    } catch (error) {
      process.send({ id, error: error.i18nKey || error.message });
    }
  });
}
main().catch(error => {
  process.send({ error: error.message });
  process.exitCode = 1;
});
