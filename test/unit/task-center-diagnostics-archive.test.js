"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const yauzl = require("yauzl");
const diagnosticsArchive = require("../../services/tasks/diagnosticsArchive");

function unzip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const files = Object.create(null);
      zip.on("error", reject);
      zip.on("entry", entry => {
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return reject(streamError);
          const chunks = [];
          stream.on("error", reject);
          stream.on("data", chunk => chunks.push(chunk));
          stream.on("end", () => {
            files[entry.fileName] = Buffer.concat(chunks).toString("utf8");
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => resolve(files));
      zip.readEntry();
    });
  });
}

test("diagnostics ZIP contains only bounded sanitized projection JSON and a no-retention README", async () => {
  const archive = await diagnosticsArchive.build({
    schemaVersion: 1,
    generatedAt: "2026-11-25T00:00:00.000Z",
    task: {
      id: "0123456789abcdef01234567",
      status: "failed",
      title: "Worker failed with Bearer secret-value",
      metadata: { password: "never-include-this", stage: "verify" }
    },
    events: [{ message: "API key=not-for-export", metadata: { safe: "visible" } }],
    steps: [],
    truncated: false
  });
  const files = await unzip(archive);
  assert.deepEqual(Object.keys(files).sort(), ["README.txt", "task-diagnostics.json"]);
  const diagnostic = JSON.parse(files["task-diagnostics.json"]);
  const serialized = JSON.stringify(diagnostic);
  assert.equal(diagnostic.task.metadata.password, "[REDACTED]");
  assert.doesNotMatch(serialized, /secret-value|never-include-this|not-for-export/);
  assert.match(files["README.txt"], /regenerates this archive in memory/);
  assert.match(files["README.txt"], /no server-side stored artifact to expire/);
  assert.ok(archive.length <= diagnosticsArchive.MAX_ARCHIVE_BYTES);
});

test("diagnostics ZIP rejects malformed and oversized reports before compression", () => {
  assert.throws(
    () => diagnosticsArchive.archiveEntries(null),
    error => error.statusCode === 400
  );
  const oversized = {};
  for (let index = 0; index < 50; index++)
    oversized["field" + index] = Array.from({ length: 50 }, () => "x".repeat(1200));
  assert.throws(
    () => diagnosticsArchive.archiveEntries(oversized),
    error => error.statusCode === 413 && error.i18nKey === "errors.validation"
  );
});
