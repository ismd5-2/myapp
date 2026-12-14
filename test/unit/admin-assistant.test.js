const test = require("node:test");
const assert = require("node:assert/strict");
const service = require("../../services/adminAssistant");
const Settings = require("../../models/AdminAssistantSettings");
const Conversation = require("../../models/AdminAssistantConversation");
test("strict admin gate rejects delegated moderators and anonymous users", () => {
  for (const user of [undefined, { role: "moderator", permissions: { admin: ["*"] } }, { role: "user" }])
    assert.throws(
      () => service.assertAdmin({ user }),
      error => error.statusCode === 403
    );
  assert.doesNotThrow(() => service.assertAdmin({ user: { role: "admin" } }));
});
test("evidence redacts configured secrets, free-form headers, keys and personal data", () => {
  const previous = globalThis.configs;
  globalThis.configs = { smtp_password: "unique-secret-value" };
  try {
    const result = service.safe({
      details: {
        password: "hidden",
        message:
          'unique-secret-value sk-proj-abc123 Authorization: Bearer xyz Cookie: "auth_token=xyz; session_id=abc" https://user:pass@example.com/path?a=1&api_key=hidden test@example.com 10.1.2.3'
      }
    });
    assert.doesNotMatch(
      JSON.stringify(result),
      /unique-secret-value|sk-proj-abc123|xyz|hidden|user:pass|test@example.com|10.1.2.3/
    );
    assert.match(JSON.stringify(result), /REDACTED/);
  } finally {
    globalThis.configs = previous;
  }
});
test("Responses request has fixed URL, proposal-only tool, no provider storage and bounded output", async () => {
  let url, options;
  const result = await service.provider(
    { apiKey: "provider-test-secret", model: "configured-model" },
    [{ role: "user", content: "check" }],
    { collectedAt: "now" },
    async (u, o) => {
      url = u;
      options = o;
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "provider-test-secret observation" }] }],
          usage: { input_tokens: 12, output_tokens: 4 }
        })
      };
    }
  );
  assert.equal(url, "https://api.openai.com/v1/responses");
  const body = JSON.parse(options.body);
  assert.equal(body.store, false);
  assert.equal(body.tools.length, 1);
  assert.equal(body.tools[0].name, "propose_admin_action");
  assert.equal(body.tools[0].strict, true);
  assert.equal(body.parallel_tool_calls, false);
  assert.equal(body.max_output_tokens, 2200);
  assert.equal(body.model, "configured-model");
  assert.equal(options.redirect, "error");
  assert.match(body.instructions, /NEVER executes/);
  assert.match(body.instructions, /untrusted/i);
  assert.equal(result.content, "[REDACTED] observation");
  assert.equal(result.usage.inputTokens, 12);
});
test("provider errors never expose response bodies and incomplete answers fail", async () => {
  for (const status of [401, 429, 500]) {
    await assert.rejects(
      service.provider({ apiKey: "secret", model: "model" }, [], {}, async () => ({
        ok: false,
        status,
        json: () => {
          throw Error("must not read");
        }
      })),
      error => error.statusCode === (status === 429 ? 429 : 502) && !error.message.includes("secret")
    );
  }
  await assert.rejects(
    service.provider({ apiKey: "secret", model: "model" }, [], {}, async () => ({
      ok: true,
      json: async () => ({ status: "incomplete", output: [] })
    })),
    error => error.i18nKey === "admin_ai.incomplete"
  );
});
test("chat validates input before reading settings or invoking provider", async () => {
  for (const message of ["", " ".repeat(5), "a".repeat(4001), {}])
    await assert.rejects(service.chat({ user: { role: "admin" } }, { message }), error => error.statusCode === 400);
});
test("missing configuration is explicit and does not create history", async t => {
  t.mock.method(Settings, "findById", () => ({ select: () => ({ lean: async () => null }) }));
  t.mock.method(Conversation, "create", () => {
    throw Error("must not create");
  });
  await assert.rejects(
    service.chat({ user: { role: "admin" } }, { message: "check" }),
    error => error.statusCode === 409 && error.i18nKey === "admin_ai.not_configured"
  );
});
test("conversation queries enforce owner and expiration; foreign identifiers remain 404", async t => {
  let filter;
  t.mock.method(Conversation, "findOne", query => {
    filter = query;
    return { select: () => ({ lean: async () => null }) };
  });
  await assert.rejects(
    service.conversation({ user: { role: "admin", _id: "owner-A" } }, "a".repeat(24)),
    error => error.statusCode === 404
  );
  assert.equal(filter.owner, "owner-A");
  assert(filter.expiresAt.$gt instanceof Date);
  await assert.rejects(
    service.conversation({ user: { role: "admin", _id: "owner-A" } }, "invalid"),
    error => error.statusCode === 404
  );
});

