"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const express = require("express");

test("sync, clear, resolve and batch routes honor owner, recent authentication and audit", async t => {
  t.mock.method(require("../../services/adminDeviceTrust"), "authorize", async () => true);
  const filename = path.resolve(__dirname, "../../routers/codeEditor.js");
  const realRequire = createRequire(filename);
  const id = "a".repeat(24);
  const calls = [],
    audits = [];
  const events = [];
  const load = name => {
    if (name === "../services/codeEditorPreview") return { changed: user => events.push(user._id) };
    if (name === "../middleware/auth")
      return (req, res, next) => {
        if (req.get("x-actor") !== "editor") return res.apiError(401, "auth");
        req.user = { _id: id, role: "user", permissions: { admin: ["layout.code"] } };
        req.adminActionContext = { device: "1".repeat(24) };
        next();
      };
    if (name === "../middleware/rateLimit") return () => (_req, _res, next) => next();
    if (name === "../middleware/recentAuth")
      return (req, res, next) => (req.get("x-recent") === "yes" ? next() : res.apiError(403, "recent"));
    if (name === "../services/audit")
      return {
        record: async (req, event) => {
          audits.push(event);
          return req.get("x-audit") !== "fail";
        }
      };
    if (name === "../services/codeEditor")
      return {
        saveSession: async (owner, device) => {
          calls.push({ type: "session-save", owner, device });
          return {};
        },
        restoreSession: async (owner, device) => {
          calls.push({ type: "session-restore", owner, device });
          return {};
        },
        previewReplacement: async (owner, input) => {
          calls.push({ type: "preview", owner });
          return { id: "plan", changed: false };
        },
        commitBatch: async (owner, key, undo) => {
          calls.push({ type: undo ? "undo" : "apply", owner });
          return { id: key, changed: true };
        },
        syncStatus: async owner => ({ count: 1, revision: "rev", conflicts: [], owner }),
        sync: async owner => {
          calls.push({ type: "sync", owner });
          return { updated: 1, conflicts: [] };
        },
        clearDraft: async (owner, input) => {
          calls.push({ type: "clear", owner, input });
          return { removed: 1 };
        },
        resolveSync: async (owner, input) => {
          calls.push({ type: "resolve", owner, input });
          return { choice: input.choice };
        }
      };
    return realRequire(name);
  };
  load.resolve = realRequire.resolve;
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    { require: load, module, AbortController, __dirname: path.dirname(filename) },
    { filename }
  );
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.apiError = (status, error) => res.status(status).json({ error });
    res.apiSuccess = data => res.json({ data });
    next();
  });
  app.use("/api/admin/code-editor", module.exports);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(
    () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
      })
  );
  const url = "http://127.0.0.1:" + server.address().port + "/api/admin/code-editor";
  assert.equal((await fetch(url + "/sync-status")).status, 401);
  assert.equal((await fetch(url + "/sync-status", { headers: { "x-actor": "editor" } })).status, 200);
  for (const action of [
    "sync",
    "clearDraft",
    "resolveSync",
    "batch/preview",
    "batch/apply",
    "batch/undo",
    "session/save",
    "session/restore"
  ]) {
    const send = async headers =>
      fetch(url + "/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-actor": "editor", ...headers },
        body: JSON.stringify({
          id: "plan",
          device: "spoofed",
          replacement: "private-replacement",
          path: "a.js",
          choice: "keep",
          revision: "rev",
          confirm: "DELETE"
        })
      });
    assert.equal((await send({})).status, 403);
    assert.equal((await send({ "x-recent": "yes", "x-audit": "fail" })).status, 503);
    assert.equal((await send({ "x-recent": "yes" })).status, 200);
  }
  assert.deepEqual(
    calls.map(call => call.type),
    ["sync", "clear", "resolve", "preview", "apply", "undo", "session-save", "session-restore"]
  );
  assert.ok(calls.slice(-2).every(call => call.device === "1".repeat(24)));
  assert.deepEqual(events, [id, id, id, id, id]);
  assert.ok(!JSON.stringify(audits).includes("private-replacement"));
  assert.ok(calls.every(call => call.owner === id));
  assert.ok(audits.every(event => event.action.startsWith("code-editor.")));
});
