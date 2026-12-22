"use strict";
// Read the first Open XML worksheet without extracting archive paths or evaluating formulas.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { crc32 } = require("node:zlib");
const { SaxesParser } = require("saxes");
const yauzl = require("yauzl");
const yazl = require("yazl");
const { check } = require("./databaseJobs");
const MAX_COLUMNS = 128,
  XML_LIMIT = 256 * 1024 * 1024;
const SHEET = "xl/worksheets/sheet1.xml",
  STRINGS = "xl/sharedStrings.xml";

async function* xml(zip, entry, shared, strings) {
  const input = await zip.openReadStreamPromise(entry);
  const parser = new SaxesParser();
  const rows = [];
  const utf8 = new TextDecoder("utf8", { fatal: true });
  const local = name => name.split(":").at(-1);
  let row = null,
    cell = null,
    reading = false,
    text = "",
    bytes = 0,
    depth = 0,
    sum = 0,
    num = 0,
    total = 0;
  parser.on("doctype", () => check(false));
  parser.on("opentag", node => {
    check(++depth <= 48);
    const tag = local(node.name);
    if (shared) {
      if (tag === "si") text = "";
      if (tag === "t") reading = true;
      return;
    }
    if (tag === "row") {
      check(!row);
      const line = Number(node.attributes.r || num + 1);
      check(Number.isInteger(line) && line > num && line <= 1048576);
      num = line;
      row = { line, cells: [] };
    } else if (tag === "c" && row) {
      check(!cell);
      const ref = node.attributes.r;
      let index = row.cells.length;
      if (ref) {
        check(/^[A-Z]{1,3}\d+$/.test(ref));
        index = 0;
        for (const ch of ref.match(/^[A-Z]+/)[0]) index = index * 26 + ch.charCodeAt(0) - 64;
        index--;
      }
      check(index >= row.cells.length && index < MAX_COLUMNS);
      cell = { index, type: node.attributes.t || "n" };
      text = "";
    } else if (cell && (tag === "v" || tag === "t")) reading = true;
    else if (cell && tag === "f") row.error = "formula";
  });
  function read(value) {
    if (reading) {
      text += value;
      check(text.length <= 32767, 413);
    }
  }
  parser.on("text", read);
  parser.on("cdata", read);
  parser.on("closetag", node => {
    const tag = local(node.name);
    depth--;
    if (tag === "t" || tag === "v") reading = false;
    if (shared) {
      if (tag === "si") {
        total += Buffer.byteLength(text);
        check(total <= 16 * 1024 * 1024 && strings.length < 300000, 413);
        strings.push(text);
      }
      return;
    }
    if (tag === "c" && cell) {
      let value = text;
      if (cell.type === "s") {
        check(/^\d+$/.test(text) && Number(text) < strings.length);
        value = strings[Number(text)];
      } else if (cell.type === "b") value = text === "1" ? "true" : "false";
      else if (cell.type === "e") row.error = "cell";
      while (row.cells.length < cell.index) row.cells.push("");
      row.cells.push(value);
      cell = null;
    } else if (tag === "row" && row) {
      if (row.cells.length) rows.push(row);
      row = null;
    }
  });
  for await (const block of input) {
    bytes += block.length;
    check(bytes <= XML_LIMIT, 413);
    sum = crc32(block, sum);
    parser.write(utf8.decode(block, { stream: true }));
    yield* rows.splice(0);
  }
  parser.write(utf8.decode()).close();
  check(sum === entry.crc32 && bytes === entry.uncompressedSize);
  yield* rows;
}
async function* readSheet(input, { maxXml = XML_LIMIT } = {}) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "database-sheet-"));
  const file = path.join(dir, "input.xlsx");
  let zip;
  try {
    await pipeline(Readable.from(input), fs.createWriteStream(file, { mode: 0o600, flags: "wx" }));
    zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false, validateEntrySizes: true });
    check(zip.entryCount <= 2048, 413);
    const entries = new Map();
    let size = 0;
    for await (const entry of zip.eachEntry()) {
      size += entry.uncompressedSize;
      check(size <= Math.min(maxXml, XML_LIMIT) && !entry.isEncrypted() && !entries.has(entry.fileName), 413);
      entries.set(entry.fileName, entry);
    }
    check(entries.has(SHEET));
    const strings = [];
    if (entries.has(STRINGS)) {
      check(entries.get(STRINGS).uncompressedSize <= 32 * 1024 * 1024, 413);
      for await (const unexpected of xml(zip, entries.get(STRINGS), true, strings)) check(!unexpected);
    }
    yield* xml(zip, entries.get(SHEET), false, strings);
  } finally {
    zip?.close();
    await fs.promises.unlink(file).catch(() => {});
    await fs.promises.rmdir(dir).catch(() => {});
  }
}
function column(index) {
  let name = "";
  for (++index; index > 0; index = Math.floor((index - 1) / 26))
    name = String.fromCharCode(65 + ((index - 1) % 26)) + name;
  return name;
}
function escapeXml(value) {
  check(value.length <= 32767 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), 413);
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\r", "&#13;");
}
const ns = "http://schemas.openxmlformats.org";
const doc = ns + "/officeDocument/2006/relationships";
const types = ns + "/package/2006/content-types";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const main = ns + "/spreadsheetml/2006/main";
const relationships = (kind, dest) =>
  '<Relationships xmlns="' +
  ns +
  '/package/2006/relationships"><Relationship Id="rId1" Type="' +
  doc +
  "/" +
  kind +
  '" Target="' +
  dest +
  '"/></Relationships>';
async function* sheet(rows) {
  yield '<worksheet xmlns="' + main + '"><sheetData>';
  let i = 0;
  for await (const values of rows) {
    i++;
    yield '<row r="' +
      i +
      '">' +
      values
        .map(
          (v, j) =>
            '<c r="' + column(j) + i + '" t="inlineStr"><is><t xml:space="preserve">' + escapeXml(v) + "</t></is></c>"
        )
        .join("") +
      "</row>";
  }
  yield "</sheetData></worksheet>";
}
async function* writeSheet(rows) {
  const zip = new yazl.ZipFile();
  const part = (name, value) => zip.addBuffer(Buffer.from(value), name);
  part(
    "[Content_Types].xml",
    '<Types xmlns="' +
      types +
      '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
      mime +
      'sheet.main+xml"/><Override PartName="/' +
      SHEET +
      '" ContentType="' +
      mime +
      'worksheet+xml"/></Types>'
  );
  part("_rels/.rels", relationships("officeDocument", "xl/workbook.xml"));
  part(
    "xl/workbook.xml",
    '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      doc +
      '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>'
  );
  part("xl/_rels/workbook.xml.rels", relationships("worksheet", "worksheets/sheet1.xml"));
  const data = Readable.from(sheet(rows));
  const fail = error => zip.outputStream.destroy(error);
  zip.on("error", fail);
  data.on("error", fail);
  zip.addReadStream(data, SHEET);
  zip.end();
  try {
    yield* zip.outputStream;
  } finally {
    data.destroy();
    zip.outputStream.destroy();
  }
}
module.exports = { readSheet, writeSheet, MAX_COLUMNS };
