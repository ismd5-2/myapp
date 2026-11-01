const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const User = require("../../models/User");
const middleware = require("../../middleware");
const services = require("../../services");
const permissions = require("../../services/adminPermissions");
const oid = n => n.toString(16).padStart(24, "0");

test("API2 Core Users: cursor, safe field selection, prefix filter, auth and existing page contract", async () => {
  const saved = {
    find: User.find,
    count: User.countDocuments,
    auth: middleware.apiKeyAuth,
    observe: services.apiManagement.observe,
    limiter: services.apiManagement.limiter,
    grant: permissions.can
  };
  let server;
  const calls = [];
  const data = Array.from({ length: 26 }, (_, i) => ({
    _id: oid(i + 1),
    name: "User" + i,
    username: "person" + i,
    email: "person" + i + "@example.invalid",
    passwordHash: "secret",
    role: "user",
    status: "active",
    active: true
  }));
  try {
    User.find = filter => {
      const call = { filter, fields: null, sort: 1, skipped: 0, limit: 0 };
      calls.push(call);
      return {
        select(fields) {
          call.fields = fields;
          return this;
        },
        sort(sort) {
          call.sort = sort._id;
          return this;
        },
        skip(n) {
          call.skipped = n;
          return this;
        },
        limit(n) {
          call.limit = n;
          return this;
        },
        async lean() {
          return data
            .filter(item => !filter._id || (filter._id.$lt ? item._id < filter._id.$lt : item._id > filter._id.$gt))
            .filter(
              item =>
                !filter.$or ||
                filter.$or.some(part => {
                  const [field, pattern] = Object.entries(part)[0];
                  return new RegExp(pattern.$regex, "i").test(item[field]);
                })
            )
            .sort((a, b) => call.sort * a._id.localeCompare(b._id))
            .slice(call.skipped, call.skipped + call.limit)
            .map(item => ({
              _id: item._id,
              ...Object.fromEntries(call.fields.split(" ").map(field => [field, item[field]]))
            }));
        }
      };
    };
    let counts = 0;
    User.countDocuments = async () => {
      counts++;
      return 26;
    };
    middleware.apiKeyAuth = (req, res, next) => {
      if (req.get("X-Test-Key") !== "valid") return res.apiError(401, "api_key.required");
      req.user = { _id: oid(1) };
      req.apiKeyScopes = ["users.read"];
      return next();
    };
    services.apiManagement.observe = (_req, _res, next) => next();
    services.apiManagement.limiter = (_req, _res, next) => next();
    let grant = true;
    permissions.can = () => grant;
    const app = express();
    app.use((_req, res, next) => {
      res.apiSuccess = data => res.status(200).json({ status: true, code: 200, data });
      res.apiError = (code, message) => res.status(code).json({ status: false, code, message });
      next();
    });
    app.use("/api/core", require("../../routers/coreApi"));
    app.use((error, _req, res, _next) => res.apiError(error.statusCode || 500, error.i18nKey));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const url = "http://127.0.0.1:" + server.address().port + "/api/core/v1/users";
    const call = async suffix => {
      const reply = await fetch(url + suffix, { headers: { "X-Test-Key": "valid" } });
      return { status: reply.status, body: await reply.json() };
    };
    assert.equal((await fetch(url)).status, 401);
    grant = false;
    assert.equal((await call("?limit=10")).status, 403);
    grant = true;

    const legacy = await call("");
    assert.equal(legacy.status, 200);
    assert.deepEqual(Object.keys(legacy.body.data), ["page", "limit", "total", "items"]);
    assert.equal(legacy.body.data.limit, 25);
    const first = await call("?mode=cursor&limit=10&sort=newest&fields=name,email");
    assert.equal(first.status, 200);
    assert.equal(first.body.data.items.length, 10);
    assert.equal(first.body.data.hasMore, true);
    assert.ok(first.body.data.items.every(item => Object.keys(item).sort().join(",") === "_id,email,name"));
    assert.equal(calls.at(-1).fields, "name email");
    const beforeCounts = counts;
    const light = await call("?mode=cursor&limit=10&includeTotal=false");
    assert.equal(light.status, 200);
    assert.equal("total" in light.body.data, false);
    assert.equal(light.body.data.hasMore, true);
    assert.equal(counts, beforeCounts, "cursor without totals must not run countDocuments");
    assert.equal((await call("?includeTotal=false")).status, 400);
    assert.equal((await call("?mode=cursor&includeTotal=no")).status, 400);
    const second = await call(
      "?mode=cursor&limit=10&sort=newest&fields=name,email&cursor=" + first.body.data.nextCursor
    );
    assert.equal(second.status, 200);
    assert.equal(second.body.data.items.length, 10);
    assert.equal(new Set([...first.body.data.items, ...second.body.data.items].map(x => x._id)).size, 20);

    const q = await call("?q=person2");
    assert.equal(q.status, 200);
    assert.equal(calls.at(-1).filter.$or[0].name.$regex, "^person2");
    const escaped = await call("?q=%5E%2E%2A");
    assert.equal(escaped.status, 200);
    assert.equal(calls.at(-1).filter.$or[0].name.$regex, "^\\^\\.\\*");
    for (const suffix of [
      "?fields=passwordHash",
      "?fields=name,name",
      "?fields=%24where",
      "?sort=%24where",
      "?cursor=bad",
      "?mode=cursor&page=3"
    ])
      assert.equal((await call(suffix)).status, 400, suffix);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    User.find = saved.find;
    User.countDocuments = saved.count;
    middleware.apiKeyAuth = saved.auth;
    services.apiManagement.observe = saved.observe;
    services.apiManagement.limiter = saved.limiter;
    permissions.can = saved.grant;
  }
});
