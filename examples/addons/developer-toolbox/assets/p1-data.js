/* Developer Toolbox P1: loss-aware, client-only structured data converters. */
(function (global) {
  "use strict";
  const MAX = 2 * 1024 * 1024;
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  function ensure(text) {
    if (typeof text !== "string" || text.length > MAX) throw new Error("Input limit: 2 MiB.");
    return text;
  }
  function dict() {
    return Object.create(null);
  }
  function put(obj, key, value) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) throw new Error("Duplicate key: " + key);
    Object.defineProperty(obj, key, { value, writable: true, configurable: true, enumerable: true });
  }
  function scalar(text) {
    const s = text.trim();
    if (!s || s === "null" || s === "~") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
      const value = Number(s);
      if (!Number.isFinite(value)) throw new Error("Number exceeds range.");
      return value;
    }
    if (/^"(?:[^"\\]|\\.)*"$/.test(s)) return JSON.parse(s);
    if (/^'(?:[^']|'')*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
    if (/^[\[{]/.test(s)) {
      try {
        return JSON.parse(s);
      } catch {
        throw new Error("Unsupported inline collection; use JSON-compatible syntax.");
      }
    }
    if (/[&*!]|^[-?]\s/.test(s) || /:\s|[\r\n]/.test(s))
      throw new Error("Unsupported YAML scalar, tag, alias or multiline syntax.");
    return s.replace(/\s+#.*$/, "");
  }
  function parseYaml(text) {
    const lines = ensure(text).replace(/\r\n?/g, "\n").split("\n");
    const records = [];
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i];
      if (!row.trim() || /^\s*#/.test(row) || row.trim() === "---" || row.trim() === "...") continue;
      const indentation = row.match(/^ */)[0].length;
      if (row.startsWith("\t") || /^\s+\t/.test(row) || row.includes("\t"))
        throw new Error("YAML tabs are not supported.");
      if (/[|>]\s*$/.test(row)) throw new Error("YAML block scalars are not supported in the built-in subset.");
      records.push({ indent: indentation, text: row.slice(indentation), line: i + 1 });
    }
    if (!records.length) return null;
    if (
      records.length === 1 &&
      (records[0].text === "[]" || records[0].text === "{}" || !records[0].text.includes(":"))
    )
      return scalar(records[0].text);
    let pos = 0;
    function block(depth, indent) {
      if (depth > 80) throw new Error("YAML nesting limit reached.");
      const list = /^-(?:\s|$)/.test(records[pos].text);
      const result = list ? [] : dict();
      while (pos < records.length && records[pos].indent === indent) {
        const row = records[pos++],
          value = row.text;
        if (list) {
          const m = value.match(/^-(?:\s(.*))?$/);
          if (!m) throw new Error("Mixed YAML list/map at line " + row.line);
          const inline = (m[1] || "").trim();
          if (/^[A-Za-z_][A-Za-z0-9_-]*\s*:/.test(inline)) {
            const pair = inline.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
            const child = dict();
            if (pair[2]) put(child, pair[1], scalar(pair[2]));
            else if (pos < records.length && records[pos].indent > indent + 2)
              put(child, pair[1], block(depth + 2, records[pos].indent));
            else put(child, pair[1], null);
            if (pos < records.length && records[pos].indent > indent) {
              const extra = block(depth + 1, records[pos].indent);
              if (!object(extra)) throw new Error("Expected YAML map continuation at line " + records[pos - 1].line);
              for (const [k, v] of Object.entries(extra)) put(child, k, v);
            }
            result.push(child);
          } else if (inline) result.push(scalar(inline));
          else if (pos < records.length && records[pos].indent > indent)
            result.push(block(depth + 1, records[pos].indent));
          else result.push(null);
        } else {
          const m = value.match(/^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^:#][^:]*?)):\s*(.*)$/);
          if (!m || /^-(?:\s|$)/.test(value)) throw new Error("Unsupported YAML map at line " + row.line);
          const keyText = m[1].trim();
          const key = /^["']/.test(keyText) ? String(scalar(keyText)) : keyText;
          if (key === "") throw new Error("Empty YAML key at line " + row.line);
          const inline = m[2].trim();
          if (inline) put(result, key, scalar(inline));
          else if (pos < records.length && records[pos].indent > indent)
            put(result, key, block(depth + 1, records[pos].indent));
          else put(result, key, null);
        }
        if (pos < records.length && records[pos].indent > indent)
          throw new Error("Unexpected YAML indentation at line " + records[pos].line);
      }
      return result;
    }
    const parsed = block(0, records[0].indent);
    if (pos < records.length) throw new Error("Invalid YAML indentation at line " + records[pos].line);
    return parsed;
  }
  function yamlScalar(value) {
    if (value === null) return "null";
    if (typeof value === "boolean" || typeof value === "number") {
      if (!Number.isFinite(Number(value)) && typeof value === "number") throw new Error("Non-finite JSON number.");
      return String(value);
    }
    if (typeof value === "string") return JSON.stringify(value);
    throw new Error("Expected YAML scalar.");
  }
  function toYaml(value) {
    const lines = [];
    function walk(v, indent, depth) {
      if (depth > 80) throw new Error("YAML depth limit.");
      const pad = " ".repeat(indent);
      if (Array.isArray(v)) {
        if (!v.length) {
          lines.push(pad + "[]");
          return;
        }
        for (const item of v) {
          if ((Array.isArray(item) && !item.length) || (object(item) && !Object.keys(item).length))
            lines.push(pad + "- " + (Array.isArray(item) ? "[]" : "{}"));
          else if (Array.isArray(item) || object(item)) {
            lines.push(pad + "-");
            walk(item, indent + 2, depth + 1);
          } else lines.push(pad + "- " + yamlScalar(item));
        }
      } else if (object(v)) {
        const keys = Object.keys(v);
        if (!keys.length) {
          lines.push(pad + "{}");
          return;
        }
        for (const key of keys) {
          const name = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
          const item = v[key];
          if ((Array.isArray(item) && !item.length) || (object(item) && !Object.keys(item).length))
            lines.push(pad + name + ": " + (Array.isArray(item) ? "[]" : "{}"));
          else if (Array.isArray(item) || object(item)) {
            lines.push(pad + name + ":");
            walk(item, indent + 2, depth + 1);
          } else lines.push(pad + name + ": " + yamlScalar(item));
        }
      } else lines.push(pad + yamlScalar(v));
    }
    walk(value, 0, 0);
    return lines.join("\n") + "\n";
  }
  function splitTop(s, delimiter) {
    const result = [];
    let quote = "",
      escaped = false,
      depth = 0,
      start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === "\\" && quote === '"') {
        escaped = true;
        continue;
      }
      if (quote) {
        if (c === quote) quote = "";
        continue;
      }
      if (c === '"' || c === "'") {
        quote = c;
        continue;
      }
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth--;
      else if (c === delimiter && depth === 0) {
        result.push(s.slice(start, i).trim());
        start = i + 1;
      }
      if (depth < 0) throw new Error("Unbalanced TOML value.");
    }
    if (quote || depth !== 0) throw new Error("Unbalanced TOML value.");
    result.push(s.slice(start).trim());
    return result;
  }
  function tomlValue(text) {
    const s = text.trim();
    if (s === "true") return true;
    if (s === "false") return false;
    if (/^"(?:[^"\\]|\\.)*"$/.test(s)) return JSON.parse(s);
    if (/^'[^']*'$/.test(s)) return s.slice(1, -1);
    if (/^[+-]?(?:0|[1-9][0-9_]*)(?:\.[0-9_]+)?(?:[eE][+-]?[0-9_]+)?$/.test(s)) {
      const n = Number(s.replace(/_/g, ""));
      if (!Number.isFinite(n)) throw new Error("TOML value is out of range.");
      return n;
    }
    if (s.startsWith("[") && s.endsWith("]")) {
      const body = s.slice(1, -1).trim();
      return body ? splitTop(body, ",").map(tomlValue) : [];
    }
    if (s.startsWith("{") && s.endsWith("}")) {
      const body = s.slice(1, -1).trim(),
        result = dict();
      if (body)
        for (const item of splitTop(body, ",")) {
          const pair = splitTop(item, "=");
          if (pair.length !== 2 || !pair[0]) throw new Error("Invalid TOML inline table.");
          put(result, pair[0].replace(/^"|"$/g, ""), tomlValue(pair[1]));
        }
      return result;
    }
    throw new Error("Unsupported TOML value (dates, multiline strings and special floats require a full parser).");
  }
  function parseToml(text) {
    const root = dict();
    let section = root;
    for (const [number, line] of ensure(text).replace(/\r\n?/g, "\n").split("\n").entries()) {
      const row = line.trim();
      if (!row || row.startsWith("#")) continue;
      const aot = row.match(/^\[\[([^\]]+)\]\]$/);
      const header = !aot && row.match(/^\[([^\]]+)\]$/);
      if (aot || header) {
        const bits = (aot || header)[1].split(".").map(x => x.trim().replace(/^"|"$/g, ""));
        let target = root;
        bits.forEach((part, i) => {
          if (!part || ["__proto__", "prototype", "constructor"].includes(part))
            throw new Error("Unsafe or invalid TOML section.");
          if (i === bits.length - 1 && aot) {
            if (!Object.prototype.hasOwnProperty.call(target, part)) put(target, part, []);
            if (!Array.isArray(target[part])) throw new Error("Conflicting TOML array of tables.");
            const item = dict();
            target[part].push(item);
            target = item;
          } else {
            if (!Object.prototype.hasOwnProperty.call(target, part)) put(target, part, dict());
            let next = target[part];
            if (Array.isArray(next)) next = next[next.length - 1];
            if (!object(next)) throw new Error("Conflicting TOML section.");
            target = next;
          }
        });
        section = target;
        continue;
      }
      const match = row.match(/^([A-Za-z0-9_-]+|"[^"]+")\s*=\s*(.+)$/);
      if (!match) throw new Error("Unsupported TOML syntax at line " + (number + 1));
      const key = match[1].replace(/^"|"$/g, "");
      put(section, key, tomlValue(match[2]));
    }
    return root;
  }
  function tomlScalar(value) {
    if (value === null || value === undefined)
      throw new Error("TOML does not support null; conversion would lose information.");
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error("Invalid TOML number.");
      return String(value);
    }
    if (typeof value === "boolean") return String(value);
    if (typeof value === "string") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(tomlScalar).join(", ") + "]";
    throw new Error("Nested TOML object requires a table section.");
  }
  function toToml(value) {
    if (!object(value)) throw new Error("TOML root must be an object.");
    const lines = [];
    function walk(map, parts, depth) {
      if (depth > 60) throw new Error("TOML too deeply nested.");
      const entries = Object.entries(map);
      for (const [key, item] of entries)
        if (!object(item) && !(Array.isArray(item) && item.every(object))) {
          const name = /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
          lines.push(name + " = " + tomlScalar(item));
        }
      for (const [key, item] of entries)
        if (object(item)) {
          const parts2 = parts.concat(key),
            header = parts2.map(x => (/^[A-Za-z0-9_-]+$/.test(x) ? x : JSON.stringify(x))).join(".");
          if (lines.length) lines.push("");
          lines.push("[" + header + "]");
          walk(item, parts2, depth + 1);
        } else if (Array.isArray(item) && item.every(object)) {
          const parts2 = parts.concat(key),
            header = parts2.map(x => (/^[A-Za-z0-9_-]+$/.test(x) ? x : JSON.stringify(x))).join(".");
          for (const element of item) {
            if (lines.length) lines.push("");
            lines.push("[[" + header + "]]");
            walk(element, parts2, depth + 1);
          }
        }
    }
    walk(value, [], 0);
    return lines.join("\n") + "\n";
  }
  function domParse(text) {
    ensure(text);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("DTD/entities are disabled.");
    if (typeof global.DOMParser !== "function") throw new Error("Browser DOMParser required.");
    const doc = new global.DOMParser().parseFromString(text, "application/xml");
    const error = doc.querySelector("parsererror");
    if (error || !doc.documentElement) throw new Error("Invalid XML syntax.");
    return doc;
  }
  function xmlValue(element, depth = 0) {
    if (depth > 100) throw new Error("XML nesting limit.");
    const children = [...element.children],
      attrs = [...element.attributes];
    const rawText = [...element.childNodes]
      .filter(n => n.nodeType === 3 || n.nodeType === 4)
      .map(n => n.nodeValue)
      .join("");
    if (children.length && rawText.trim())
      throw new Error("Mixed XML text and element content cannot be represented without losing ordering.");
    if (!children.length && !attrs.length) return rawText;
    const value = dict();
    if (attrs.length) {
      const map = dict();
      for (const a of attrs) put(map, a.name, a.value);
      put(value, "@attrs", map);
    }
    for (const node of children) {
      const child = xmlValue(node, depth + 1);
      if (Object.prototype.hasOwnProperty.call(value, node.tagName)) {
        if (Array.isArray(value[node.tagName])) value[node.tagName].push(child);
        else value[node.tagName] = [value[node.tagName], child];
      } else put(value, node.tagName, child);
    }
    if (rawText && !children.length) put(value, "#text", rawText);
    return value;
  }
  function xmlToJson(text) {
    const root = domParse(text).documentElement;
    const result = dict();
    put(result, root.tagName, xmlValue(root));
    return result;
  }
  function xmlEscape(value, attribute) {
    const v = String(value);
    const clean = v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return attribute ? clean.replace(/"/g, "&quot;") : clean;
  }
  function jsonToXml(value) {
    if (!object(value) || Object.keys(value).length !== 1)
      throw new Error("XML JSON root must have exactly one element.");
    function element(name, item, depth) {
      if (depth > 80) throw new Error("XML nesting limit.");
      if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(name) || /^xml/i.test(name)) throw new Error("Invalid XML tag: " + name);
      const map = object(item) ? item : null;
      let attrs = "";
      if (map && map["@attrs"]) {
        if (!object(map["@attrs"])) throw new Error("@attrs must be an object.");
        for (const [key, val] of Object.entries(map["@attrs"])) {
          if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(key)) throw new Error("Invalid XML attribute.");
          attrs += " " + key + '="' + xmlEscape(val, true) + '"';
        }
      }
      let content = "";
      if (map) {
        if (map["#text"] !== undefined) content += xmlEscape(map["#text"]);
        for (const [key, val] of Object.entries(map)) {
          if (key === "#text" || key === "@attrs") continue;
          if (Array.isArray(val)) for (const child of val) content += element(key, child, depth + 1);
          else content += element(key, val, depth + 1);
        }
      } else if (item !== null && item !== undefined) content = xmlEscape(item);
      return "<" + name + attrs + ">" + content + "</" + name + ">";
    }
    const [root, item] = Object.entries(value)[0];
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + element(root, item, 0);
  }
  function xmlFormat(text) {
    const doc = domParse(text);
    if (
      [...doc.getElementsByTagName("*")].some(
        e => [...e.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim()) && e.children.length
      )
    )
      throw new Error("XML mixed content cannot be safely indented; formatting would change text semantics.");
    function walk(node, depth) {
      const pad = "  ".repeat(depth);
      const attrs = [...node.attributes].map(a => " " + a.name + '="' + xmlEscape(a.value, true) + '"').join("");
      const children = [...node.children],
        value = [...node.childNodes]
          .filter(n => n.nodeType === 3 || n.nodeType === 4)
          .map(n => n.nodeValue)
          .join("");
      if (!children.length)
        return pad + "<" + node.tagName + attrs + ">" + xmlEscape(value) + "</" + node.tagName + ">";
      return (
        pad +
        "<" +
        node.tagName +
        attrs +
        ">\n" +
        children.map(c => walk(c, depth + 1)).join("\n") +
        "\n" +
        pad +
        "</" +
        node.tagName +
        ">"
      );
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + walk(doc.documentElement, 0);
  }
  function jsonToCsv(text) {
    const value = JSON.parse(ensure(text));
    if (!Array.isArray(value) || !value.every(object)) throw new Error("JSON to CSV expects an array of objects.");
    if (value.length > 100000) throw new Error("Too many CSV rows.");
    const columns = [...new Set(value.flatMap(Object.keys))];
    if (columns.length > 1000) throw new Error("Too many CSV columns.");
    const cell = v => {
      if (v == null) return "";
      if (typeof v === "object") throw new Error("Nested CSV cells require flattening; refusing lossy conversion.");
      const str = String(v);
      // Defensive spreadsheet-formula escaping: prefix dangerous formulas with an apostrophe.
      const safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(str) ? "'" + str : str;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    return [columns.map(cell).join(","), ...value.map(r => columns.map(k => cell(r[k])).join(","))].join("\r\n");
  }
  function parseDelimited(text, delimiter) {
    ensure(text);
    const result = [];
    let row = [],
      value = "",
      inside = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inside) {
        if (c === '"' && text[i + 1] === '"') {
          value += '"';
          i++;
          continue;
        }
        if (c === '"') {
          inside = false;
          continue;
        }
        value += c;
        continue;
      }
      if (c === '"' && !value) {
        inside = true;
        continue;
      }
      if (c === delimiter) {
        row.push(value);
        value = "";
        continue;
      }
      if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(value);
        result.push(row);
        row = [];
        value = "";
        continue;
      }
      value += c;
    }
    if (inside) throw new Error("Unterminated quoted field.");
    if (row.length || value) {
      row.push(value);
      result.push(row);
    }
    return result;
  }
  function listConvert(text, from, to) {
    const rows =
      from === "json"
        ? JSON.parse(ensure(text))
        : from === "lines"
          ? ensure(text)
              .split(/\r?\n/)
              .filter(Boolean)
              .map(x => [x])
          : parseDelimited(text, from === "tsv" ? "\t" : ",");
    if (!Array.isArray(rows)) throw new Error("Expected list/array.");
    const normalized = rows.map(x => (Array.isArray(x) ? x : [String(x)]));
    if (to === "json") return JSON.stringify(normalized, null, 2);
    if (to === "lines") {
      if (normalized.some(x => x.length !== 1))
        throw new Error("Cannot convert multi-column rows to lines without losing data.");
      return normalized.map(x => String(x[0])).join("\n");
    }
    const delimiter = to === "tsv" ? "\t" : ",";
    return normalized
      .map(row => row.map(cell => '"' + String(cell ?? "").replace(/"/g, '""') + '"').join(delimiter))
      .join("\r\n");
  }
  function convert(name, text, options = {}) {
    switch (name) {
      case "yaml-to-json":
        return JSON.stringify(parseYaml(text), null, 2);
      case "yaml-to-toml":
        return toToml(parseYaml(text));
      case "json-to-yaml":
        return toYaml(JSON.parse(ensure(text)));
      case "json-to-toml":
        return toToml(JSON.parse(ensure(text)));
      case "toml-to-json":
        return JSON.stringify(parseToml(text), null, 2);
      case "toml-to-yaml":
        return toYaml(parseToml(text));
      case "xml-to-json":
        return JSON.stringify(xmlToJson(text), null, 2);
      case "json-to-xml":
        return jsonToXml(JSON.parse(ensure(text)));
      case "json-to-csv":
        return jsonToCsv(text);
      case "xml-formatter":
        return xmlFormat(text);
      case "yaml-viewer":
        return JSON.stringify(parseYaml(text), null, 2);
      case "list-converter":
        return listConvert(text, options.from || "lines", options.to || "json");
      default:
        throw new Error("Unknown conversion: " + name);
    }
  }
  const api = {
    parseYaml,
    toYaml,
    parseToml,
    toToml,
    xmlToJson,
    jsonToXml,
    xmlFormat,
    jsonToCsv,
    listConvert,
    convert
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP1Data = api;
})(typeof globalThis === "object" ? globalThis : self);
