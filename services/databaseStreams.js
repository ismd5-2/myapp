"use strict";
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const mongoose = require("mongoose");
const { serialize, BSONValue } = require("bson");
const Job = require("../models/DatabaseJob");
const Part = require("../models/DatabaseTransferPart");
const jobs = require("./databaseJobs");
const docs = require("./databaseDocuments");
const query = require("./databaseQueryLibrary");
const workbench = require("./databaseWorkbench");
const permissions = require("./permissionEngine");
const { sanitize } = require("./auditSanitizer");
const codecs = require("./databaseStreamCodecs");
const destination = require("./databaseTransferValidation");
const parts = require("./databaseTransferParts");
const { check, need, scope, DAY } = jobs;
const { hash } = codecs;
const KIND = "database.transfer",
  MAX_ROWS = 200000,
  LIMIT = 500,
  BATCH_BYTES = 1024 * 1024;
const raw = { promoteValues: false, bsonRegExp: true };
const engines = new WeakMap();
const can = (user, grant) => permissions.can(user, "database." + grant);
const final = job => ["completed", "partial"].includes(job.status);
const phase = job => job.payload.phase;
const scanning = job => phase(job) === "scan";
const now = () => new Date();

function grants(user, op) {
  need(user, "database.read");
  check(["import", "copy", "export"].includes(op));
  if (op !== "export") need(user, "database.import");
  if (op !== "import") need(user, "database.export", "database.query.read");
}
async function access(user, job, action) {
  const plan = job.payload;
  grants(user, plan.op);
  check(jobs.own(job, user) && !["reviewer", "approve", "reject"].includes(action), 403);
  if (plan.op !== "import") await query.validateRun(user, plan.query);
  if (action === "worker") {
    if (plan.op !== "import") await docs.target(scope(job));
  }
}
async function list(user, input) {
  need(user, "database.read");
  const ops = [];
  if (can(user, "import")) ops.push("import");
  if (can(user, "export") && can(user, "query.read")) {
    ops.push("export");
    if (can(user, "import")) ops.push("copy");
  }
  check(ops.length, 403);
  const { name, collection } = await docs.target(input);
  return { database: name, collectionName: collection, owner: user._id, "payload.op": { $in: ops } };
}
function describe(job, detail) {
  const p = job.payload,
    cp = job.checkpoint || {};
  return {
    phase: p.phase,
    op: p.op,
    format: p.format,
    gzip: p.gzip,
    target: p.target,
    eligible: job.applied,
    parts: cp.parts || 0,
    bytes: cp.file?.bytes || p.bytes,
    sha256: cp.file?.sha256 || cp.sha256,
    contentChecksum: cp.content,
    scanId: p.scanId,
    ...(detail ? { sample: cp.sample || [], errors: cp.errors || {}, sourceChecksum: p.sourceChecksum } : {}),
    canApply: scanning(job) && p.op !== "export" && final(job) && job.applied > 0 && job.validUntil > now(),
    downloadable: !!cp.file && final(job)
  };
}
async function once(user, requestId, intent, make) {
  const dedupeKey = hash(JSON.stringify([String(user._id), requestId]));
  async function prior() {
    const existing = await Job.findOne({ owner: user._id, kind: KIND, dedupeKey }).lean();
    if (!existing) return null;
    check(existing.payload.intent === intent && existing.expiresAt > now(), 409);
    return jobs.detail(user, { id: String(existing._id) });
  }
  const found = await prior();
  if (found) return found;
  await Part.init();
  check(
    (await Job.countDocuments({ owner: user._id, kind: KIND, status: { $in: ["queued", "running"] } }).limit(4)) < 4,
    429
  );
  const plan = await make();
  plan.payload.intent = intent;
  try {
    return await jobs.create(user, { kind: KIND, ...plan, autoStart: true, dedupeKey, retention: 2 * DAY });
  } catch (error) {
    if (error.code === 11000) {
      const replay = await prior();
      if (replay) return replay;
    }
    throw error;
  }
}
async function start(user, body) {
  const { op, database, collection } = body;
  grants(user, op);
  check(Buffer.byteLength(JSON.stringify(body)) <= 32768, 413);
  const requestId = "scan:" + parts.identifier(body.requestId);
  const intent = hash(JSON.stringify(body));
  return once(user, requestId, intent, async () => {
    const source = { database, collection };
    const payload = { phase: "scan", op };
    if (op === "import") {
      Object.assign(payload, await parts.input(user, body), { mapping: codecs.mapping(body.mapping), target: source });
    } else {
      const { conditions = [], sort, fields, q = "", direction, templateId, clock } = body.query || {};
      payload.query = {
        ...source,
        conditions,
        sort,
        fields,
        q,
        direction,
        templateId,
        clock: { ...clock, at: clock?.at || Date.now() }
      };
      await query.validateRun(user, payload.query);
      await query.queryScope(payload.query, mongoose.connection);
      if (op === "export") Object.assign(payload, codecs.format(body));
      else {
        check(body.target && body.target.database !== database);
        payload.target = { database: body.target.database, collection: body.target.collection };
        payload.format = "bson";
      }
    }
    if (payload.target) payload.signature = (await destination.target(user, payload.target)).signature;
    return { ...source, total: 0, payload };
  });
}
async function apply(user, body) {
  const scan = await jobs.get(body.id);
  check(scan.kind === KIND && scanning(scan) && scan.payload.target, 409);
  await access(user, scan, "apply");
  const { database, collection } = scan.payload.target;
  check(body.digest === scan.digest && final(scan) && scan.applied > 0, 409);
  check(body.confirm === database + "." + collection);
  const requestId = "apply:" + body.id;
  const { op, target, signature, query: sourceQuery, format } = scan.payload;
  const { parts: totalParts, chain, content, sha256 } = scan.checkpoint;
  return once(user, requestId, hash(scan.digest + chain), async () => {
    check(scan.validUntil > now() && (await destination.target(user, target)).signature === signature, 409);
    return {
      ...scope(scan),
      total: scan.total,
      validFor: scan.validUntil.getTime() - Date.now(),
      payload: {
        phase: "apply",
        op,
        target,
        signature,
        query: sourceQuery,
        format,
        scanId: body.id,
        parts: totalParts,
        rejected: scan.skipped,
        chain,
        sourceChecksum: content,
        sha256
      }
    };
  });
}
function redacted(value) {
  if (value instanceof BSONValue || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(redacted);
  if (value && typeof value === "object") {
    const result = Object.create(null);
    for (const [name, child] of Object.entries(value)) {
      // Use the same sensitive-key policy as Documents without converting BSON type wrappers to JSON.
      const checkValue = sanitize({ key: typeof value.key === "string" ? value.key : "", [name]: 0 }, 0, {
        unlimited: true
      });
      result[name] = checkValue[name] === "[REDACTED]" ? "[REDACTED]" : redacted(child);
    }
    return result;
  }
  return sanitize(value, 0, { unlimited: true });
}
async function* fromQuery(job, context) {
  const { col, match, options } = await query.queryScope(job.payload.query, mongoose.connection);
  const masked = job.payload.op === "export" ? workbench.maskedProjection(options) : null;
  const session = mongoose.connection.getClient().startSession({ snapshot: true });
  const cursor = col.find(match, {
    ...(masked?.options || options),
    ...raw,
    session,
    signal: context.signal,
    maxTimeMS: 90000,
    batchSize: LIMIT,
    allowDiskUse: false,
    limit: MAX_ROWS + 1
  });
  let line = 0;
  try {
    for await (const value of cursor) {
      line++;
      masked?.clean(value);
      const doc = masked ? redacted(value) : value;
      yield { line, doc: codecs.normalize(doc, [], "query:" + line) };
    }
  } finally {
    await cursor.close();
    await session.endSession();
  }
}
async function* batches(job, context) {
  const stats = {};
  const data =
    job.payload.op === "import"
      ? codecs.records(parts.read(job, stats, context.signal), job.payload, String(job._id))
      : fromQuery(job, context);
  let rows = [],
    bytes = 0,
    count = 0,
    total = 0,
    source = "";
  for await (const row of data) {
    context.assertLease();
    const binary = serialize(row);
    total += binary.length;
    check(++count <= MAX_ROWS && total <= codecs.MAX_PLAIN, 413);
    if (rows.length && (rows.length >= LIMIT || bytes + binary.length > BATCH_BYTES)) {
      yield { rows, source };
      rows = [];
      bytes = 0;
    }
    source = hash(source + hash(binary));
    if (count <= job.processed) {
      if (count === job.processed) check(source === job.checkpoint.source, 409);
      continue;
    }
    rows.push(row);
    bytes += binary.length;
  }
  check(count >= job.processed && count > 0, 409);
  if (rows.length) yield { rows, source };
  yield { done: true, stats };
}
async function* outputRows(job, context) {
  for await (const rows of parts.chunks(job, context.signal))
    for (const row of rows) {
      context.assertLease();
      check(!row.error && row.doc, 409);
      yield row.doc;
    }
}
async function prepare(job, context, owner) {
  let constraints;
  if (job.payload.target) {
    constraints = await destination.target(owner, job.payload.target);
    check(constraints.signature === job.payload.signature, 409);
  }
  if (!scanning(job)) return { constraints };
  if (!engines.has(context)) engines.set(context, batches(job, context));
  const { value } = await engines.get(context).next();
  check(value, 409);
  if (value.done && job.payload.op === "export") {
    const source = codecs.encode(outputRows(job, context), { ...job.payload, fields: job.checkpoint.fields });
    value.stats.file = await parts.saveFile(job, source, context);
  }
  return { ...value, constraints };
}
function resultCheckpoint(job, rows, checkpoint) {
  const scan = scanning(job);
  let content = job.checkpoint.content || "";
  const errors = { ...job.checkpoint.errors };
  const sample = [...(job.checkpoint.sample || [])];
  const fields = new Set(job.checkpoint.fields || []);
  const spreadsheet = job.payload.op === "export" && ["xlsx", "csv"].includes(job.payload.format);
  let applied = 0;
  for (const row of rows) {
    if (row.error) errors[row.error] = (errors[row.error] || 0) + 1;
    else {
      applied++;
      content = hash(content + destination.digest(row.doc));
      if (spreadsheet) {
        for (const field of Object.keys(row.doc)) fields.add(field);
        check(fields.size <= codecs.MAX_COLUMNS, 413);
      }
    }
    if (sample.length < 10)
      sample.push({
        line: row.line,
        error: row.error,
        value: row.error ? "" : JSON.stringify(docs.mask(row.doc)).slice(0, 350)
      });
  }
  if (
    !scan &&
    job.processed + rows.length === job.total &&
    job.skipped + rows.length - applied === job.payload.rejected
  )
    check(content === job.payload.sourceChecksum, 409);
  return {
    processed: rows.length,
    applied,
    skipped: rows.length - applied,
    checkpoint: { ...checkpoint, fields: [...fields], sample, content, errors }
  };
}
async function step(job, session, _user, prepared) {
  if (prepared.done) {
    return { done: true, processed: 0, checkpoint: { ...job.checkpoint, ...prepared.stats } };
  }
  let rows,
    keys = [],
    progress;
  if (scanning(job)) {
    // The driver can retry a transaction. Keep the prepared input unmodified.
    rows = prepared.rows.map(row => ({ ...row }));
    if (prepared.constraints) keys = await destination.verifyRows(job, rows, prepared.constraints, session, true);
    progress = { source: prepared.source };
  } else {
    const read = await parts.chunk(job, session);
    rows = read.rows;
    await destination.verifyRows(job, rows, prepared.constraints, session, false);
    await destination.insert(rows, prepared.constraints, session);
    progress = { readChain: read.readChain, sha256: job.payload.sha256 };
  }
  const records = rows.map(row =>
    row.error
      ? { line: row.line, error: row.error }
      : scanning(job)
        ? row
        : { line: row.line, digest: destination.digest(row.doc) }
  );
  const receipt = await parts.saveRows(job, records, keys, session);
  return resultCheckpoint(job, rows, { ...receipt, ...progress });
}
async function* report(job, signal) {
  yield Buffer.from("line,state,error,sha256\r\n");
  const label = scanning(job) ? "eligible" : "applied";
  function line(item, state) {
    return (
      [
        item.line,
        item.error ? "rejected" : state,
        item.error || "",
        item.digest || (item.doc ? destination.digest(item.doc) : "")
      ].join(",") + "\r\n"
    );
  }
  for await (const rows of parts.chunks(job, signal)) yield Buffer.from(rows.map(row => line(row, label)).join(""));
  if (!scanning(job) && job.processed < job.total) {
    const scan = await jobs.get(job.payload.scanId);
    let position = 0;
    for await (const rows of parts.chunks(scan, signal)) {
      const pending = rows.filter(() => position++ >= job.processed);
      if (pending.length) yield Buffer.from(pending.map(row => line(row, "waiting")).join(""));
    }
  }
}
async function download(user, input, res) {
  const job = await jobs.get(input.id);
  check(job.kind === KIND, 404);
  await access(user, job, "download");
  const file = job.checkpoint?.file;
  const errors = input.report === "1";
  if (!errors) check(file && final(job), 409);
  const ext = errors ? "csv" : job.payload.format + (job.payload.gzip ? ".gz" : "");
  await jobs.audit(job, errors ? "report_download" : "file_download", user._id, undefined, {
    rows: job.processed,
    sha256: errors ? undefined : file.sha256
  });
  res.set("Content-Type", errors ? "text/csv; charset=utf-8" : "application/octet-stream");
  res.set(
    "Content-Disposition",
    'attachment; filename="database-' + input.id + (errors ? "-report" : "") + "." + ext + '"'
  );
  res.set("X-Content-Type-Options", "nosniff");
  if (!errors) {
    res.set("Content-Length", String(file.bytes));
    res.set("Content-Digest", "sha-256=:" + Buffer.from(file.sha256, "hex").toString("base64") + ":");
  }
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  const data = errors
    ? report(job, controller.signal)
    : parts.bytes(job.owner, file.bucket, "output", file.digests, controller.signal);
  await pipeline(Readable.from(data), res);
}
function failure(error) {
  if (error.statusCode === 413) return "size";
  if (error.statusCode === 400 || error instanceof SyntaxError || /^(Z_|CSV_|ERR_ENCODING_)/.test(error.code))
    return "input";
}
jobs.register(KIND, {
  access,
  list,
  describe,
  prepare,
  step,
  dynamic: scanning,
  failure,
  taskInfo: job => ({ phase: phase(job), operation: job.payload.op }),
  async close(context) {
    const engine = engines.get(context);
    engines.delete(context);
    await engine?.return();
  }
});
module.exports = {
  KIND,
  open: parts.open,
  upload: parts.upload,
  start,
  apply,
  download,
  report,
  redacted,
  MAX_ROWS,
  LIMIT
};
