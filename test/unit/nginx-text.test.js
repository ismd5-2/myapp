"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const format = require("../../admin-assets/js/nginx-text");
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

test("basic configuration edits only the chosen context, preserves includes/comments and rejects injection", () => {
  const source =
    "# preserve\nworker_processes auto; events { worker_connections 512; } http { include /etc/nginx/conf.d/*.conf; gzip off; server { gzip on; keepalive_timeout 10; } }";
  const changed = format.basicConfig(source, {
    worker_processes: "4",
    worker_connections: "2048",
    gzip: "on",
    client_max_body_size: "50m"
  });
  assert.equal(changed.fields.length, 10);
  assert.match(changed.content, /worker_processes 4;/);
  assert.match(changed.content, /worker_connections 2048;/);
  assert.match(changed.content, /server \{ gzip on; keepalive_timeout 10;/);
  assert.match(changed.content, /include \/etc\/nginx\/conf.d\/\*\.conf;/);
  assert.match(changed.content, /client_max_body_size 50m;/);
  assert.ok(changed.content.startsWith("# preserve"));
  assert.equal(format.basicConfig(source, { gzip: "" }).content, source);
  for (const value of ["on; user root", "$(id)", "on\ninclude evil", "on#evil"])
    assert.throws(() => format.basicConfig(source, { gzip: value }));
  assert.throws(() => format.basicConfig(source, { worker_connections: "512k" }));
  assert.throws(() => format.basicConfig(source, { gzip_comp_level: "10" }));
  assert.throws(() => format.basicConfig("http { gzip on; gzip off; }", { gzip: "on" }));
  assert.throws(() => format.basicConfig("http {} http {}", { gzip: "on" }));
  assert.throws(() => format.basicConfig(source, { load_module: "/tmp/evil" }));
});
