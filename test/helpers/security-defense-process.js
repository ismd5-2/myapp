"use strict";
// Only launched by the guarded disposable Mongo/Redis integration test.
const assert = require("node:assert/strict");
assert.match(
  process.env.SECURITY_DEFENSE_TEST_MONGO_URI || "",
  /^mongodb:\/\/127\.0\.0\.1:\d+\/security_defense_test$/
);
assert.match(process.env.DEFENSE_PROVIDER_FIXTURE || "", /^http:\/\/127\.0\.0\.1:\d+$/);
process.env.CACHE_DRIVER = "redis";
process.env.REALTIME_DRIVER = "memory";
const originalFetch = global.fetch;
global.fetch = (url, options) => {
  const target = new URL(url);
  assert.equal(target.origin, "https://api.cloudflare.com");
  return originalFetch(process.env.DEFENSE_PROVIDER_FIXTURE + target.pathname + target.search, options);
};
const mongoose = require("mongoose");
const defense = require("../../services/securityDefense");
const cf = require("../../services/cloudflareDefense");
const cache = require("../../services/cache");
const config = require("../../services/config");
async function request(ip) {
  let allowed = false;
  const res = {
    statusCode: 200,
    headers: {},
    get(key) {
      return this.headers[key];
    },
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(value) {
      this.statusCode = value;
      return this;
    },
    apiError(value) {
      this.statusCode = value;
      return this;
    },
    type() {
      return this;
    },
    send() {
      return this;
    },
    once() {}
  };
  const req = { ip, id: require("node:crypto").randomUUID(), lang: "en", path: "/fixture", get: () => "" };
  await defense.enforceQuarantine(req, res, () =>
    defense.middleware(req, res, () => {
      allowed = true;
    })
  );
  return { allowed, status: res.statusCode };
}
(async () => {
  await mongoose.connect(process.env.SECURITY_DEFENSE_TEST_MONGO_URI);
  await config.load();
  await cache.init();
  await defense.init();
  process.send({ ready: true });
  process.on("message", async message => {
    try {
      let result;
      if (message.method === "quarantine") result = await defense.quarantine(...message.args);
      else if (message.method === "release") result = await defense.release(...message.args);
      else if (message.method === "request") result = await request(...message.args);
      else if (message.method === "snapshot") result = defense.snapshot();
      else if (message.method === "pausePeriodic") result = await defense.stop();
      else if (message.method === "resumePeriodic") result = await defense.init();
      else if (message.method === "cacheStop") result = await cache.stop();
      else if (message.method === "cacheStart") result = await cache.init();
      else if (message.method === "underAttack") result = await cf.setUnderAttack(...message.args);
      else if (message.method === "noteThreat") result = await cf.noteThreat();
      else if (message.method === "cfUpdate") result = await cf.update(...message.args);
      else if (message.method === "stop") {
        await defense.stop();
        await cache.stop();
        await mongoose.disconnect();
        process.send({ id: message.id, result: true }, () => process.exit(0));
        return;
      } else throw Error("unknown_fixture_command");
      process.send({ id: message.id, result });
    } catch (error) {
      process.send({
        id: message.id,
        error: { statusCode: error.statusCode, key: error.i18nKey, message: error.message }
      });
    }
  });
})().catch(error => {
  process.send({ fatal: error.name + ":" + error.code });
  process.exit(1);
});
