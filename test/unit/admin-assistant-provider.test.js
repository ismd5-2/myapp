"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { Readable } = require("node:stream");
const provider = require("../../services/adminAssistantProvider");
const transport = require("../../services/adminAssistantTransport");
const profiles = require("../../services/adminAssistantProfiles");
const builtin = require("../../services/adminAssistantBuiltin");
const tool = {
  type: "function",
  name: "propose_admin_action",
  description: "propose",
  strict: true,
  parameters: {
    type: "object",
    properties: { action: { type: "string" } },
    required: ["action"],
    additionalProperties: false
  }
};
const input = {
  instructions: "system",
  messages: [{ role: "user", content: "question" }],
  tools: [tool],
  maxTokens: 300
};
test("all five protocols bind custom base paths, authentication, model identifiers and structured results", async () => {
  const examples = {
    responses: {
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "answer" }] }],
      usage: { input_tokens: 2, output_tokens: 3 }
    },
    chat_completions: {
      choices: [{ finish_reason: "stop", message: { content: "answer" } }],
      usage: { prompt_tokens: 2, completion_tokens: 3 }
    },
    anthropic: {
      stop_reason: "end_turn",
      content: [{ type: "text", text: "answer" }],
      usage: { input_tokens: 2, output_tokens: 3 }
    },
    gemini: {
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "answer" }] } }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 }
    },
    ollama: { done: true, done_reason: "stop", message: { content: "answer" }, prompt_eval_count: 2, eval_count: 3 }
  };
  for (const protocol of Object.keys(examples)) {
    let request;
    const profile = {
      protocol,
      model: "vendor/model:tag",
      baseUrl: "https://provider.example/proxy/v1",
      apiKey: "custom-key",
      temperature: null
    };
    const result = await provider.complete(profile, input, async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => examples[protocol] };
    });
    assert.equal(result.content, "answer");
    assert.equal(result.usage.inputTokens, 2);
    assert.equal(result.usage.outputTokens, 3);
    assert.equal(request.options.redirect, "error");
    assert.match(request.url, /^https:\/\/provider\.example\/proxy\/v1\//);
    assert.doesNotMatch(request.url, /custom-key/);
    const body = JSON.parse(request.options.body);
    if (protocol !== "gemini") assert.equal(body.model, profile.model);
    if (protocol === "anthropic") {
      assert.equal(request.options.headers["x-api-key"], "custom-key");
      assert(body.tools[0].input_schema);
    } else if (protocol === "gemini") {
      assert.equal(request.options.headers["x-goog-api-key"], "custom-key");
      assert(body.tools[0].functionDeclarations);
    } else assert.equal(request.options.headers.Authorization, "Bearer custom-key");
    assert.equal(request.options.headers.Cookie, undefined);
  }
  const jsonInput = {
    instructions: "JSON",
    messages: [],
    schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }
  };
  const response = await provider.complete({ protocol: "anthropic", model: "m", apiKey: "k" }, jsonInput, async () => ({
    ok: true,
    json: async () => ({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", name: "assistant_json_result", input: { ok: true } }]
    })
  }));
  assert.deepEqual(JSON.parse(response.content), { ok: true });
  assert.deepEqual(response.calls, []);
  assert.equal(provider.headers({ protocol: "ollama", authMode: "none" }).Authorization, undefined);
});
test("strict provider parsing rejects truncation, unsolicited tools and incomplete or oversized replies", async () => {
  const profile = { protocol: "chat_completions", apiKey: "secret", model: "m" };
  for (const data of [
    { choices: [{ finish_reason: "length", message: { content: "partial" } }] },
    {
      choices: [
        { finish_reason: "tool_calls", message: { tool_calls: [{ function: { name: "shell", arguments: "{}" } }] } }
      ]
    },
    { choices: [{ finish_reason: "stop", message: { content: "x".repeat(24001) } }] }
  ])
    await assert.rejects(
      provider.complete(profile, { instructions: "s", messages: [] }, async () => ({
        ok: true,
        json: async () => data
      })),
      error => error.i18nKey === "admin_ai.incomplete"
    );
  for (const status of [401, 403, 429, 500])
    await assert.rejects(
      provider.complete(profile, input, async () => ({
        ok: false,
        status,
        json: () => assert.fail("error body must not be read")
      })),
      error => error.statusCode === (status === 429 ? 429 : 502) && !error.message.includes("secret")
    );
});
test("JSON object and prompt compatibility retain schema instructions and native protocol headers", () => {
  const schema = { type: "object", properties: { nonce: { type: "string" } } };
  const source = { instructions: "Return data", messages: [], schema };
  const body = provider.requestBody({ protocol: "chat_completions", model: "m", jsonMode: "object" }, source);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.match(body.messages[0].content, /Return only JSON/);
  assert.match(body.messages[0].content, /nonce/);
  const prompt = provider.requestBody({ protocol: "chat_completions", model: "m", jsonMode: "prompt" }, source);
  assert.equal(prompt.response_format, undefined);
  assert.match(prompt.messages[0].content, /nonce/);
  assert.equal(provider.headers({ protocol: "anthropic", authMode: "none" })["anthropic-version"], "2023-06-01");
});
test("Responses, Anthropic and Gemini streams normalize final usage and text", async () => {
  const response = frames => ({
    body: Readable.from(frames.map(frame => Buffer.from("data: " + JSON.stringify(frame) + "\n\n")))
  });
  const examples = {
    responses: [
      { type: "response.output_text.delta", delta: "hello\n" },
      {
        type: "response.completed",
        response: {
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "hello\n" }] }],
          usage: { input_tokens: 3, output_tokens: 4 }
        }
      }
    ],
    anthropic: [
      { type: "message_start", message: { usage: { input_tokens: 3 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "hello\n" } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
      { type: "message_stop" }
    ],
    gemini: [
      { candidates: [{ content: { parts: [{ text: "hello\n" }] } }] },
      { candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 } }
    ]
  };
  for (const [protocol, frames] of Object.entries(examples)) {
    const result = await provider.streamed(protocol, response(frames), {});
    assert.equal(result.content, "hello\n");
    assert.equal(result.usage.inputTokens, 3);
    assert.equal(result.usage.outputTokens, 4);
  }
});
test("SSE and NDJSON streaming preserve split UTF-8 and require a completed result", async () => {
  const text = "Tiếng Việt\n";
  const encoded = Buffer.from(
    "data: " +
      JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }) +
      "\r\n\r\ndata: " +
      JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) +
      "\r\n\r\ndata: " +
      JSON.stringify({ choices: [], usage: { prompt_tokens: 4, completion_tokens: 5 } }) +
      "\r\n\r\ndata: [DONE]\r\n\r\n"
  );
  let seen = "";
  const result = await provider.streamed(
    "chat_completions",
    { body: Readable.from([...encoded].map(byte => Buffer.from([byte]))) },
    {
      onDelta: value => {
        seen += value;
      }
    }
  );
  assert.equal(result.content, text);
  assert.equal(seen, text);
  assert.equal(result.usage.known, true);
  await assert.rejects(
    provider.streamed("chat_completions", { body: Readable.from([Buffer.from('data: {"choices":[]}\n\n')]) }, {}),
    error => error.i18nKey === "admin_ai.incomplete"
  );
  const ollama = await provider.streamed(
    "ollama",
    {
      body: Readable.from(
        [
          JSON.stringify({ message: { content: text }, done: false }) + "\n",
          JSON.stringify({ done: true, done_reason: "stop", prompt_eval_count: 1, eval_count: 2 }) + "\n"
        ].map(item => Buffer.from(item))
      )
    },
    {}
  );
  assert.equal(ollama.content, text);
});
test("endpoint validation blocks public SSRF, mixed DNS, metadata, redirects, excess bytes and supports explicit local models", async () => {
  for (const raw of [
    "http://provider.example/v1",
    "https://user:secret@provider.example/v1",
    "https://provider.example/v1?api_key=x",
    "https://127.0.0.1/v1",
    "https://169.254.169.254/v1"
  ])
    assert.throws(() => transport.validateUrl(raw));
  for (const raw of ["http://169.254.169.254", "http://100.100.100.200", "http://[fd00:ec2::254]"])
    assert.throws(() => transport.validateUrl(raw, "trusted"));
  await assert.rejects(
    transport.resolve(new URL("https://provider.example"), "public", async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 }
    ])
  );
  const server = http
    .createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/" });
        res.end();
      } else if (req.url === "/large") res.end("x".repeat(transport.MAX_BYTES + 1));
      else if (req.url === "/slow") {
        res.writeHead(200);
        res.write(" ");
      } else {
        assert.equal(req.headers.authorization, undefined);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ done: true, done_reason: "stop", message: { content: "local" } }));
      }
    })
    .listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const result = await provider.complete(
      { protocol: "ollama", baseUrl: base, model: "qwen:small", authMode: "none", network: "trusted" },
      { instructions: "s", messages: [] }
    );
    assert.equal(result.content, "local");
    await assert.rejects(
      transport.request(base + "/redirect", {}, { network: "trusted" }),
      error => error.i18nKey === "admin_ai.provider_redirect"
    );
    const large = await transport.request(base + "/large", {}, { network: "trusted" });
    await assert.rejects(large.json());
    const controller = new AbortController();
    const response = await transport.request(base + "/slow", { signal: controller.signal }, { network: "trusted" });
    controller.abort();
    await assert.rejects(response.json());
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
test("profile validation supports custom model names without URL credentials or malformed settings", () => {
  const valid = {
    name: "Local",
    protocol: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "vendor/model:8b",
    enabled: true,
    authMode: "none",
    network: "trusted"
  };
  assert.equal(profiles.validate(valid).model, valid.model);
  assert.equal(profiles.validate(valid).editorAllowed, false);
  assert.equal(profiles.validate({ ...valid, editorAllowed: true }).editorAllowed, true);
  assert.throws(() => profiles.validate({ ...valid, editorAllowed: "true" }));
  for (const update of [
    { model: "bad\nmodel" },
    { timeoutSeconds: 999 },
    { dailyTokens: -1 },
    { clearKey: "true" },
    { arbitrary: "ignored?" },
    { baseUrl: "http://169.254.169.254" }
  ])
    assert.throws(() => profiles.validate({ ...valid, ...update }));
});
test("built-in diagnostics and comparisons retain unknowns, source fields and never invent verification", () => {
  const evidence = {
    collectedAt: "2026-11-10T00:00:00Z",
    readiness: { ready: false },
    diagnostics: {
      disk: { usedPercent: 97 },
      cpu: { usagePercent: 20 },
      memory: { usedPercent: 85, swapUsedPercent: 60 },
      mongodb: { status: "up" },
      smtp: { status: "unknown" }
    },
    redis: { cache: { enabled: true, connected: false } },
    logs: [
      { level: "error", requestId: "r1", message: "failure 1234", path: "/api/test?key=secret" },
      { level: "error", requestId: "r2", message: "failure 5678", path: "/api/test" }
    ]
  };
  const findings = builtin.analyze(evidence);
  assert(findings.some(item => item.id === "disk" && item.level === "critical"));
  assert(findings.some(item => item.id === "smtp" && item.level === "unknown"));
  assert.equal(findings.find(item => item.id === "redis").action, "cache_reconnect");
  assert.equal(builtin.groupErrors(evidence.logs)[0].count, 2);
  const changed = structuredClone(evidence);
  changed.diagnostics.disk.usedPercent = 70;
  assert.equal(builtin.compare(evidence, changed).find(item => item.field.includes("disk")).delta, -27);
  assert.equal(builtin.workflows("gửi email lỗi")[0].topic, "email");
  assert(builtin.workflows().every(flow => flow.steps.every(step => step.verification === "pending")));
});
