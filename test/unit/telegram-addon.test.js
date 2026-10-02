const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const AppError = require("../../services/appError");
const factory = require("../../examples/addons/telegram-bot/host");

// Exercise real HTTP routers with in-memory models and an isolated Bot API stub.
test("Telegram addon protects settings, masks token and authenticates/deduplicates webhook", async () => {
  let settings = null;
  const records = new Map();
  const Settings = {
    findById: () => ({ select: () => ({ lean: async () => settings }) }),
    findOneAndUpdate: async (_, update) => {
      settings = { ...settings, ...update.$set };
    },
    init: async () => {},
    deleteMany: async () => {}
  };
  const Update = {
    create: async value => {
      if (records.has(value._id)) throw Object.assign(new Error("duplicate"), { code: 11000 });
      records.set(value._id, value);
    },
    deleteOne: async value => records.delete(value._id),
    init: async () => {},
    deleteMany: async () => {}
  };
  const instance = factory({
    mongoose,
    express,
    services: { AppError },
    model: name => (name === "Settings" ? Settings : Update)
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { role: req.get("x-role") || "admin" };
    res.apiSuccess = data => res.json({ data });
    res.apiError = (code, message) => res.status(code).json({ message });
    next();
  });
  app.use("/api", instance.api);
  app.use("/share", instance.webhook);
  app.use((error, req, res, next) =>
    res.status(error.statusCode || 500).json({ message: error.i18nKey || error.message })
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const network = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    if (String(url).startsWith("https://api.telegram.org/")) {
      calls.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => ({ ok: true, result: { id: 5, username: "testbot" } }) };
    }
    return network(url, options);
  };
  const http = (path, method = "GET", body, headers = {}) =>
    global.fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body ? JSON.stringify(body) : undefined
    });
  try {
    assert.equal((await http("/api/settings", "GET", null, { "x-role": "user" })).status, 403);
    const token = "123456789:" + "a".repeat(30);
    const payload = { token, chatId: "1234", commands: [{ command: "start", description: "Start", reply: "Hello" }] };
    assert.equal((await http("/api/settings", "PUT", payload)).status, 200);
    const publicValue = await (await http("/api/settings")).json();
    assert.equal(publicValue.data.hasToken, true);
    assert.equal(JSON.stringify(publicValue).includes(token), false);
    await http("/api/settings", "PUT", { ...payload, token: "" });
    assert.equal(settings.token, token);
    assert.equal((await http("/api/settings", "PUT", { ...payload, commands: [{ command: "INVALID" }] })).status, 400);
    const update = { update_id: 1, message: { chat: { id: 1234 }, text: "/start@testbot" } };
    assert.equal((await http("/share/webhook", "POST", update)).status, 404);
    assert.equal(calls.length, 0);
    const secret = { "x-telegram-bot-api-secret-token": settings.secret };
    assert.equal((await http("/share/webhook", "POST", update, secret)).status, 200);
    assert.equal((await http("/share/webhook", "POST", update, secret)).status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.text, "Hello");
    assert.equal(
      (
        await http(
          "/share/webhook",
          "POST",
          { ...update, update_id: 2 },
          { "x-telegram-bot-api-secret-token": "é".repeat(64) }
        )
      ).status,
      404
    );
  } finally {
    global.fetch = network;
    await new Promise(resolve => server.close(resolve));
  }
});