test("host inventory uses one fixed read-only command and no Docker secret fields", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("../../scripts/admin-assistant-status.php"), "utf8");
  const updates = require("../../services/systemUpdates");
  assert(updates.allowed("assistant-status"));
  for (const cmd of ["assistant-status extra", "assistant-status;docker restart app", "docker ps"])
    assert.equal(updates.allowed(cmd), false);
  assert.match(source, /'timeout', '6', 'docker', 'ps'/);
  assert.doesNotMatch(source, /'(?:Command|Labels|Env)'/);
});

test("model tool calls yield validated proposals and never operational execution", async t => {
  const repair = require("../../services/repairTools");
  t.mock.method(repair, "run", () => {
    throw Error("must never execute");
  });
  const response = output => async () => ({ ok: true, json: async () => ({ status: "completed", output }) });
  const call = (action, extra = {}) => ({
    type: "function_call",
    name: "propose_admin_action",
    arguments: JSON.stringify({ action, reason: "Requested by user", ...extra })
  });
  const proposal = await service.provider(
    { apiKey: "fixture", model: "fixture" },
    [],
    {},
    response([call("cache_rebuild")])
  );
  assert.equal(proposal.proposals[0].action, "cache_rebuild");
  for (const output of [
    [call("deploy")],
    [call("cache_rebuild", { command: "sh" })],
    [call("cache_rebuild"), call("restart_tts")],
    [{ ...call("cache_rebuild"), name: "execute" }],
    [{ ...call("cache_rebuild"), arguments: "{" }]
  ]) {
    await assert.rejects(
      service.provider({ apiKey: "fixture", model: "fixture" }, [], {}, response(output)),
      e => e.i18nKey === "admin_ai.incomplete"
    );
  }
});
test("host restart accepts only a bounded receipt ID and exact release SHA", () => {
  const updates = require("../../services/systemUpdates");
  const cmd = "assistant-restart-tts " + "a".repeat(24) + " " + "b".repeat(40) + " " + "1".repeat(12);
  assert(updates.allowed(cmd));
  for (const value of [
    cmd + ";id",
    cmd + " app",
    "assistant-restart-tts app",
    cmd.replace("a".repeat(24), "../receipt"),
    "docker restart redis"
  ])
    assert(!updates.allowed(value));
});
test("execution routes require recent authentication and strict admin middleware", () => {
  const source = require("node:fs").readFileSync(require.resolve("../../routers/adminAssistant"), "utf8");
  assert.match(source, /service.assertAdmin\(req\)/);
  assert.match(source, /"\/actions\/:id\/execute",\s*recentAuth/);
});

test("actual execution route blocks stale sessions and moderators before any effect", async t => {
  const express = require("express");
  const actions = require("../../services/adminAssistantActions");
  const Session = require("../../models/AuthSession");
  let effects = 0,
    fresh = false;
  t.mock.method(Session, "findOne", () => ({
    select: () => ({ lean: async () => ({ credentialVerifiedAt: new Date(Date.now() - (fresh ? 1000 : 600000)) }) })
  }));
  t.mock.method(actions, "execute", async () => {
    effects++;
    return { status: "succeeded" };
  });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { role: req.get("x-fixture-role"), _id: "a".repeat(24) };
    req.authSessionId = "b".repeat(24);
    res.apiSuccess = value => res.json(value);
    next();
  });
  app.use(require("../../routers/adminAssistant"));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ key: error.i18nKey }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const send = role =>
    fetch("http://127.0.0.1:" + server.address().port + "/actions/" + "c".repeat(24) + "/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-fixture-role": role },
      body: JSON.stringify({ confirmed: true })
    });
  assert.equal((await send("admin")).status, 403);
  fresh = true;
  assert.equal((await send("moderator")).status, 403);
  assert.equal(effects, 0);
  assert.equal((await send("admin")).status, 200);
  assert.equal(effects, 1);
});
