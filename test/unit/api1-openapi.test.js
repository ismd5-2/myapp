const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const middleware = require("../../middleware");
const services = require("../../services");

test("API1 OpenAPI contains current scopes, bounded queries, schemas, and correct key policy", async () => {
  const original = {
    apiKeyAuth: middleware.apiKeyAuth,
    observe: services.apiManagement.observe,
    limiter: services.apiManagement.limiter
  };
  let server;
  try {
    middleware.apiKeyAuth = (_req, _res, next) => next();
    services.apiManagement.observe = (_req, _res, next) => next();
    services.apiManagement.limiter = (_req, _res, next) => next();
    const app = express();
    app.use("/api/core", require("../../routers/coreApi"));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/core/openapi.json");
    assert.equal(response.status, 200);
    const spec = await response.json();
    assert.equal(spec.openapi, "3.0.3");
    assert.equal(spec.components.securitySchemes.ApiKey.in, "header");
    assert.equal(spec.components.securitySchemes.ApiKey.name, "X-API-Key");
    assert.deepEqual(spec.security, [{ ApiKey: [] }]);
    assert.equal(spec.paths["/users"].get["x-required-scope"], "users.read");
    assert.equal(spec.paths["/users"].get["x-required-grant"], "users.read");
    assert.equal(spec.paths["/health"].get["x-required-grant"], "system.read");
    assert.equal(spec.paths["/backups"].get["x-required-grant"], "backups.read");
    assert.ok(spec.paths["/users"].get.responses["200"].content["application/json"]);
    assert.equal(spec.components.schemas.ErrorEnvelope.properties.status.enum[0], false);
    assert.equal(spec.components.schemas.UsersPageEnvelope.allOf[1].properties.data.properties.limit.maximum, 100);
    assert.equal(
      spec.paths["/addons/ai-voice-studio/jobs"].post.responses["202"].description.includes("Accepted"),
      true
    );
    assert.equal(spec.paths["/addons/ai-voice-studio/jobs"].post["x-key-quota-exempt"], true);
    for (const methods of Object.values(spec.paths)) {
      for (const op of Object.values(methods)) {
        assert.ok(op["x-required-scope"]);
        for (const [status, reply] of Object.entries(op.responses)) {
          if (+status < 400) continue;
          assert.equal(reply.content["application/json"].schema.$ref, "#/components/schemas/ErrorEnvelope");
          if (status === "429") assert.ok(reply.headers["Retry-After"]);
        }
      }
    }
    assert.equal(
      spec.paths["/addons/ai-voice-studio/jobs"].post.responses[202].content["application/json"].schema.$ref,
      "#/components/schemas/AcceptedJobEnvelope"
    );
    assert.deepEqual(spec.components.schemas.AcceptedJobEnvelope.allOf[0].properties.code.enum, [202]);
    const send = spec.paths["/notifyvn"].post;
    assert.equal(send["x-required-scope"], "notifyvn.send");
    assert.equal(send.requestBody.content["application/json"].schema.additionalProperties, false);
    const events = spec.paths["/notifyvn/events"].get;
    assert.equal(events["x-required-scope"], "notifyvn.read");
    assert.ok(events.responses[200].content["text/event-stream"]);
    const notificationQuery = spec.paths["/notifications"].get.parameters.map(item => item.name);
    assert.ok(notificationQuery.includes("cursor") && notificationQuery.includes("category"));
    assert.ok(spec.components.schemas.UsersPageEnvelope.allOf[1].properties.data.properties.nextCursor);
    assert.ok(spec.paths["/users"].get.parameters.some(item => item.name === "includeTotal"));
    assert.equal(JSON.stringify(spec).includes("qit_"), false, "spec must never contain API key examples");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    Object.assign(middleware, { apiKeyAuth: original.apiKeyAuth });
    services.apiManagement.observe = original.observe;
    services.apiManagement.limiter = original.limiter;
  }
});
