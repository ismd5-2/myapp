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
test("Responses request has fixed URL, no model tools, no provider storage and bounded output", async () => {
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
  assert.equal(body.tools, undefined);
  assert.equal(body.max_output_tokens, 2200);
  assert.equal(body.model, "configured-model");
  assert.equal(options.redirect, "error");
  assert.match(body.instructions, /no tools/i);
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
