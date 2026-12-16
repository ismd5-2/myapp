"use strict";
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGzip, createGunzip } = require("node:zlib");
const { parse } = require("csv-parse");
const { EJSON, serialize, BSONValue, Decimal128, Double, Int32, Long, ObjectId, Binary } = require("bson");
const { check } = require("./databaseJobs");
const { readSheet, writeSheet, MAX_COLUMNS } = require("./databaseSpreadsheet");
const { createHash } = require("node:crypto");

const MAX_ROW = 256 * 1024;
const MAX_PLAIN = 256 * 1024 * 1024;
const TYPES = ["keep", "string", "number", "int", "long", "decimal", "boolean", "objectId", "date", "json"];
const FORMATS = ["json", "jsonl", "csv", "xlsx"];
const hash = data => createHash("sha256").update(data).digest("hex");
function format(input) {
  check(
    FORMATS.includes(input.format) &&
      [false, true, undefined].includes(input.gzip) &&
      !(input.gzip && input.format === "xlsx")
  );
  return { format: input.format, gzip: !!input.gzip };
}
function key(name) {
  check(
    typeof name === "string" &&
      name.trim() &&
      name.length <= 120 &&
      !/[.$\u0000]/.test(name) &&
      !["__proto__", "prototype", "constructor", "_bsontype"].includes(name)
  );
  return name;
}
function mapping(input = []) {
  check(Array.isArray(input) && input.length <= MAX_COLUMNS);
  const names = new Set();
  return input.map(entry => {
    check(
      entry &&
        typeof entry.from === "string" &&
        entry.from.length > 0 &&
        entry.from.length <= 120 &&
        TYPES.includes(entry.type) &&
        !names.has(entry.to)
    );
    names.add(entry.to);
    return { from: entry.from, to: key(entry.to), type: entry.type };
  });
}
function validValue(value, depth = 0) {
  check(depth <= 24);
  if (value == null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    check(Number.isFinite(value));
    return;
  }
  if (value instanceof Date) {
    check(Number.isFinite(+value));
    return;
  }
  if (value instanceof BSONValue) {
    check(
      value instanceof ObjectId ||
        value instanceof Decimal128 ||
        value instanceof Long ||
        value instanceof Double ||
        value instanceof Int32 ||
        value instanceof Binary
    );
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) validValue(item, depth + 1);
    return;
  }
  check(value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
  for (const [name, item] of Object.entries(value)) {
    key(name);
    validValue(item, depth + 1);
  }
}
function guardJson(value, depth = 0) {
  check(depth <= 24);
  if (typeof value === "number")
    check(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)));
  if (value === null || typeof value !== "object") return;
  const keys = Object.keys(value);
  const typed = keys.find(name => name.startsWith("$"));
  if (typed) {
    check(
      keys.length === 1 &&
        ["$numberLong", "$numberInt", "$numberDouble", "$numberDecimal", "$oid", "$date", "$binary"].includes(typed)
    );
    const raw = value[typed];
    if (typed === "$numberLong")
      check(typeof raw === "string" && /^-?(0|[1-9]\d{0,18})$/.test(raw) && Long.fromString(raw).toString() === raw);
    if (typed === "$numberInt") check(typeof raw === "string" && String(Number(raw) | 0) === raw);
    if (typed === "$numberDouble") check(typeof raw === "string" && raw.trim() && Number.isFinite(Number(raw)));
    if (typed === "$oid") check(typeof raw === "string" && /^[a-f0-9]{24}$/i.test(raw));
    if (typed === "$date") check(typeof raw === "string" || raw?.$numberLong !== undefined);
  }
  for (const name of keys) {
    check(!["__proto__", "prototype", "constructor", "_bsontype"].includes(name));
    guardJson(value[name], depth + 1);
  }
}
function ejson(text) {
  const raw = JSON.parse(text);
  guardJson(raw);
  return EJSON.deserialize(raw, { relaxed: false });
}
function convert(value, type) {
  if (type === "keep") return value;
  check(
    value !== null &&
      value !== undefined &&
      (typeof value !== "object" || value instanceof BSONValue || value instanceof Date)
  );
  const text = String(value);
  switch (type) {
    case "string":
      return text;
    case "number":
      check(text.trim() && Number.isFinite(Number(text)));
      return new Double(Number(text));
    case "int":
      check(String(Number(text) | 0) === text);
      return new Int32(Number(text));
    case "long":
      check(/^-?(0|[1-9]\d{0,18})$/.test(text) && Long.fromString(text).toString() === text);
      return Long.fromString(text);
    case "decimal":
      return Decimal128.fromString(text);
    case "objectId":
      check(/^[a-f0-9]{24}$/i.test(text));
      return new ObjectId(text);
    case "boolean":
      check(["true", "false", "1", "0"].includes(text));
      return ["true", "1"].includes(text);
    case "date": {
      if (value instanceof Date) return value;
      check(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(text));
      const date = new Date(text);
      check(Number.isFinite(+date) && date.toISOString().startsWith(text.slice(0, 19)));
      return date;
    }
    case "json":
      return ejson(text);
    default:
      check(false);
  }
}
function normalize(raw, columns, seed) {
  check(raw && typeof raw === "object" && !Array.isArray(raw) && !(raw instanceof BSONValue) && !(raw instanceof Date));
  let doc = raw;
  if (columns.length) {
    doc = Object.create(null);
    for (const { from, to, type } of columns) {
      check(Object.hasOwn(raw, from));
      doc[to] = convert(raw[from], type);
    }
  }
  check(Object.keys(doc).length);
  if (!Object.hasOwn(doc, "_id")) doc._id = new ObjectId(hash(seed).slice(0, 24));
  check(doc._id != null && !Array.isArray(doc._id));
  validValue(doc);
  // MongoDB places _id first on insert. Hash the same BSON layout before and after.
  doc = { _id: doc._id, ...doc };
  check(serialize(doc).length <= MAX_ROW, 413);
  return doc;
}
// Attach the pipeline error handler before iterating. A corrupt GZIP trailer
// or malformed CSV must reject this job without an unhandled stream error.
async function* transformStream(input, transform) {
  const completion = pipeline(Readable.from(input, { objectMode: false }), transform).then(
    () => null,
    error => error
  );
  try {
    for await (const chunk of transform) yield chunk;
    const failure = await completion;
    if (failure) throw failure;
  } finally {
    transform.destroy();
    await completion;
  }
}
async function* limited(input) {
  let size = 0;
  for await (const block of input) {
    size += block.length;
    check(size <= MAX_PLAIN, 413);
    yield block;
  }
}
async function* textChunks(input) {
  const reader = new TextDecoder("utf8", { fatal: true });
  for await (const block of input) yield reader.decode(block, { stream: true });
  yield reader.decode();
}
// Split a top-level JSON array at commas outside strings and nested values.
// JSON.parse still validates every item. Never accumulate the whole array.
async function* objects(input) {
  let opened = false,
    closed = false,
    quoted = false,
    escaped = false,
    depth = 0,
    previous = "",
    index = 0;
  for await (const text of textChunks(input)) {
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (!opened || closed) {
        if (!/[ \t\r\n]/.test(ch)) {
          check(!opened && ch === "[");
          opened = true;
        }
        start = i + 1;
        continue;
      }
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "{" || ch === "[") check(++depth <= 25);
      else if (depth === 0 && (ch === "," || ch === "]")) {
        const item = (previous + text.slice(start, i)).trim();
        check(item || (ch === "]" && index === 0));
        if (item) yield { line: ++index, text: item };
        closed = ch === "]";
        start = i + 1;
        previous = "";
      } else if (ch === "}" || ch === "]") check(--depth >= 0);
    }
    previous += text.slice(start);
    check(previous.length <= MAX_ROW * 3, 413);
  }
  check(opened && closed);
}
async function* lines(input) {
  let pending = "",
    line = 0;
  for await (const block of textChunks(input)) {
    const chunks = (pending + block).split("\n");
    pending = chunks.pop();
    for (const text of chunks) {
      line++;
      if (text.trim()) yield { line, text };
    }
    check(pending.length <= MAX_ROW * 3, 413);
  }
  if (pending.trim()) yield { line: line + 1, text: pending };
}
async function* csv(input) {
  const rows = transformStream(
    input,
    parse({ bom: true, relax_column_count: true, skip_empty_lines: true, max_record_size: MAX_ROW, info: true })
  );
  for await (const { record, info } of rows) yield { line: info.lines, cells: record };
}
async function* records(input, options, seed) {
  const stream = options.gzip ? transformStream(input, createGunzip()) : input;
  const source = limited(stream);
  const sheet = options.format === "xlsx" || options.format === "csv";
  const data = sheet
    ? options.format === "xlsx"
      ? readSheet(source)
      : csv(source)
    : options.format === "json"
      ? objects(source)
      : lines(source);
  let headers;
  for await (const row of data) {
    if (sheet && !headers) {
      check(
        !row.error && row.cells.length <= MAX_COLUMNS && row.cells.every(v => v.trim().length > 0 && v.length <= 120)
      );
      headers = row.cells;
      check(new Set(headers).size === headers.length && options.mapping.every(column => headers.includes(column.from)));
      continue;
    }
    let { line, error } = row;
    let doc;
    if (!error) {
      try {
        if (sheet)
          check(
            row.cells.length <= headers.length && (options.format !== "csv" || row.cells.length === headers.length)
          );
        else check(Buffer.byteLength(row.text) <= MAX_ROW * 3, 413);
        const raw = sheet ? Object.fromEntries(headers.map((name, i) => [name, row.cells[i] ?? ""])) : ejson(row.text);
        doc = normalize(raw, options.mapping, seed + ":" + line);
      } catch (e) {
        error = e.statusCode === 413 ? "size" : e instanceof SyntaxError ? "json" : "type";
      }
    }
    yield error ? { line, error } : { line, doc };
  }
}
function display(value) {
  if (value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object" && !(value instanceof BSONValue))
    return EJSON.stringify(value, { relaxed: false });
  return String(value);
}
async function* spreadsheet(rows, fields) {
  yield fields;
  for await (const doc of rows) yield fields.map(key => display(doc[key]));
}
function csvCell(text) {
  const safe = /^[\t\r\n]|^\s*[=+@-]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
async function* output(rows, { format, fields }) {
  if (format === "xlsx") {
    yield* writeSheet(spreadsheet(rows, fields));
    return;
  }
  if (format === "csv") {
    for await (const row of spreadsheet(rows, fields)) yield Buffer.from(row.map(csvCell).join(",") + "\r\n");
    return;
  }
  const array = format === "json";
  if (array) yield Buffer.from("[");
  let first = true;
  for await (const doc of rows) {
    const text = EJSON.stringify(doc, { relaxed: false });
    yield Buffer.from(array ? (first ? "" : ",") + text : text + "\n");
    first = false;
  }
  if (array) yield Buffer.from("]\n");
}
function encode(rows, options) {
  const bytes = output(rows, options);
  return options.gzip ? transformStream(bytes, createGzip()) : bytes;
}
module.exports = { format, mapping, normalize, records, encode, hash, MAX_ROW, MAX_PLAIN, MAX_COLUMNS };
