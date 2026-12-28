module.exports = host => {
  const { Transform } = require("node:stream");
  const { finished, pipeline } = require("node:stream/promises");
  const { ManagedFile: File, ManagedUpload: Upload } = host.models;
  const { AppError, manager } = host.services;
  const bucket = () =>
    new host.mongoose.mongo.GridFSBucket(host.mongoose.connection.db, {
      bucketName: "managedfileblobs",
      chunkSizeBytes: 255 * 1024
    });
  const discard = async (blob, check = () => {}) => {
    // delete() can reject when an interrupted stream never wrote its files metadata.
    const db = host.mongoose.connection.db;
    check();
    await db.collection("managedfileblobs.chunks").deleteMany({ files_id: blob });
    check();
    await db.collection("managedfileblobs.files").deleteOne({ _id: blob });
  };
  async function upload(user, input, request, guard = { assertLease() {} }) {
    const owner = user._id;
    const name = host.service.name(input.name);
    const folder = await host.service.existingFolder(owner, input.folder || "");
    const key = String(request.get("x-upload-id") || require("node:crypto").randomUUID());
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(key)) throw new AppError(400, "errors.validation");
    const previous = await File.findOne({ owner, uploadKey: key }).select("-data -blob");
    if (previous) {
      if (
        previous.name !== name ||
        previous.folder !== folder ||
        (request.get("content-length") && Number(request.get("content-length")) !== previous.bytes)
      )
        throw new AppError(409, "errors.conflict");
      request.resume();
      return previous;
    }
    const quota = await host.service.usage(owner, user);
    const maxUpload = host.limits.get("uploadBytes", 32 * 1024 * 1024, user);
    const declared = Number(request.get("content-length"));
    if (quota.maxItems && quota.count >= quota.maxItems) throw new AppError(409, "files.quota");
    if (
      Number.isFinite(declared) &&
      ((maxUpload && declared > maxUpload) ||
        (quota.maxFile && declared > quota.maxFile) ||
        (quota.maxBytes && quota.bytes + declared > quota.maxBytes))
    )
      throw new AppError(413, "files.file_too_large");
    const blob = new host.mongoose.Types.ObjectId();
    const attempt = await Upload.create({ owner, key, blob, expiresAt: new Date(Date.now() + 86400000) });
    let bytes = 0,
      committed = false;
    const check = new Transform({
      transform(chunk, _encoding, done) {
        try {
          manager.assertLease();
          guard.assertLease();
          bytes += chunk.length;
          if (
            !Number.isSafeInteger(bytes) ||
            (maxUpload && bytes > maxUpload) ||
            (quota.maxFile && bytes > quota.maxFile)
          )
            throw new AppError(413, "files.file_too_large");
          if (quota.maxBytes && quota.bytes + bytes > quota.maxBytes) throw new AppError(409, "files.quota");
          done(null, chunk);
        } catch (error) {
          done(error);
        }
      }
    });
    try {
      // A client can leave while authorization, quotas or Upload.create are
      // pending. The aborted event will not be replayed for a late listener.
      if (request.aborted || request.destroyed) throw new AppError(400, "files.upload_cancelled");
      const output = bucket().openUploadStreamWithId(blob, name, {
        metadata: { owner: String(owner), upload: String(attempt._id) }
      });
      // Keep the request socket available for a structured quota error. pipeline(request, ...)
      // would destroy it before the HTTP error handler can send its response.
      const aborted = () => check.destroy(new AppError(400, "files.upload_cancelled"));
      request.once("aborted", aborted);
      request.once("error", aborted);
      request.pipe(check);
      try {
        await pipeline(check, output);
      } finally {
        request.off("aborted", aborted);
        request.off("error", aborted);
        request.unpipe(check);
        request.resume();
      }
      if (!bytes) throw new AppError(400, "errors.validation");
      if (Number.isFinite(declared) && declared !== bytes) throw new AppError(400, "errors.validation");
      manager.assertLease();
      guard.assertLease();
      const item = await File.create({ owner, name, folder, kind: "file", bytes, blob, uploadKey: key });
      committed = true;
      await Upload.deleteOne({ _id: attempt._id }).catch(() => {});
      const result = item.toObject();
      delete result.blob;
      delete result.data;
      return result;
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "files.duplicate");
      throw error;
    } finally {
      if (!committed) {
        // An unknown insert result must never delete a possibly committed file.
        try {
          if (!(await File.exists({ blob }))) {
            await discard(blob);
            await Upload.deleteOne({ _id: attempt._id });
          }
        } catch {
          /* Keep the cleanup reference for a later healthy pass. */
        }
      }
    }
  }
  // Only the final part publishes a ManagedFile. The owner lock also serializes
  // retries and the existing expired-upload cleanup with each checkpoint.
  async function part(user, input, request, guard) {
    const owner = user._id,
      key = request.get("x-upload-id") || "";
    const total = Number(request.get("x-upload-size")),
      offset = Number(request.get("x-upload-offset"));
    const partSize = 8 * 1024 ** 2,
      chunkSize = 1024 ** 2;
    const length = Math.min(partSize, total - offset);
    if (
      !/^[a-zA-Z0-9-]{16,100}$/.test(key) ||
      !Number.isSafeInteger(total) ||
      total <= partSize ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset % partSize ||
      length <= 0 ||
      Number(request.get("content-length")) !== length
    )
      throw new AppError(400, "errors.validation");
    const name = host.service.name(input.name);
    const folder = await host.service.existingFolder(owner, input.folder || "");
    const previous = await File.findOne({ owner, uploadKey: key }).select("-data -blob");
    if (previous) {
      if (previous.name !== name || previous.folder !== folder || previous.bytes !== total)
        throw new AppError(409, "errors.conflict");
      request.resume();
      return previous;
    }

    const quota = await host.service.usage(owner, user);
    if (quota.maxFile && total > quota.maxFile) throw new AppError(413, "files.file_too_large");
    if (quota.maxItems && quota.count >= quota.maxItems) throw new AppError(409, "files.quota");
    const pending = await Upload.find({ owner, total: { $exists: true } })
      .limit(6)
      .lean();
    let attempt = pending.find(row => row.key === key);
    if (!attempt && pending.length >= 5) throw new AppError(409, "files.quota");
    const reserved = pending.reduce((sum, row) => sum + (row.key === key ? 0 : row.total), 0);
    if (quota.maxBytes && quota.bytes + reserved + total > quota.maxBytes) throw new AppError(409, "files.quota");
    if (!attempt && offset) throw new AppError(410, "files.upload_cancelled");
    if (
      attempt &&
      (attempt.name !== name || attempt.folder !== folder || attempt.total !== total || offset > attempt.offset)
    )
      throw new AppError(409, "errors.conflict");
    if (attempt && offset < attempt.offset) {
      request.resume();
      return { pending: true, offset: attempt.offset };
    }
    if (await File.exists({ owner, name, folder })) throw new AppError(409, "files.duplicate");
    const check = () => {
      manager.assertLease();
      guard.assertLease();
    };
    const data = Buffer.alloc(length);
    let received = 0;
    for await (const piece of request) {
      check();
      if (received + piece.length > length) throw new AppError(400, "errors.validation");
      received += piece.copy(data, received);
    }
    if (received !== length) throw new AppError(400, "errors.validation");
    check();
    const expiresAt = new Date(Date.now() + 86400000);
    const db = host.mongoose.connection.db;
    const chunks = db.collection("managedfileblobs.chunks");
    if (!attempt) {
      // GridFS may not yet have been initialized by a single-request upload.
      await chunks.createIndex({ files_id: 1, n: 1 }, { unique: true });
      check();
      attempt = await Upload.create({
        owner,
        key,
        name,
        folder,
        total,
        offset: 0,
        blob: new host.mongoose.Types.ObjectId(),
        expiresAt
      });
    }
    const blob = attempt.blob;
    const writes = [];
    for (let i = 0; i < length; i += chunkSize) {
      const filter = { files_id: blob, n: (offset + i) / chunkSize };
      writes.push({
        replaceOne: { filter, replacement: { ...filter, data: data.subarray(i, i + chunkSize) }, upsert: true }
      });
    }
    check();
    await chunks.bulkWrite(writes);
    check();
    const next = offset + length;
    if (next < total) {
      const saved = await Upload.updateOne({ _id: attempt._id, owner, offset }, { $set: { offset: next, expiresAt } });
      if (saved.matchedCount !== 1) throw new AppError(409, "errors.conflict");
      return { pending: true, offset: next };
    }
    await db.collection("managedfileblobs.files").updateOne(
      { _id: blob },
      {
        $setOnInsert: {
          filename: name,
          length: total,
          chunkSize,
          uploadDate: new Date(),
          metadata: { owner: String(owner), upload: String(attempt._id) }
        }
      },
      { upsert: true }
    );
    check();
    const item = await File.create({ owner, name, folder, kind: "file", bytes: total, blob, uploadKey: key });
    await Upload.deleteOne({ _id: attempt._id }).catch(() => {});
    const result = item.toObject();
    delete result.blob;
    delete result.data;
    return result;
  }
  async function send(item, response) {
    response.set("Content-Security-Policy", "sandbox; default-src 'none'");
    response.set("X-Content-Type-Options", "nosniff");
    response.attachment(item.name).type("application/octet-stream");
    if (!item.blob) return response.send(Buffer.from(item.data));
    const stream = bucket().openDownloadStream(item.blob);
    response.set("Content-Length", String(item.bytes));
    // pipe provides backpressure. Observe both sides and release all stream
    // listeners on this shared HTTP response, including after a disconnect.
    try {
      const sent = finished(response, { cleanup: true });
      const read = finished(stream, { cleanup: true });
      stream.pipe(response);
      await Promise.all([read, sent]);
    } catch (error) {
      if (!response.destroyed || !["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET"].includes(error.code)) throw error;
    } finally {
      stream.unpipe(response);
      stream.destroy();
    }
  }
  async function cleanup(task) {
    const rows = await Upload.find({ expiresAt: { $lte: new Date() } })
      .limit(100)
      .lean();
    for (const row of rows) {
      task.assertLease();
      let acquired = false;
      try {
        await manager.withDataLock("file-manager", row.owner, async guard => {
          acquired = true;
          const check = () => {
            task.assertLease();
            guard.assert();
          };
          check();
          const expired = { _id: row._id, owner: row.owner, blob: row.blob, expiresAt: { $lte: new Date() } };
          if (!(await Upload.exists(expired))) return;
          if (!(await File.exists({ blob: row.blob }))) await discard(row.blob, check);
          check();
          await Upload.deleteOne(expired);
        });
      } catch (error) {
        if (acquired || error.statusCode !== 409 || error.i18nKey !== "addons.busy") throw error;
      }
    }
  }
  async function remove(item) {
    if (item.blob) await discard(item.blob);
  }
  async function drop() {
    await bucket().drop();
  }
  return { upload, part, send, cleanup, remove, drop };
};
