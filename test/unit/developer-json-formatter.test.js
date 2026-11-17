const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const sandbox = { window: {} };
vm.runInNewContext(
  fs.readFileSync(
    process.env.JSON_FORMATTER_SOURCE ||
      path.join(__dirname, "../../examples/addons/developer-toolbox/assets/json-formatter.js"),
    "utf8"
  ),
  sandbox
);
const core = sandbox.window.DeveloperJsonFormatter;

test("strict RFC 8259 parsing, primitive root and legacy RFC 4627 root restriction", () => {
  assert.equal(core.parseJson("true", "rfc8259"), true);
  assert.equal(core.parseJson("0", "ecma404"), 0);
  assert.throws(() => core.parseJson("true", "rfc4627"), /object or array/);
  assert.deepEqual(JSON.parse(JSON.stringify(core.parseJson('{"items":[1,null,false]}'))), { items: [1, null, false] });
});
test("repair common JSON mistakes without changing embedded URL or string content", () => {
  const original =
    "{unquoted: 'hello', count: 3, enabled: True, nothing: None, items:[1,2,], // comment\n url: 'https://example.test/a//b', note:'/*text*/',}";
  const value = JSON.parse(core.repairJson(original).text);
  assert.deepEqual(value, {
    unquoted: "hello",
    count: 3,
    enabled: true,
    nothing: null,
    items: [1, 2],
    url: "https://example.test/a//b",
    note: "/*text*/"
  });
  assert.equal(core.repairJson('{"a":"// valid /* comment */","b":[0]}').changed, false);
});
test("repair remains conservative and rejects structurally invalid input", () => {
  assert.throws(() => JSON.parse(core.repairJson("{x: [1,2}").text));
  assert.throws(() => core.repairJson("{x:'unfinished}"), /Unterminated/);
  assert.throws(() => core.repairJson("{ /* unfinished"), /Unterminated/);
});
test("sort keys does not reorder arrays and handles dangerous object keys as data", () => {
  const source = JSON.parse('{"z":[{"b":2,"a":1}],"__proto__":{"x":1},"a":2}');
  const sorted = core.sortKeys(source);
  assert.equal(Object.keys(sorted)[0], "__proto__");
  assert.equal(sorted.z[0].a, 1);
  assert.equal(sorted.z[0].b, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(sorted, "__proto__"), true);
  assert.equal(Object.prototype.x, undefined);
});
test("statistics and paths, including quoted property names", () => {
  const stats = core.statistics({ a: [1, { b: null }] });
  assert.equal(stats.objects, 2);
  assert.equal(stats.arrays, 1);
  assert.equal(stats.keys, 2);
  assert.equal(stats.maxDepth, 3);
  assert.equal(core.jsonPath("$", "x.y", false), '$["x.y"]');
  assert.equal(core.jsonPath("$.a", "3", true), "$.a[3]");
});
test("error locations are mapped to caret positions", () => {
  const source = '{\n"a": 1,\n"b":,\n}';
  const error = core.locateError(new SyntaxError("Unexpected token at position 14"), source);
  assert.equal(error.index, 14);
  assert.equal(error.line, 3);
  assert.equal(error.column, 5);
});

test("Developer Toolbox registers the dedicated JSON formatter asset", () => {
  const root = path.resolve(__dirname, "../../examples/addons/developer-toolbox");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "addon.json"), "utf8"));
  const ui = fs.readFileSync(path.join(root, "ui.js"), "utf8");
  assert.ok(manifest.display.assets.includes("assets/json-formatter.js"));
  assert.match(ui, /id: "json-tools"[\s\S]*?assets: \["assets\/json-formatter\.js"\]/);
  assert.match(ui, /global: "DeveloperJsonFormatter"/);
});
