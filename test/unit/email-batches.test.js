"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const batches = require("../../services/emailBatches"),
  config = require("../../services/config"),
  incident = require("../../services/emailIncident"),
  templates = require("../../services/emailTemplates");
const id = "a".repeat(24);
test("admin email HTML preserves tables and styles while removing executable content and unsafe links", () => {
  const result = batches.normalize({
    mode: "selected",
    userIds: [id, id],
    subject: "Useful update",
    html: '<table><tr><td style="color: red">Hello &amp; welcome</td></tr></table><img src="https://example.invalid/photo.png"><script>attack()</script><iframe src="https://evil.invalid"></iframe><a href="javascript:attack()" onclick="attack()">link</a><div style="background:expression(attack())">safe</div>'
  });
  assert.deepEqual(result.userIds, [id]);
  assert.match(result.message.html, /<table/);
  assert.match(result.message.html, /color:\s*red/);
  assert.match(result.message.text, /Hello & welcome/);
  assert.doesNotMatch(result.message.html, /<script|<iframe|javascript:|onclick=|expression\s*\(/i);
  assert.equal(result.message.preformatted, true);
});
test("recipient mode, header injection and invalid identifiers fail before queueing", () => {
  const draft = { mode: "selected", userIds: [id], subject: "Test", html: "<p>Hello</p>" };
  for (const change of [
    { mode: "other" },
    { userIds: [] },
    { userIds: ["wrong"] },
    { subject: "Test\r\nBcc: victim@example.invalid" },
    { html: "<script>nothing()</script>" }
  ])
    assert.throws(() => batches.normalize({ ...draft, ...change }));
  assert.deepEqual(batches.normalize({ ...draft, mode: "all", userIds: undefined }).userIds, []);
});
test("incident email has labeled diagnostic tables, readable stack and plaintext without exposing secrets or executing metadata", () => {
  const old = config.get;
  config.get = (k, f) => (k === "site_language" ? "en" : old(k, f));
  try {
    const value = incident.render({
      time: "2026-11-03T14:00:00Z",
      message: "API failed <script>bad()</script>",
      method: "POST",
      path: "/api/example",
      statusCode: 503,
      requestId: "req-example",
      traceId: "a".repeat(32),
      token: "very-private-value",
      error: {
        name: "ExampleError",
        code: "RESOURCE_UNAVAILABLE",
        message: "Could not read resource",
        stack: "ExampleError: fail at read (/app/test.js:1:2) at next (/app/server.js:3:4)",
        cause: { name: "CauseError", code: "TIMEOUT", message: "Connection timed out" }
      }
    });
    assert.match(value.html, /<th scope="row"/);
    assert.match(value.html, /Incident overview|Related request|Error details|Stack trace/);
    assert.match(value.html, /RESOURCE_UNAVAILABLE|TIMEOUT|req-example/);
    assert.match(value.text, /\n    at read/);
    assert.doesNotMatch(value.html, /<script>|very-private-value/);
    assert.match(value.html, /\[redacted\]/);
    assert.match(value.text, /POST|503/);
  } finally {
    config.get = old;
  }
});
test("critical template retains configured text and adds diagnostic details to delivered HTML and text", () => {
  const old = config.get;
  config.get = (k, f) =>
    k === "email_template_critical" ? { subject: "Custom incident", body: "Custom message {{message}}" } : old(k, f);
  try {
    const result = templates.render("critical", {
      message: "Failed",
      incident: { time: "2026-11-03", message: "Failed", requestId: "trace-example", error: { code: "E_EXAMPLE" } }
    });
    assert.equal(result.subject, "Custom incident");
    assert.match(result.html, /Custom message Failed/);
    assert.match(result.html, /trace-example|E_EXAMPLE/);
    assert.match(result.text, /trace-example|E_EXAMPLE/);
  } finally {
    config.get = old;
  }
});
