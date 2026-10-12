const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const UserAddon = require("../../models/UserAddon");
const commerceAccess = require("../../services/commerceAccess");
const scopes = require("../../services/apiScopes");

const saved = {
  enforce: commerceAccess.enforce,
  get: manager.get,
  allowed: manager.allowed,
  execute: manager.execute,
  exists: UserAddon.exists,
  external: native.external
};

test("External addon API requires declared scope, role, enabled addon and owner opt-in", async () => {
  let ownerEnabled = false;
  let available = true;
  let paidAllowed = true;
  commerceAccess.enforce = async () => {
    if (!paidAllowed) throw new (require("../../services/appError"))(403, "shop.purchase_required");
  };
  const doc = {
    _id: "ai-voice-studio",
    enabled: true,
    health: { status: "healthy" },
    manifest: { version: "1.1.0", native: { entry: "host.js" }, access: "user" }
  };
  manager.get = async () => doc;
  manager.allowed = () => available;
  manager.execute = async (_id, req) => ({ calledBy: req.user.id });
  UserAddon.exists = async () => ownerEnabled;
  native.external = async (_doc, req, res) => res.json({ audio: req.path });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { _id: "fake-user-id", role: "user" };
    req.apiKeyScopes = req.headers["x-test-scope"] === "on" ? ["addons.invoke"] : [];
    res.apiSuccess = value => res.json({ status: true, data: value });
    res.apiError = (code, message) => res.status(code).json({ status: "failed", message });
    next();
  });
  app.use("/v1/addons", scopes.requireScope("addons.invoke"), require("../../routers/addonApi"));
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ status: "failed" }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const url = "http://127.0.0.1:" + server.address().port + "/v1/addons/ai-voice-studio/voices";
  const request = () => fetch(url, { headers: { "X-Test-Scope": "on" } });
  try {
    assert.equal((await fetch(url)).status, 403, "key without addon scope denied");
    assert.equal((await request()).status, 403, "addon disabled for owner denied");
    ownerEnabled = true;
    available = false;
    assert.equal((await request()).status, 404, "unavailable addon denied");
    available = true;
    paidAllowed = false;
    assert.equal((await request()).status, 403, "paid addon requires entitlement even with owner opt-in");
    paidAllowed = true;
    const reply = await request();
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { audio: "/voices" });
    const run = await fetch(url.replace("/voices", "/run"), {
      method: "POST",
      headers: { "X-Test-Scope": "on", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "status" })
    });
    assert.equal(run.status, 200);
    assert.equal((await run.json()).data.calledBy, "fake-user-id");
  } finally {
    await new Promise(resolve => server.close(resolve));
    Object.assign(manager, { get: saved.get, allowed: saved.allowed, execute: saved.execute });
    UserAddon.exists = saved.exists;
    native.external = saved.external;
    commerceAccess.enforce = saved.enforce;
  }
});
