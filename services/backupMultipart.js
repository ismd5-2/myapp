const fs = require("node:fs/promises");
const {
  PutObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand
} = require("@aws-sdk/client-s3");

const MiB = 1024 * 1024;
const DEFAULT_PART = 16 * MiB;
const MAX_PART = 5 * 1024 * MiB;
const MAX_PARTS = 10000;

// A bounded, replayable buffer allows the SDK to retry transient part failures.
// The same upload ID and part number are used for retries; no partially
// uploaded object is visible until CompleteMultipartUpload succeeds.
async function uploadFile(s3, file, target, { signal, progress = async () => {}, assertLease = () => {} } = {}) {
  const handle = await fs.open(file, "r");
  let uploadId;
  const send = (command, timeout = 120000) => {
    assertLease();
    const deadline = AbortSignal.timeout(timeout);
    return s3.send(command, { abortSignal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  };
  try {
    const { size } = await handle.stat();
    const partSize = Math.max(DEFAULT_PART, Math.ceil(size / MAX_PARTS / MiB) * MiB);
    // Keep memory bounded even for unusually large archives.
    if (partSize > Math.min(MAX_PART, 128 * MiB)) throw new Error("offsite_archive_too_large");
    async function read(position, length) {
      const body = Buffer.allocUnsafe(length);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(body, offset, length - offset, position + offset);
        if (!bytesRead) throw new Error("offsite_archive_changed");
        offset += bytesRead;
      }
      return body;
    }
    if (size <= partSize) {
      const Body = await read(0, size);
      await send(new PutObjectCommand({ ...target, Body, ContentLength: size }));
      await progress(size, size);
      return;
    }
    const { Bucket, Key } = target;
    const created = await send(new CreateMultipartUploadCommand(target));
    uploadId = created.UploadId;
    if (!uploadId) throw new Error("offsite_missing_upload_id");
    const parts = [];
    for (let position = 0; position < size; position += partSize) {
      const PartNumber = parts.length + 1;
      const Body = await read(position, Math.min(partSize, size - position));
      const result = await send(
        new UploadPartCommand({ Bucket, Key, UploadId: uploadId, PartNumber, Body, ContentLength: Body.length })
      );
      if (!result.ETag) throw new Error("offsite_missing_part_etag");
      parts.push({ PartNumber, ETag: result.ETag });
      await progress(position + Body.length, size);
    }
    await send(
      new CompleteMultipartUploadCommand({ Bucket, Key, UploadId: uploadId, MultipartUpload: { Parts: parts } })
    );
    uploadId = undefined;
  } finally {
    if (uploadId) {
      // Cleanup is independent of the cancelled work signal. A bucket lifecycle
      // rule is the fallback if the process dies or the provider is unreachable.
      await s3
        .send(new AbortMultipartUploadCommand({ Bucket: target.Bucket, Key: target.Key, UploadId: uploadId }), {
          abortSignal: AbortSignal.timeout(30000)
        })
        .catch(() => {});
    }
    await handle.close();
  }
}

module.exports = { uploadFile };
