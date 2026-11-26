"use strict";
const yazl = require("yazl");
const AppError = require("../appError");
const redaction = require("./redaction");

const MAX_DIAGNOSTIC_BYTES = 512 * 1024;
const MAX_ARCHIVE_BYTES = 768 * 1024;
const README = [
  "Task Center diagnostics archive",
  "",
  "This archive contains sanitized Task Center projection data only. Native logs, host files, request bodies, and artifacts are not collected.",
  "Each authorized request regenerates this archive in memory; it is never written to server disk or DB, and no temporary file or download token is retained.",
  "The HTTP response disables caching. There is no server-side stored artifact to expire; any downloaded copy is recipient-managed.",
  "Treat the downloaded copy as sensitive and remove it according to your organization's retention policy."
].join("\n");

function archiveEntries(diagnostic) {
  if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic))
    throw new AppError(400, "errors.validation");
  const sanitized = redaction.sanitizeValue(diagnostic);
  const json = Buffer.from(JSON.stringify(sanitized, null, 2) + "\n", "utf8");
  if (json.length > MAX_DIAGNOSTIC_BYTES) throw new AppError(413, "errors.validation");
  return [
    { name: "task-diagnostics.json", buffer: json },
    { name: "README.txt", buffer: Buffer.from(README + "\n", "utf8") }
  ];
}

async function build(diagnostic) {
  const entries = archiveEntries(diagnostic);
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const chunks = [];
    let byteLength = 0;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(error);
    };
    zip.outputStream.on("data", chunk => {
      if (settled) return;
      byteLength += chunk.length;
      if (byteLength > MAX_ARCHIVE_BYTES) {
        fail(new AppError(413, "errors.validation"));
        zip.outputStream.destroy();
        return;
      }
      chunks.push(chunk);
    });
    zip.outputStream.once("error", fail);
    zip.outputStream.once("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, byteLength));
    });
    try {
      const mtime = diagnostic.generatedAt ? new Date(diagnostic.generatedAt) : new Date();
      const safeMtime = Number.isFinite(mtime.getTime()) ? mtime : new Date();
      for (const entry of entries)
        zip.addBuffer(entry.buffer, entry.name, {
          mtime: safeMtime,
          mode: 0o100600,
          compress: true,
          compressionLevel: 6
        });
      zip.end();
    } catch (error) {
      fail(error);
    }
  });
}

module.exports = { build, archiveEntries, MAX_DIAGNOSTIC_BYTES, MAX_ARCHIVE_BYTES, README };
