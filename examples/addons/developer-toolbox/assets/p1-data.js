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
  function standards() {
    const bundle = global.DeveloperToolboxP1Standards;
    if (!bundle || !bundle.yamlValue || !bundle.tomlValue)
      throw new Error("Standards engine unavailable. Reload the P1 tool.");
    return bundle;
  }
  function parseYaml(text) {
    return standards().yamlValue(ensure(text));
  }
  function toYaml(value) {
    return standards().yamlOutput(value);
  }
  function parseToml(text) {
    return standards().tomlValue(ensure(text));
  }
  function toToml(value) {
    return standards().tomlOutput(value);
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
    if ([...element.childNodes].some(node => [4, 7, 8].includes(node.nodeType)))
      throw new Error("CDATA, comments and processing instructions require Preserve structure (AST) mode.");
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
    const doc = domParse(text);
    if ([...doc.childNodes].some(node => [7, 8].includes(node.nodeType)))
      throw new Error("XML document comments/PIs require Preserve structure (AST) mode.");
    const root = doc.documentElement;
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
      [...doc.childNodes].some(node => [7, 8].includes(node.nodeType)) ||
      [...doc.getElementsByTagName("*")].some(e => [...e.childNodes].some(n => [4, 7, 8].includes(n.nodeType)))
    )
      throw new Error("Formatting would discard comments, CDATA or PIs. Use XML AST mode instead.");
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
  /* Structure-preserving XML AST. It is not a byte-for-byte XML serializer. */
  function xmlToAst(text) {
    const doc = domParse(text);
    const declaration = /^\s*<\?xml\b[^?]{0,200}\?>/i.test(text);
    let nodes = 0;
    function walk(node, depth) {
      if (++nodes > 100000 || depth > 100) throw new Error("XML AST complexity limit.");
      switch (node.nodeType) {
        case 1:
          return {
            type: "element",
            name: node.nodeName,
            namespace: node.namespaceURI || null,
            attributes: [...node.attributes].map(a => ({
              name: a.name,
              namespace: a.namespaceURI || null,
              value: a.value
            })),
            children: [...node.childNodes].map(c => walk(c, depth + 1))
          };
        case 3:
          return { type: "text", value: node.nodeValue };
        case 4:
          return { type: "cdata", value: node.nodeValue };
        case 8:
          return { type: "comment", value: node.nodeValue };
        case 7:
          return { type: "processing-instruction", name: node.target, value: node.data };
        default:
          throw new Error("Unsupported XML node type: " + node.nodeType);
      }
    }
    return { $format: "quangit-xml-ast-v1", declaration, nodes: [...doc.childNodes].map(n => walk(n, 0)) };
  }
  function astToXml(value) {
    if (!object(value) || value.$format !== "quangit-xml-ast-v1" || !Array.isArray(value.nodes))
      throw new Error("Expected QuangIT XML AST v1 JSON.");
    if (typeof global.DOMParser !== "function" || typeof global.XMLSerializer !== "function")
      throw new Error("Browser XML DOM APIs required.");
    const doc = new global.DOMParser().parseFromString("<_placeholder/>", "application/xml");
    doc.removeChild(doc.documentElement);
    let nodes = 0;
    function walk(value, depth) {
      if (++nodes > 100000 || depth > 100) throw new Error("XML AST complexity limit.");
      if (!object(value) || typeof value.type !== "string") throw new Error("Invalid XML AST node.");
      if (value.type === "element") {
        if (
          typeof value.name !== "string" ||
          value.name.length > 256 ||
          !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(value.name)
        )
          throw new Error("Invalid XML element name.");
        if (!Array.isArray(value.attributes) || !Array.isArray(value.children))
          throw new Error("Invalid XML element contents.");
        const element = doc.createElementNS(value.namespace || null, value.name);
        for (const a of value.attributes) {
          if (
            !object(a) ||
            typeof a.name !== "string" ||
            typeof a.value !== "string" ||
            !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(a.name)
          )
            throw new Error("Invalid XML attribute.");
          element.setAttributeNS(a.namespace || null, a.name, a.value);
        }
        for (const c of value.children) element.appendChild(walk(c, depth + 1));
        return element;
      }
      if (typeof value.value !== "string") throw new Error("Invalid XML AST text.");
      if (value.type === "text") return doc.createTextNode(value.value);
      if (value.type === "cdata") return doc.createCDATASection(value.value);
      if (value.type === "comment") return doc.createComment(value.value);
      if (value.type === "processing-instruction") {
        if (typeof value.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(value.name))
          throw new Error("Invalid XML processing instruction name.");
        return doc.createProcessingInstruction(value.name, value.value);
      }
      throw new Error("Unsupported XML AST node type.");
    }
    for (const item of value.nodes) doc.appendChild(walk(item, 0));
    if (!doc.documentElement) throw new Error("XML AST must contain a root element.");
    return (
      (value.declaration ? '<?xml version="1.0" encoding="UTF-8"?>\n' : "") +
      new global.XMLSerializer().serializeToString(doc)
    );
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
        return JSON.stringify(options.xmlMode === "preserve" ? xmlToAst(text) : xmlToJson(text), null, 2);
      case "json-to-xml":
        return options.xmlMode === "preserve"
          ? astToXml(JSON.parse(ensure(text)))
          : jsonToXml(JSON.parse(ensure(text)));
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
  function convertDetailed(name, text, options = {}) {
    const warnings = [];
    if (["toml-to-json", "toml-to-yaml"].includes(name) && standards().typedToml(parseToml(text)))
      warnings.push("TOML date/time values are represented as ISO strings; type information may be lost in JSON/YAML.");
    if (["xml-to-json", "json-to-xml"].includes(name)) {
      if (options.xmlMode === "preserve")
        warnings.push(
          "AST mode preserves XML node structure, not original whitespace in declarations or byte-for-byte formatting."
        );
      else
        warnings.push(
          "Compact XML mapping may be lossy for namespaces, comments and mixed content. Use Preserve structure (AST) when needed."
        );
    }
    return { text: convert(name, text, options), warnings };
  }
  const api = {
    parseYaml,
    toYaml,
    parseToml,
    toToml,
    xmlToJson,
    jsonToXml,
    xmlFormat,
    xmlToAst,
    astToXml,
    jsonToCsv,
    listConvert,
    convert,
    convertDetailed
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP1Data = api;
})(typeof globalThis === "object" ? globalThis : self);
