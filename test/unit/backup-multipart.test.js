"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { S3Client } = require("@aws-sdk/client-s3");
const { uploadFile } = require("../../services/backupMultipart");
const MiB = 1024 * 1024;
const target = { Bucket: "fixture", Key: "production/test.qit.enc" };

async function fixture(t, size) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-multipart-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "encrypted");
  const handle = await fs.open(file, "w");
  await handle.truncate(size);
  await handle.close();
  return file;
}

test("small object uses replayable PUT with acknowledged progress", async t => {
  const file = await fixture(t, 100);
  const calls = [];
  const progress = [];
  await uploadFile(
    {
      send: async command => {
        calls.push(command);
        return {};
      }
    },
    file,
    target,
    {
      progress: async (...args) => progress.push(args)
    }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].constructor.name, "PutObjectCommand");
  assert.equal(calls[0].input.Body.length, 100);
  assert.deepEqual(progress, [[100, 100]]);
});

test("multipart uses ordered parts and aborts failed transfers without completing", async t => {
  const size = 17 * MiB;
  const file = await fixture(t, size);
  for (const fail of [false, true]) {
    const calls = [],
      progress = [];
    const s3 = {
      send: async command => {
        calls.push(command);
        if (command.constructor.name === "CreateMultipartUploadCommand") return { UploadId: "upload" };
        if (command.constructor.name === "UploadPartCommand") {
          if (fail && command.input.PartNumber === 2) throw Error("network_failure");
          return { ETag: "etag-" + command.input.PartNumber };
        }
        return {};
      }
    };
    const work = uploadFile(s3, file, target, { progress: async (...args) => progress.push(args) });
    if (fail) await assert.rejects(work, /network_failure/);
    else await work;
    assert.deepEqual(
      calls.map(x => x.constructor.name),
      [
        "CreateMultipartUploadCommand",
        "UploadPartCommand",
        "UploadPartCommand",
        fail ? "AbortMultipartUploadCommand" : "CompleteMultipartUploadCommand"
      ]
    );
    assert.equal(calls[1].input.Body.length, 16 * MiB);
    assert.equal(calls[2].input.Body.length, MiB);
    assert.deepEqual(
      progress,
      fail
        ? [[16 * MiB, size]]
        : [
            [16 * MiB, size],
            [size, size]
          ]
    );
    if (!fail)
      assert.deepEqual(calls[3].input.MultipartUpload.Parts, [
        { PartNumber: 1, ETag: "etag-1" },
        { PartNumber: 2, ETag: "etag-2" }
      ]);
  }
});

test("real SDK retries a transient part failure with the same bytes, upload ID and part number", async t => {
  const file = await fixture(t, 17 * MiB);
  const attempts = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    let bytes = 0;
    for await (const chunk of req) bytes += chunk.length;
    const part = url.searchParams.get("partNumber");
    if (part) {
      attempts.push({ part, bytes, id: url.searchParams.get("uploadId") });
      if (attempts.length === 1) {
        res.writeHead(503, { "Content-Type": "application/xml" });
        return res.end("<Error><Code>SlowDown</Code><Message>Retry</Message></Error>");
      }
      res.setHeader("ETag", '"part-' + part + '"');
      return res.end();
    }
    res.setHeader("Content-Type", "application/xml");
    if (url.searchParams.has("uploads"))
      return res.end(
        "<InitiateMultipartUploadResult><UploadId>fixture-upload</UploadId></InitiateMultipartUploadResult>"
      );
    return res.end("<CompleteMultipartUploadResult><ETag>done</ETag></CompleteMultipartUploadResult>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const s3 = new S3Client({
    endpoint: "http://127.0.0.1:" + server.address().port,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: "fixture", secretAccessKey: "fixture" },
    requestChecksumCalculation: "WHEN_REQUIRED",
    maxAttempts: 4
  });
  t.after(() => {
    s3.destroy();
    server.closeAllConnections();
    server.close();
  });
  await uploadFile(s3, file, target);
  assert.deepEqual(attempts, [
    { part: "1", bytes: 16 * MiB, id: "fixture-upload" },
    { part: "1", bytes: 16 * MiB, id: "fixture-upload" },
    { part: "2", bytes: MiB, id: "fixture-upload" }
  ]);
});
