"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { target, api } = require("../../services/mika/transport");
const p = require("../../services/mika/policy");
const jobs = require("../../services/mika/jobs");
const id = randomUUID(),
  r = { uuid: id, expected: "0.6.21" };
test("Mika pins private, operator-selected routes and refuses ambient or metadata URLs", () => {
  const pin = route => target("d", JSON.stringify({ d: route })).pin;
  for (const ip of ["127.0.0.1", "::1", "169.254.169.254", "100.100.100.200", "8.8.8.8", "0.0.0.0", "example.org"])
    assert.throws(() => pin({ ip, vpn: true, port: 8765 }));
  const a = { ip: "100.64.1.20", vpn: true, port: 8765 };
  assert.throws(() => pin({ ...a, vpn: false }));
  assert.throws(() => pin({ ...a, host: "host:8080/a" }));
  assert.notEqual(pin(a), pin({ ...a, ip: "100.64.1.21" }));
});
test("Mika pins the HTTP task UUID, checks independent version and preserves uncertain states", async () => {
  const sent = [],
    client = api({}, async (c, url, body) => {
      sent.push({ url, body });
      return { value: { task_id: id, status: "running", step: 4 } };
    });
  const v = await client.start(id, p.goal);
  assert.equal(sent[0].url, "/api/v1/tasks");
  assert.equal(sent[0].body.request_id, id);
  assert.equal(jobs.projected(r, v).step, 4);
  assert.throws(() => jobs.projected(r, { ...v, task_id: "wrong" }));
  assert.throws(() => jobs.projected(r, { ...v, status: "other" }));
  for (const status of ["paused", "waiting_on_phone", "waiting_for_answer"])
    assert.equal(jobs.projected(r, { ...v, status }).status, "waiting");
  assert.equal(jobs.projected(r, { ...v, status: "done", answer: "incorrect" }).status, "failed");
  assert.equal(jobs.projected(r, { ...v, status: "done", answer: r.expected, verified: false }).verified, false);
  assert.equal(jobs.projected(r, { ...v, status: "done", answer: r.expected }).mikaVerified, null);
  assert.equal(jobs.projected(r, { ...v, status: "done", answer: r.expected }).verified, true);
  assert.throws(() => client.action(id, "other"));
  assert.equal(jobs.finished("unknown"), false);
});
test("Mika conversation reads stay on the stored conversation and cursor", async () => {
  const calls = [];
  const c = api({}, async (_, path, body) => {
    assert.equal(path, "/mcp");
    calls.push(body);
    return {
      value: {
        id: body.id,
        result: {
          protocolVersion: "2025-11-25",
          tools: ["mika_send", "mika_read", "mika_file"].map(name => ({ name })),
          structuredContent: { conversation: "bound", cursor: "c1" }
        }
      }
    };
  });
  await assert.rejects(c.chat(null, null));
  await assert.rejects(c.chat(null, "bound", ""));
  await c.chat("check");
  await c.chat(null, "bound", "c1");
  await assert.rejects(c.chat(null, "different", "c1"));
  const tools = calls.filter(x => x.method === "tools/call").map(x => x.params);
  assert.deepEqual(tools[0].arguments, { new: true, text: "check" });
  assert.deepEqual(tools[1].arguments, { conversation: "bound", cursor: "c1" });
  assert.equal(tools.filter(x => x.name === "mika_send").length, 1);
});
test("Mika chunk offsets, invalid images and upload abort", async () => {
  const bytes = randomBytes(131073),
    log = [];
  const send = async (_, url, body) => {
    log.push(url);
    return {
      value: url.endsWith("uploads")
        ? { upload_id: "u" }
        : { next_offset: body.offset + Buffer.from(body.data, "base64").length }
    };
  };
  assert.equal(await api({}, send).upload("x", bytes), "u");
  assert.equal(log.length, 3);
  const bad = api({}, async (_, url) => {
    log.push(url);
    return { value: { upload_id: "u", next_offset: 5 } };
  });
  await assert.rejects(bad.upload("x", bytes));
  assert.ok(log.at(-1).endsWith("/discard"));
  const f = require("../../services/mika/files");
  await assert.rejects(f.clean(bytes));
  const sharp = require("sharp");
  const input = await sharp({ create: { width: 10, height: 10, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  assert.equal((await sharp(await f.clean(input)).metadata()).format, "jpeg");
});
test("Mika schedules use Vietnam time, limited grants, and deny MCP without opt-in", () => {
  assert.equal(p.next(8, Date.parse("2026-12-16T01:00:00Z")).toISOString(), "2026-12-17T01:00:00.000Z");
  assert.doesNotMatch(p.redact("token: abc123 otp 888888"), /abc123|888888/);
  assert.equal(p.permit({ role: "user", permissions: ["android.write"] }, "run"), false);
  const prior = process.env.MIKA_ENABLED;
  try {
    delete process.env.MIKA_ENABLED;
    assert.equal(require("../../services/mika/delegation").permitted({ role: "admin" }), false);
  } finally {
    if (prior !== undefined) process.env.MIKA_ENABLED = prior;
  }
});

test("Mika HTTP errors do not trigger redirects or write retries, and responses are bounded", async t => {
  const http = require("node:http");
  const { encrypt } = require("../../services/secretCrypto");
  const original = process.env.MIKA_ENDPOINTS;
  const device = "fixture";
  process.env.MIKA_ENDPOINTS = JSON.stringify({ fixture: { ip: "100.64.0.1", port: 8765, vpn: true } });
  t.after(() => {
    if (original === undefined) delete process.env.MIKA_ENDPOINTS;
    else process.env.MIKA_ENDPOINTS = original;
  });
  const token = randomBytes(32).toString("hex");
  const connection = { device, pin: target(device).pin, secret: encrypt(token) };
  let code = 200,
    calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    assert.equal(req.url, "/api/v1/tasks");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.authorization, "Bearer " + token);
    req.resume();
    res.writeHead(code, { Location: "/untrusted" });
    res.end(code === 200 ? "x".repeat(1100000) : "{}");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const request = http.request;
  t.mock.method(http, "request", (opts, callback) => {
    assert.equal(opts.hostname, "100.64.0.1");
    assert.equal(opts.port, 8765);
    return request({ ...opts, hostname: "127.0.0.1", port: server.address().port }, callback);
  });
  const client = api(connection);
  for (const status of [301, 307, 401, 403, 404, 409, 429, 503, 200]) {
    code = status;
    const before = calls;
    await assert.rejects(client.start(id, p.goal), e => !String(e).includes(token));
    assert.equal(calls, before + 1);
  }
  process.env.MIKA_ENDPOINTS = "{}";
  await assert.rejects(client.start(id, p.goal));
  assert.equal(calls, 9);
});
