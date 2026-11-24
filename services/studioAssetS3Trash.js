"use strict";
const crypto = require("node:crypto");
const s3 = require("./storageS3");
const storage = require("./storage");
const AppError = require("./appError");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX = 100 * 1024 * 1024;
const GRACE = 30 * 86400000;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const scope = s => hash(JSON.stringify([s.endpoint, s.region, s.bucket, s.prefix]));
function supported(s) {
  if (s.driver !== "s3") return false;
  if (!s.endpoint) return true; // AWS SDK default endpoint.
  try {
    const u = new URL(s.endpoint);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      u.pathname === "/" &&
      !u.search &&
      !u.hash &&
      (/^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(u.hostname) ||
        /^s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$/.test(u.hostname))
    );
  } catch {
    return false;
  }
}
function nameOf(name) {
  if (typeof name !== "string" || !UUID.test(name.slice(0, 36)) || name[36] !== "-" || storage.filename(name) !== name)
    throw new AppError(400, "errors.validation");
  return name;
}
function createStore(settings, io = s3) {
  if (!supported(settings)) throw new AppError(409, "storage.conflict");
  const destination = scope(settings);
  const active = name => "site/studio/" + nameOf(name);
  function key(id, ext) {
    if (typeof id !== "string" || !UUID.test(id)) throw new AppError(400, "errors.validation");
    return ".studio-trash/" + id + ext;
  }
  const head = relative => io.studioHead(relative, settings);
  const write = (relative, bytes, metadata, etag) => io.studioWrite(relative, settings, bytes, metadata, etag);
  const fail = () => {
    throw new AppError(409, "storage.source_changed");
  };
  async function read(relative, info, cap) {
    if (!info || !io.strongETag(info.ETag) || !Number.isSafeInteger(info.ContentLength) || info.ContentLength > cap)
      fail();
    const bytes = await io.studioRead(relative, settings, info.ETag, cap);
    if (bytes.length !== info.ContentLength) fail();
    return bytes;
  }
  async function record(id) {
    const relative = key(id, ".json");
    const info = await head(relative);
    if (!info) throw new AppError(404, "errors.not_found");
    const row = JSON.parse((await read(relative, info, 8192)).toString("utf8"));
    if (
      row.id !== id ||
      row.scope !== destination ||
      !Number.isSafeInteger(row.bytes) ||
      row.bytes < 1 ||
      row.bytes > MAX ||
      !/^[a-f0-9]{64}$/.test(row.hash) ||
      !Number.isFinite(Date.parse(row.deletedAt)) ||
      !["archiving", "quarantined", "restoring", "restored", "purging", "purged"].includes(row.state)
    )
      fail();
    nameOf(row.name);
    return { row, etag: info.ETag };
  }
  async function state(id, prior, next, assert) {
    assert();
    await write(key(id, ".json"), Buffer.from(JSON.stringify({ ...prior.row, state: next })), {}, prior.etag);
    const latest = await record(id);
    if (latest.row.state !== next) fail();
    return latest;
  }
  function tombstone(info, row) {
    return io.studioTombstone(info) && info.Metadata["qit-studio-trash"] === row.id;
  }
  function retired(info, row) {
    return info?.ContentLength === 0 && info.Metadata?.["qit-studio-retired"] === row.id;
  }
  async function payload(row) {
    const relative = key(row.id, ".bin"),
      info = await head(relative);
    const bytes = await read(relative, info, MAX);
    if (bytes.length !== row.bytes || hash(bytes) !== row.hash) fail();
    return { relative, info, bytes };
  }
  async function original(row) {
    const relative = active(row.name),
      info = await head(relative);
    if (!info || tombstone(info, row)) return { relative, info, matches: false };
    const bytes = await read(relative, info, MAX);
    return { relative, info, matches: bytes.length === row.bytes && hash(bytes) === row.hash };
  }
  async function retire(row, assert) {
    const relative = key(row.id, ".bin"),
      info = await head(relative);
    if (retired(info, row)) return;
    const data = await payload(row);
    assert();
    await write(relative, Buffer.alloc(0), { "qit-studio-retired": row.id }, data.info.ETag);
    if (!retired(await head(relative), row)) fail();
  }
  async function list() {
    const rows = [];
    for (const id of await io.studioRecords(settings)) {
      const { row } = await record(id);
      if (["restored", "purged"].includes(row.state)) continue;
      rows.push({
        ...row,
        restorable: ["archiving", "quarantined", "restoring"].includes(row.state),
        purgeAllowed:
          row.state === "purging" || (row.state === "quarantined" && Date.now() - Date.parse(row.deletedAt) >= GRACE),
        purgePending: row.state === "purging"
      });
    }
    return rows.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }
  async function archive(name, verify, assert = () => {}) {
    const relative = active(name);
    if ((await list()).some(row => row.name === name)) throw new AppError(409, "storage.conflict");
    const info = await head(relative);
    if (!info || io.studioTombstone(info) || info.ContentLength < 1) throw new AppError(404, "errors.not_found");
    const bytes = await read(relative, info, MAX);
    const row = {
      id: crypto.randomUUID(),
      name,
      scope: destination,
      bytes: bytes.length,
      hash: hash(bytes),
      deletedAt: new Date().toISOString(),
      state: "archiving"
    };
    await verify(name, row, { mtimeMs: new Date(info.LastModified || "invalid").getTime() });
    assert();
    await write(key(row.id, ".json"), Buffer.from(JSON.stringify(row)), {}, null);
    assert();
    await write(key(row.id, ".bin"), bytes, { sha256: row.hash }, null);
    await payload(row); // Verify remote copy before touching original.
    const latest = await head(relative);
    if (!latest || latest.ETag !== info.ETag || latest.ContentLength !== info.ContentLength) fail();
    await verify(name, row, { mtimeMs: new Date(latest.LastModified || "invalid").getTime() });
    assert();
    await write(relative, Buffer.alloc(0), { "qit-studio-trash": row.id }, info.ETag);
    if (!tombstone(await head(relative), row)) fail();
    return (await state(row.id, await record(row.id), "quarantined", assert)).row;
  }
  async function recover(id, assert = () => {}) {
    let prior = await record(id);
    const row = prior.row;
    if (!["archiving", "quarantined", "restoring"].includes(row.state)) throw new AppError(409, "storage.conflict");
    let source = await original(row);
    if (!source.matches && !tombstone(source.info, row)) fail();
    if (row.state !== "restoring") prior = await state(id, prior, "restoring", assert);
    if (!source.matches) {
      const data = await payload(row);
      source = await original(row);
      if (!tombstone(source.info, row)) fail();
      assert();
      await write(source.relative, data.bytes, { sha256: row.hash }, source.info.ETag);
    }
    if (!(await original(row)).matches) fail();
    // Interrupted copy admission may have no payload. Original bytes are verified.
    if (await head(key(id, ".bin"))) await retire(row, assert);
    return (await state(id, prior, "restored", assert)).row;
  }
  async function purge(id, verify, assert = () => {}) {
    let prior = await record(id);
    const row = prior.row;
    if (!["quarantined", "purging"].includes(row.state)) throw new AppError(409, "storage.conflict");
    if (Date.now() - Date.parse(row.deletedAt) < GRACE) throw new AppError(409, "storage.grace_required");
    if (!tombstone(await head(active(row.name)), row)) fail();
    if (row.state !== "purging") await payload(row);
    await verify(row);
    if (row.state !== "purging") prior = await state(id, prior, "purging", assert);
    if (!tombstone(await head(active(row.name)), row)) fail();
    await retire(row, assert);
    return (await state(id, prior, "purged", assert)).row;
  }
  return { list, archive, recover, purge };
}
async function assertNoQuarantine(settings) {
  if (settings.driver !== "s3" || !supported(settings)) return;
  if ((await createStore(settings).list()).length) throw new AppError(409, "storage.conflict");
}
module.exports = { createStore, supported, assertNoQuarantine, scope };
