"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { connect } = mongoose;
const http = require("node:http");
const { AsyncLocalStorage } = require("node:async_hooks");
const createApp = require("../../app");
const cache = require("../../services/cache");
const policy = require("../../services/urlBlocklist");

async function main() {
  assert.match(process.env.URL_BLOCKLIST_TEST_MONGO || "", /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
  assert.match(process.env.REDIS_URL || "", /^redis:\/\/127\.0\.0\.1:\d+$/);
  await connect(process.env.URL_BLOCKLIST_TEST_MONGO, { monitorCommands: true, serverSelectionTimeoutMS: 5000 });
  globalThis.configs = Object.freeze({ setup_completed: true, analytics_enabled: true });
  let commands = 0;
  const requestScope = new AsyncLocalStorage();
  mongoose.connection.getClient().on("commandStarted", () => {
    if (requestScope.getStore()) commands++;
  });
  await cache.init();
  await policy.init();
  const app = createApp();
  const server = http.createServer((req, res) => requestScope.run(req, () => app(req, res)));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  process.send({ port: server.address().port });
  const handlers = {
    status: policy.status,
    publish: (action, body, id) => policy.publish({ user: { _id: "123456789012345678901234" }, body }, action, id),
    dashboard: policy.dashboard,
    pause: policy.stop,
    resume: policy.init,
    commands: () => commands,
    disconnectCache: cache.stop,
    reconnectCache: cache.init,
    async close() {
      await new Promise(resolve => server.close(resolve));
      await policy.stop();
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
