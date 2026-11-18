"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = process.env.TOOLBOX_SOURCE_ROOT || path.resolve(__dirname, "../../examples/addons/developer-toolbox");
require(path.join(root, "assets/p1-standards.js"));
const data = require(path.join(root, "assets/p1-data.js"));
const net = require(path.join(root, "assets/p1-network.js"));
const dev = require(path.join(root, "assets/p1-developer.js"));
function equal(a, b) {
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
}
test("P1 YAML/JSON roundtrip preserves scalars, lists of maps and empty containers", () => {
  const input = {
    name: "QuangIT",
    active: true,
    server: { port: 3000 },
    items: [
      { id: 1, name: "a" },
      { id: 2, name: "b" }
    ],
    empty: [],
    blank: {},
    zero: 0,
    none: null
  };
  equal(data.parseYaml(data.toYaml(input)), input);
  equal(data.parseYaml("items:\n  - name: alice\n    age: 30\n  - name: bob\n    age: 40"), {
    items: [
      { name: "alice", age: 30 },
      { name: "bob", age: 40 }
    ]
  });
  equal(data.parseYaml("[]"), []);
  equal(data.parseYaml("{}"), {});
  assert.equal(data.convert("yaml-to-json", "name: QuangIT").includes("QuangIT"), true);
  assert.equal(data.convert("json-to-yaml", '{"x":"Hi"}').includes("Hi"), true);
});
test("P1 YAML 1.2 supports anchors, block scalars, comments and detects unsafe alias expansion", () => {
  for (const input of ["a: 1\na: 2", "a: !evil", "a:\n  - one\n  oops: invalid"]) {
    assert.throws(() => data.parseYaml(input), Error, input);
  }
  const parsed = data.parseYaml("root: &base\n  name: QuangIT\ncopy: *base\nnote: |\n  first\n  second\n# comment");
  equal(parsed.root, { name: "QuangIT" });
  equal(parsed.copy, { name: "QuangIT" });
  assert.equal(parsed.note, "first\nsecond\n");
  const malicious = data.parseYaml('__proto__: "x"');
  assert.equal(Object.prototype.x, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(malicious, "__proto__"), true);
  assert.equal(malicious.__proto__, "x");
  assert.throws(() => data.parseYaml("a: &a [1,2]\nb: [" + Array(80).fill("*a").join(",") + "]"), /alias|count|limit/i);
});
test("P1 TOML/JSON roundtrip and null rejection", () => {
  const input = {
    name: "QuangIT",
    port: 3000,
    active: true,
    servers: { prod: { port: 443 } },
    tags: ["dev", "tools"],
    people: [{ name: "A" }, { name: "B" }]
  };
  equal(data.parseToml(data.toToml(input)), input);
  assert.match(data.convert("yaml-to-toml", "name: QuangIT"), /name = "QuangIT"/);
  assert.match(data.convert("toml-to-yaml", 'name = "QuangIT"'), /name: QuangIT/);
  assert.throws(() => data.toToml({ x: null }), /has no null type/);
  assert.throws(() => data.parseToml("x = 1\nx = 2"), /already defined|duplicate/i);
  const typed = data.convertDetailed("toml-to-json", 'when = 2026-11-18T13:12:11Z\nmessage = """hello\nworld"""');
  assert.match(typed.text, /2026-11-18/);
  assert.ok(typed.warnings.length);
  assert.throws(() => data.toToml({ nested: { x: null } }), /has no null type/);
});
test("P1 JSON to CSV escapes spreadsheet formulas and quotes", () => {
  const csv = data.jsonToCsv('[{"x":"=HYPERLINK(1)","y":"Hello \\"Q\\""},{"x":"ok","y":"next"}]');
  assert.match(csv, /"'=HYPERLINK\(1\)"/);
  assert.match(csv, /"Hello ""Q"""/);
  assert.throws(() => data.jsonToCsv('[{"nested":{"a":1}}]'), /Nested CSV/);
  assert.throws(() => data.jsonToCsv('{"a":1}'), /array of objects/);
});
test("P1 list converter handles quoted CSV and refuses lossy lines", () => {
  const src = '"first","hello,world"\r\n"second","hello ""again"""';
  const json = data.listConvert(src, "csv", "json");
  equal(JSON.parse(json), [
    ["first", "hello,world"],
    ["second", 'hello "again"']
  ]);
  assert.match(data.listConvert("one\ntwo", "lines", "csv"), /"one"/);
  assert.throws(() => data.listConvert(src, "csv", "lines"), /multi-column/);
});
test("P1 network subnet math handles /0, /31, /32, 192.168 and private range", () => {
  assert.equal(net.cidr("192.168.1.15/24").network, "192.168.1.0");
  assert.equal(net.cidr("192.168.1.15/24").mask, "255.255.255.0");
  assert.equal(net.cidr("10.0.0.0/31").usable, 2);
  assert.equal(net.cidr("10.0.0.1/32").usable, 1);
  assert.equal(net.cidr("1.1.1.1/0").total, 4294967296);
  assert.equal(net.cidr("1.1.1.1/0").mask, "0.0.0.0");
  assert.equal(net.convertIp("0xC0A80101").dotted, "192.168.1.1");
  assert.equal(net.convertIp("3232235777").dotted, "192.168.1.1");
  assert.equal(net.expand("192.168.1.0/30").count, 4);
  assert.throws(() => net.expand("0.0.0.0/0"), /display limit/);
  for (const x of ["1.2.3", "1.2.3.256", "01.2.3.4", "1.2.3.-1"]) assert.throws(() => net.ipv4(x));
});
test("P1 ULA randomness and URL/HTTP semantics", () => {
  const ula = net.ula();
  assert.match(ula.prefix, /^fd[0-9a-f]{2}:[0-9a-f]{4}:[0-9a-f]{4}::\/48$/);
  const url = net.urlParser("https://example.com/path?a=1&a=2#frag");
  assert.equal(url.query.length, 2);
  assert.equal(url.hash, "#frag");
  assert.throws(() => net.urlParser("file:///etc/passwd"), /Only HTTP/);
  assert.equal(net.httpStatus("429").title, "Too Many Requests");
  assert.equal(net.httpStatus("503").category, "Server Error");
  assert.equal(net.httpStatus("599").defined, false);
});
test("P1 Basic Auth is correct UTF-8 and refuses control chars", () => {
  const result = net.basicAuth("user:mật khẩu");
  assert.equal(Buffer.from(result.header.split(" ").at(-1), "base64").toString("utf8"), "user:mật khẩu");
  assert.throws(() => net.basicAuth("user:\nInjected: x"), /Control/);
  assert.throws(() => net.basicAuth("missing-colon"), /Enter/);
});
test("P1 chmod, SQL lexer and text diff", () => {
  assert.equal(dev.chmod("755").symbolic, "rwxr-xr-x");
  assert.equal(dev.chmod("4755").symbolic, "rwsr-xr-x");
  assert.equal(dev.chmod("1777").symbolic, "rwxrwxrwt");
  assert.throws(() => dev.chmod("999"), /octal/);
  const sql = dev.sqlFormat("select 'from where', a from users where x = 'hello  world';");
  assert.match(sql, /'from where'/);
  assert.match(sql, /'hello  world'/);
  assert.match(sql, /FROM\s+users/);
  assert.throws(() => dev.sqlFormat("select 'bad"), /Parse error/);
  assert.match(dev.sqlFormat("select $$hello world$$ as msg from users;", "postgresql"), /\$\$hello world\$\$/);
  const diff = dev.diffText("hello\nold", "hello\nnew");
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.match(diff.unified, /\+new/);
  assert.throws(() => dev.diffText("a\n".repeat(1500), "b\n".repeat(1500)), /complexity/);
  assert.ok(dev.gitMemo.length >= 10);
  assert.ok(dev.regexCheatsheet.length >= 15);
});
test("P1 registry consists of 24 new distinct tools plus existing P0 tools", () => {
  const ui = fs.readFileSync(path.join(root, "ui.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "addon.json"), "utf8"));
  const matches = [...ui.matchAll(/(?:"id"|\bid)\s*:\s*"([a-z0-9-]+)"/g)]
    .map(m => m[1])
    .filter(x => x !== "developer-toolbox");
  const unique = new Set(matches);
  assert.ok(matches.length >= 41, "P1 tool registry must remain present");
  assert.equal(unique.size, matches.length);
  const p1 = [
    "yaml-to-json",
    "yaml-to-toml",
    "json-to-yaml",
    "json-to-toml",
    "list-converter",
    "toml-to-json",
    "toml-to-yaml",
    "xml-to-json",
    "json-to-xml",
    "url-parser",
    "basic-auth",
    "http-status",
    "git-memo",
    "json-to-csv",
    "sql-formatter",
    "chmod-calculator",
    "xml-formatter",
    "yaml-viewer",
    "regex-cheatsheet",
    "ipv4-subnet",
    "ipv4-converter",
    "ipv4-range-expander",
    "ipv6-ula",
    "text-diff"
  ];
  assert.equal(p1.length, 24);
  for (const id of p1) assert.ok(unique.has(id), "missing " + id);
  for (const name of ["p1-data.js", "p1-network.js", "p1-developer.js", "p1-views.js"])
    assert.ok(manifest.display.assets.includes("assets/" + name));
});

test("P1 standard parser safety under malicious input and large documents", () => {
  const huge = "a: " + "x".repeat(2097153);
  assert.throws(() => data.parseYaml(huge), /2 MiB/);
  assert.throws(() => data.parseToml("x = 1\n".repeat(400000)), /2 MiB/);
  assert.throws(() => data.toToml({ a: null }), /has no null type/);
  assert.throws(() => data.toToml({ a: [{ b: null }] }), /has no null type/);
  assert.throws(() => data.parseToml("a = 1\na = 2"), /duplicate|already|defined/i);
  assert.throws(() => dev.sqlFormat("select 1", "unrecognized"), /Unsupported SQL dialect/);
});
