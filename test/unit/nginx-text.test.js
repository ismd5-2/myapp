"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const format = require("../../public/js/nginx-text");
test("Nginx formatting preserves quoted comments, escaped values, variables and regex quantifiers", () => {
  const source =
    '# root comment\nhttp{map "${scheme}:$host" $v{default "a;#{}";} server{location ~ "^/x{2,3}$" {set $x abc\\;def;proxy_set_header X-Test "hello # there";}}}\n';
  const result = format.formatConfig(source);
  assert.deepEqual(format.tokens(result), format.tokens(source));
  assert.match(result, /\n {4}map/);
  assert.match(result, /\n {8}location/);
  assert.equal(format.formatConfig(result), result);
  const literals = "set $fragment https://example.invalid/a#part; set $brace abc}def; set $quote abc'def;";
  assert.deepEqual(format.tokens(format.formatConfig(literals)), format.tokens(literals));
  assert.match(format.formatConfig(literals), /a#part;/);
  assert.throws(() => format.formatConfig('http {"unclosed'), /unclosed/);
  assert.throws(() => format.formatConfig("http { server {"), /unbalanced/);
});
test("Nginx log presentation formats JSON, combined logs and errors without interpreting markup", () => {
  const json = '{"status":200,"message":"<img src=x onerror=alert(1)>","token":"[redacted]"}';
  assert.match(format.formatLog(json), /\n {2}"status": 200/);
  assert.deepEqual(JSON.parse(format.formatLog(json)), JSON.parse(json));
  const combined = '127.0.0.1 - - [13/Nov/2026:10:00:00 +0000] "GET /hello HTTP/1.1" 200 10 "-" "agent"';
  assert.ok(format.formatLog(combined).split("\n").length >= 4);
  assert.match(format.formatLog("error, client: 127.0.0.1, server: example.invalid"), /,\n {2}client:/);
  assert.equal(format.formatLogs([json], false).text, json);
  const nested = '{"x":'.repeat(20) + "0" + "}".repeat(20);
  assert.equal(format.formatLog(nested), nested);
  assert.equal(format.formatLogs(["x".repeat(16384)]).text, "x".repeat(16384));
});
