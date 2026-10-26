"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const express = require("express");
test("actual editor router protects mixed-case Express paths and local vendor assets", async () => {
  const filename = path.resolve(__dirname, "../../routers/codeEditor.js");
  const realRequire = createRequire(filename);
  const actors = {
    monitor: { role: "user", permissions: { admin: ["system.read", "system.write", "layout.read"] } },
    source: { role: "user", permissions: { admin: ["layout.code"] } }
  };
  // Only credential lookup and rate storage are fixture boundaries. Run the real
  // Permission Engine, Admin middleware, editor router and Express path matcher.
  const load = name => {
    if (name === "../middleware/auth")
      return (req, res, next) => {
        req.user = actors[req.get("x-test-actor")];
        if (!req.user) return res.apiError(401, "errors.unauthorized");
        next();
      };
    if (name === "../middleware/rateLimit") return () => (_req, _res, next) => next();
    return realRequire(name);
  };
  load.resolve = realRequire.resolve;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { require: load, module, __dirname: path.dirname(filename) },
    { filename }
  );
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.apiError = (status, key) => res.status(status).json({ error: key });
    res.apiSuccess = data => res.json({ data });
    next();
  });
  app.use("/api/admin/code-editor", module.exports);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    for (const prefix of ["/api/admin/code-editor", "/API/ADMIN/CODE-EDITOR"]) {
      for (const actor of ["", "monitor"]) {
        for (const suffix of ["/vendor/vs/loader.js", "/file?path=server.js"]) {
          const result = await fetch(base + prefix + suffix, { headers: { "x-test-actor": actor } });
          assert.equal(result.status, actor ? 403 : 401);
        }
        const check = await fetch(base + prefix + "/check", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-test-actor": actor },
          body: JSON.stringify({ path: "x.js", content: "const x = 1;" })
        });
        assert.equal(check.status, actor ? 403 : 401);
      }
      const allowed = await fetch(base + prefix + "/vendor/vs/loader.js", { headers: { "x-test-actor": "source" } });
      assert.equal(allowed.status, 200);
      assert.match(await allowed.text(), /Microsoft/);
    }
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("batch publish needs both grants, recent auth and a persisted audit intent before submission", async () => {
  const filename = path.resolve(__dirname, "../../routers/codeEditor.js"),
    realRequire = createRequire(filename);
  const actors = {
    source: { _id: "a".repeat(24), role: "user", permissions: { admin: ["layout.code"] } },
    release: { _id: "b".repeat(24), role: "user", permissions: { admin: ["layout.code", "updates.write"] } }
  };
  const submissions = [],
    intents = [];
  const load = name => {
    if (name === "../middleware/auth")
      return (req, res, next) => {
        req.user = actors[req.get("x-test-actor")];
        next();
      };
    if (name === "../middleware/rateLimit") return () => (_req, _res, next) => next();
    if (name === "../middleware/recentAuth")
      return (req, res, next) =>
        req.get("x-recent") === "yes" ? next() : res.apiError(403, "auth.reauthentication_required");
    if (name === "../services/audit")
      return {
        record: async (req, intent) => {
          intents.push(intent);
          return req.get("x-audit") !== "fail";
        }
      };
    if (name === "../services/codeEditorPublish")
      return {
        publish: async (owner, revision) => {
          submissions.push({ owner, revision });
          return { status: "queued" };
        }
      };
    return realRequire(name);
  };
  load.resolve = realRequire.resolve;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { require: load, module, __dirname: path.dirname(filename) },
    { filename }
  );
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.apiError = (status, key) => res.status(status).json({ error: key });
    res.apiSuccess = data => res.json({ data });
    next();
  });
  app.use("/api/admin/code-editor", module.exports);
  app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/API/ADMIN/CODE-EDITOR/publish";
  const send = (actor, headers = {}) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-actor": actor, ...headers },
      body: JSON.stringify({ revision: "c".repeat(64) })
    });
  try {
    assert.equal((await send("source", { "x-recent": "yes" })).status, 403);
    assert.equal((await send("release")).status, 403);
    assert.equal(submissions.length, 0);
    assert.equal(intents.length, 0);
    assert.equal((await send("release", { "x-recent": "yes", "x-audit": "fail" })).status, 503);
    assert.equal(submissions.length, 0, "audit failure prevents any push");
    assert.equal((await send("release", { "x-recent": "yes" })).status, 200);
    assert.deepEqual(submissions, [{ owner: actors.release._id, revision: "c".repeat(64) }]);
    assert.equal(intents.at(-1).action, "code-editor.publish.requested");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
