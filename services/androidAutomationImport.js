"use strict";

// Parsing never runs JavaScript. Programs are only executed by the isolated QuickJS runner.
const { validateWorkflow } = require("./androidAutomationWorkflow");

const MAX_BYTES = 131072;

function failure(reason) {
  const error = new Error("ANDROID_WORKFLOW_IMPORT_" + reason);
  error.code = "ANDROID_WORKFLOW_IMPORT_" + reason;
  return error;
}
function assertSource(source) {
  if (
    typeof source !== "string" ||
    !source.trim() ||
    Buffer.byteLength(source, "utf8") > MAX_BYTES ||
    source.includes("\u0000")
  ) {
    throw failure("INVALID_SOURCE");
  }
}
function parseJSON(source) {
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw failure("INVALID_JSON");
  }
  return value;
}
function parseScalar(source) {
  const raw = source.trim();
  if (!raw || raw === "~" || raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) {
    const n = Number(raw);
    if (!Number.isSafeInteger(n) && !Number.isFinite(n)) throw failure("INVALID_NUMBER");
    return n;
  }
  if (raw.startsWith('"') || raw.startsWith("'")) {
    if (raw[0] !== raw.at(-1)) throw failure("INVALID_QUOTE");
    if (raw[0] === '"') return parseJSON(raw);
    if (raw.slice(1, -1).includes("'") && !raw.includes("''")) throw failure("INVALID_QUOTE");
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  // Reject YAML executable tags, anchors, aliases, block scalars, implicit dates,
  // and flow-map syntax. Only simple safe YAML 1.2 subset.
  if (/[!&*{}\[\]<>\x00-\x1f]/.test(raw) || /^\d{4}-\d\d-\d\d$/.test(raw) || /^[-?]|:\s/.test(raw))
    throw failure("UNSUPPORTED_YAML");
  return raw;
}
function parseYAML(source) {
  const lines = [];
  for (const raw of source.replace(/\r\n/g, "\n").split("\n")) {
    if (!raw.trim() || raw.trimStart().startsWith("#") || raw.trim() === "---") continue;
    if (raw.includes("\t") || /[ ]+$/.test(raw)) throw failure("YAML_INDENT");
    const indent = raw.length - raw.trimStart().length;
    if (indent % 2) throw failure("YAML_INDENT");
    const text = raw.slice(indent);
    if (text.includes(" #")) throw failure("UNSUPPORTED_YAML");
    lines.push({ indent, text });
  }
  if (!lines.length || lines[0].indent !== 0 || lines.length > 500) throw failure("YAML_INDENT");
  let at = 0;
  function keyValue(text) {
    const match = /^([a-zA-Z][\w-]{0,63}):(?: (.*))?$/.exec(text);
    if (!match || ["__proto__", "constructor", "prototype"].includes(match[1])) throw failure("YAML_KEY");
    return { key: match[1], value: match[2] };
  }
  function parseMap(indent, firstText) {
    const out = Object.create(null);
    let pending = firstText;
    while (
      pending !== undefined ||
      (at < lines.length && lines[at].indent === indent && !lines[at].text.startsWith("- "))
    ) {
      const text = pending === undefined ? lines[at++].text : pending;
      pending = undefined;
      const { key, value } = keyValue(text);
      if (Object.hasOwn(out, key)) throw failure("DUPLICATE_KEY");
      if (value !== undefined && value !== "") out[key] = parseScalar(value);
      else if (at < lines.length && lines[at].indent === indent + 2) out[key] = parseBlock(indent + 2);
      else out[key] = null;
    }
    return out;
  }
  function parseBlock(indent) {
    if (at >= lines.length || lines[at].indent !== indent) throw failure("YAML_INDENT");
    if (!lines[at].text.startsWith("- ")) return parseMap(indent);
    const out = [];
    while (at < lines.length && lines[at].indent === indent && lines[at].text.startsWith("- ")) {
      const item = lines[at++].text.slice(2);
      if (!item) {
        if (at >= lines.length || lines[at].indent !== indent + 2) throw failure("YAML_INDENT");
        out.push(parseBlock(indent + 2));
      } else if (/^[a-zA-Z][\w-]{0,63}:(?: |$)/.test(item)) {
        const object = parseMap(indent + 2, item);
        out.push(object);
      } else out.push(parseScalar(item));
    }
    return out;
  }
  const result = parseBlock(0);
  if (at !== lines.length) throw failure("YAML_INDENT");
  return result;
}
function parseScriptSource({ format, source }) {
  assertSource(source);
  if (!["json", "yaml", "js"].includes(format)) throw failure("UNSUPPORTED_FORMAT");
  if (format === "json") return validateWorkflow(parseJSON(source));
  if (format === "yaml") return validateWorkflow(parseYAML(source));
  const program = /^\s*\/\/ @automation ([^\n]+)\n([\s\S]+)$/.exec(source);
  if (program) return validateWorkflow({ ...parseJSON(program[1]), javascript: program[2] });
  // Legacy JS files may contain a single static JSON module literal; no expressions,
  // imports, closures, statements, template strings, or executable code.
  const match = /^\s*export\s+default\s+([\s\S]*?)\s*;?\s*$/.exec(source);
  if (!match) throw failure("EXECUTABLE_JS_DISABLED");
  return validateWorkflow(parseJSON(match[1].replace(/;\s*$/, "")));
}
function exportScript(workflow, format) {
  const value = validateWorkflow(workflow);
  const json = JSON.stringify(value, null, 2);
  if (format === "json") return json + "\n";
  if (format === "js") {
    if (value.javascript !== undefined) {
      const { javascript, ...metadata } = value;
      return "// @automation " + JSON.stringify(metadata) + "\n" + javascript;
    }
    return "export default " + json + ";\n";
  }
  throw failure("UNSUPPORTED_EXPORT_FORMAT");
}
module.exports = { parseScriptSource, exportScript };
