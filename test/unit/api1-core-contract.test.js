const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const contract = require("../../services/apiContract");
const AppError = require("../../services/appError");

test("API1 accepts bounded page/limit and preserves defaults", () => {
  assert.deepEqual(contract.pageLimit(), { page: 1, limit: 25 });
  assert.deepEqual(contract.pageLimit({ page: "2", limit: "100" }), { page: 2, limit: 100 });
  assert.deepEqual(contract.pageLimit({ page: 1, limit: 10 }), { page: 1, limit: 10 });
  assert.deepEqual(contract.pageLimit({ page: "100000", limit: "1" }), { page: 100000, limit: 1 });
  for (const query of [
    { page: "0" },
    { page: "1.2" },
    { page: "100001" },
    { page: ["1", "2"] },
    { page: "1e4" },
    { limit: "0" },
    { limit: "-2" },
    { limit: "101" },
    { limit: "abc" },
    { limit: { value: "1" } }
  ]) {
    assert.throws(
      () => contract.pageLimit(query),
      error => error instanceof AppError && error.statusCode === 400 && error.i18nKey === "errors.validation",
      JSON.stringify(query)
    );
  }
});

test("API1 Core users contract matches OpenAPI, scopes and HTTP responses", async () => {
  const middleware = require("../../middleware");
  const services = require("../../services");
  const permissions = require("../../services/adminPermissions");
  const User = require("../../models/User");
  const saved = {
    apiKeyAuth: middleware.apiKeyAuth,
    observe: services.apiManagement.observe,
    limiter: services.apiManagement.limiter,
    can: permissions.can,
    countDocuments: User.countDocuments,
    find: User.find
  };
  const queried = [];
  let authorized = true;
  let server;
  try {
    middleware.apiKeyAuth = (req, res, next) => {
      if (req.get("X-Test-Key") !== "valid") return res.apiError(401, "api_key.required");
      req.user = { _id: "owner" };
      req.apiKeyScopes = ["users.read"];
      next();
    };
    services.apiManagement.observe = (_req, _res, next) => next();
    services.apiManagement.limiter = (_req, _res, next) => next();
    permissions.can = () => authorized;
    User.countDocuments = async () => 2;
    User.find = () => ({
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip(value) {
        queried.push(["skip", value]);
        return this;
      },
      limit(value) {
        queried.push(["limit", value]);
        return this;
      },
      async lean() {
        return [{ name: "Example" }];
      }
    });

    const app = express();
    app.use((_req, res, next) => {
      res.apiSuccess = data => res.status(200).json({ status: true, code: 200, message: "OK", data });
      res.apiError = (code, message) => res.status(code).json({ status: false, code, message, data: null });
      next();
    });
    app.use("/api/core", require("../../routers/coreApi"));
    app.use((error, _req, res, _next) => res.apiError(error.statusCode || 500, error.i18nKey || "errors.internal"));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port + "/api/core";
    const specResponse = await fetch(base + "/openapi.json");
    assert.equal(specResponse.status, 200);
    const spec = await specResponse.json();
    assert.deepEqual(spec.servers, [{ url: "/api/core/v1" }]);
    const users = spec.paths["/users"].get;
    assert.equal(users["x-required-scope"], "users.read");
    assert.deepEqual(
      users.parameters
        .slice(0, 2)
        .map(item => [item.name, item.schema.minimum, item.schema.maximum, item.schema.default]),
      [
        ["page", 1, 100000, 1],
        ["limit", 1, 100, 25]
      ]
    );
    assert.ok(users.responses["400"]);

    const noKey = await fetch(base + "/v1/users");
    assert.equal(noKey.status, 401);
    authorized = false;
    const noGrant = await fetch(base + "/v1/users", { headers: { "X-Test-Key": "valid" } });
    assert.equal(noGrant.status, 403);
    authorized = true;

    const valid = await fetch(base + "/v1/users?page=2&limit=10", { headers: { "X-Test-Key": "valid" } });
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.data.page, 2);
    assert.equal(body.data.limit, 10);
    assert.equal(body.data.total, 2);
    assert.deepEqual(queried, [
      ["skip", 10],
      ["limit", 10]
    ]);
    assert.equal((await fetch(base + "/v1/users?limit=101", { headers: { "X-Test-Key": "valid" } })).status, 400);
    assert.equal((await fetch(base + "/v1/users?page=bad", { headers: { "X-Test-Key": "valid" } })).status, 400);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    middleware.apiKeyAuth = saved.apiKeyAuth;
    services.apiManagement.observe = saved.observe;
    services.apiManagement.limiter = saved.limiter;
    permissions.can = saved.can;
    User.countDocuments = saved.countDocuments;
    User.find = saved.find;
  }
});
