"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseScriptSource, exportScript } = require("../../services/androidAutomationImport");

const demo = () => ({
  formatVersion: 1,
  id: "demo_import",
  title: "Demo import",
  scopes: ["ui.read", "ui.control"],
  steps: [
    { type: "readText", selector: { resourceId: "abc.xyz:id/name" }, output: "name" },
    { type: "sleep", ms: 1000 }
  ]
});

test("JSON and literal JS modules import same declarative workflow", () => {
  const workflow = demo();
  const json = JSON.stringify(workflow);
  assert.deepEqual(parseScriptSource({ format: "json", source: json }), workflow);
  const js = "export default " + json + ";";
  assert.deepEqual(parseScriptSource({ format: "js", source: js }), workflow);
  assert.equal(exportScript(workflow, "js").startsWith("export default "), true);
  assert.deepEqual(parseScriptSource({ format: "js", source: exportScript(workflow, "js") }), workflow);
  assert.deepEqual(parseScriptSource({ format: "json", source: exportScript(workflow, "json") }), workflow);
});

test("YAML indentation subset imports a nested workflow with list and selector", () => {
  const yaml = [
    "formatVersion: 1",
    "id: demo_import",
    "title: Demo import",
    "scopes:",
    "  - ui.read",
    "  - ui.control",
    "steps:",
    "  - type: readText",
    "    selector:",
    '      resourceId: "abc.xyz:id/name"',
    "    output: name",
    "  - type: sleep",
    "    ms: 1000"
  ].join("\n");
  assert.deepEqual(parseScriptSource({ format: "yaml", source: yaml }), demo());
});

test("YAML parser rejects duplicate keys, tags, aliases, malformed indentation and injection", () => {
  const sample = [
    "formatVersion: 1",
    "id: demo_import",
    "title: Demo import",
    "scopes:",
    "  - ui.read",
    "steps:",
    "  - type: sleep",
    "    ms: 100"
  ].join("\n");
  for (const source of [
    sample + "\nid: override",
    sample.replace("  - ui.read", "  - !!js/function"),
    sample.replace("  - ui.read", "  - *alias"),
    sample.replace("    ms: 100", "   ms: 100"),
    sample.replace("    ms: 100", "    ms: {test: true}"),
    sample.replace("    ms: 100", "    __proto__: ignored")
  ])
    assert.throws(() => parseScriptSource({ format: "yaml", source }));
});

test("JS import never executes arbitrary source or expressions", () => {
  for (const source of [
    "process.exit(1)",
    'import fs from "node:fs"; export default {}',
    "export default {...globalThis}",
    'export default JSON.parse("{}")',
    'export default (() => { throw Error("executed"); })()',
    "export default {formatVersion: 1}"
  ])
    assert.throws(() => parseScriptSource({ format: "js", source }));
});

test("Import disallows oversized input, unknown properties, and dangerous operations", () => {
  assert.throws(() => parseScriptSource({ format: "json", source: " ".repeat(131073) }), /INVALID_SOURCE/);
  assert.throws(() => parseScriptSource({ format: "ruby", source: "{}" }), /UNSUPPORTED_FORMAT/);
  assert.throws(() =>
    parseScriptSource({
      format: "json",
      source: JSON.stringify({
        ...demo(),
        steps: [{ type: "command", operation: "shell", args: { cmd: "rm -rf /" } }]
      })
    })
  );
  assert.throws(() => exportScript(demo(), "yaml"), /UNSUPPORTED_EXPORT_FORMAT/);
});

test("Executable JS file imports metadata without executing and exports a lossless program", () => {
  const importer = require("../../services/androidAutomationImport");
  const metadata = { formatVersion: 1, id: "js_import", title: "JS import", scopes: ["ui.read"] };
  const code = 'api.readText({text:"Ready"});';
  const source = "// @automation " + JSON.stringify(metadata) + "\n" + code;
  const workflow = importer.parseScriptSource({ format: "js", source });
  assert.equal(workflow.javascript, code);
  assert.deepEqual(
    importer.parseScriptSource({ format: "js", source: importer.exportScript(workflow, "js") }),
    workflow
  );
  const forbidden = "// @automation " + JSON.stringify({ ...metadata, extra: "invalid" }) + "\n" + code;
  assert.throws(() => importer.parseScriptSource({ format: "js", source: forbidden }), /INVALID_SCHEMA/);
});
