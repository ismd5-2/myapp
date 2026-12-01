"use strict";

/**
 * Optional append-only external journal bridge (TC10 foundation).
 *
 * This process cannot prove that a configured path is outside the DB restore
 * scope. Production use therefore requires an operator-provided external-volume
 * assertion and a signing key; health still labels that assertion explicitly.
 * The default is disabled and all P0/native actions remain gated off.
 */
const fs = require("node:fs/promises");
const fsNative = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const fileLock = require("proper-lockfile");
const redaction = require("./redaction");
const MAX_RECORD_BYTES = 16 * 1024;
const MAX_ENVELOPE_BYTES = MAX_RECORD_BYTES * 2 + 256;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const appendQueues = new Map();
const SAFE_FIELDS = new Set([
  "type",
  "taskId",
  "kind",
  "category",
  "title",
  "titleKey",
  "source",
  "sourceNamespace",
  "sourceId",
  "sourceVersion",
  "nativeStatus",
  "status",
  "outcome",
  "stage",
  "progress",
  "correlationId",
  "nodeId",
  "resourceType",
  "resourceId",
  "resourceScope",
  "actor",
  "attempt",
  "occurredAt",
  "isTerminal",
  "durable",
  "errorCode",
  "blockedReason",
  "eventId",
  "seq",
  "safeResult",
  "safeError",
  "sourceEventId"
]);
function safeRecord(input = {}) {
  const output = { schemaVersion: 1, journaledAt: new Date().toISOString() };
  const numeric = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  for (const [key, value] of Object.entries(input)) {
    if (!SAFE_FIELDS.has(key)) continue;
    if (key === "progress" && value && typeof value === "object") {
      output.progress = {
        mode: value.mode === "determinate" ? "determinate" : "indeterminate",
        percent: numeric(value.percent) ? Math.max(0, Math.min(100, Number(value.percent))) : null,
        completed: numeric(value.completed)
          ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(value.completed)))
          : null,
        total: numeric(value.total) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(value.total))) : null
      };
    } else if (["isTerminal", "durable"].includes(key)) output[key] = value === true;
    else if (value && typeof value.toHexString === "function")
      output[key] = redaction.safeText(value.toHexString(), 120);
    else if (key === "sourceVersion" || key === "attempt" || key === "seq")
      output[key] = Math.max(0, Number(value) || 0);
    else if (typeof value === "string" || typeof value === "number" || value == null)
      output[key] = typeof value === "string" ? redaction.safeText(value, 500) : value;
    else if (value instanceof Date) output[key] = value.toISOString();
  }
  return output;
}
function validRecord(record) {
  if (
    !record ||
    typeof record !== "object" ||
    Array.isArray(record) ||
    record.schemaVersion !== 1 ||
    typeof record.journaledAt !== "string" ||
    record.journaledAt.length > 40 ||
    !Number.isFinite(Date.parse(record.journaledAt)) ||
    typeof record.type !== "string" ||
    !/^[a-z][a-z0-9_.:-]{1,59}$/i.test(record.type)
  )
    return false;
  const allowed = new Set([...SAFE_FIELDS, "schemaVersion", "journaledAt"]);
  if (Object.keys(record).some(key => !allowed.has(key))) return false;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && value.length > 500) return false;
    if (typeof value === "number" && !Number.isFinite(value)) return false;
    if (["isTerminal", "durable"].includes(key) && typeof value !== "boolean") return false;
    if (["sourceVersion", "attempt", "seq"].includes(key) && (!Number.isSafeInteger(value) || value < 0)) return false;
    if (key === "progress" && value !== null) {
      if (typeof value === "object") {
        if (
          Array.isArray(value) ||
          Object.keys(value).some(name => !["mode", "percent", "completed", "total"].includes(name)) ||
          !["determinate", "indeterminate"].includes(value.mode) ||
          ["percent", "completed", "total"].some(
            name => value[name] !== null && (!Number.isFinite(value[name]) || value[name] < 0)
          ) ||
          (value.percent !== null && value.percent > 100)
        )
          return false;
      } else if (typeof value !== "number" || !Number.isFinite(value)) return false;
    }
  }
  if (
    record.occurredAt !== undefined &&
    (typeof record.occurredAt !== "string" || !Number.isFinite(Date.parse(record.occurredAt)))
  )
    return false;
  return true;
}
function createJournal({
  filePath = process.env.TASK_JOURNAL_PATH || "",
  hmacKey = process.env.TASK_JOURNAL_HMAC_KEY || "",
  externalVolumeAsserted = String(process.env.TASK_JOURNAL_EXTERNAL_VOLUME || "").toLowerCase() === "true",
  maxReadBytes = MAX_READ_BYTES
} = {}) {
  const configuredPath = String(filePath || "");
  const pathIsAbsolute = !configuredPath || path.isAbsolute(configuredPath);
  const absolute = configuredPath && pathIsAbsolute ? path.resolve(configuredPath) : "";
  const configuredReadLimit = Number(maxReadBytes);
  const readLimit =
    Number.isSafeInteger(configuredReadLimit) && configuredReadLimit > 0
      ? Math.min(configuredReadLimit, MAX_READ_BYTES)
      : MAX_READ_BYTES;
  const hasKey = Buffer.byteLength(String(hmacKey)) >= 32;
  const processOwns = stat => typeof process.getuid !== "function" || stat.uid === process.getuid();
  function status() {
    if (configuredPath && !pathIsAbsolute)
      return {
        enabled: false,
        ready: false,
        reason: "journal_path_must_be_absolute",
        externalVolume: "unverified",
        integrity: "unavailable"
      };
    if (!absolute)
      return {
        enabled: false,
        ready: false,
        reason: hmacKey || externalVolumeAsserted ? "journal_path_required" : "journal_not_configured",
        externalVolume: "unverified",
        integrity: "unavailable"
      };
    if (!hasKey)
      return {
        enabled: true,
        ready: false,
        reason: "journal_hmac_key_required",
        externalVolume: externalVolumeAsserted ? "operator_asserted" : "unverified",
        integrity: "unavailable"
      };
    if (!externalVolumeAsserted)
      return {
        enabled: true,
        ready: false,
        reason: "external_volume_not_asserted",
        externalVolume: "unverified",
        integrity: "hmac"
      };
    return {
      enabled: true,
      ready: true,
      reason: "operator_asserted_external_path",
      externalVolume: "operator_asserted",
      integrity: "hmac"
    };
  }
  async function assertReady({ createDirectory = true } = {}) {
    const health = status();
    if (!health.ready)
      throw Object.assign(new Error("task_journal_unavailable:" + health.reason), {
        code: "task_journal_unavailable",
        status: 503
      });
    if (!path.isAbsolute(absolute) || absolute === path.parse(absolute).root)
      throw Object.assign(new Error("task_journal_path_invalid"), { code: "task_journal_path_invalid", status: 503 });
    const parent = path.dirname(absolute);
    if (createDirectory) await fs.mkdir(parent, { recursive: true, mode: 0o700 });
    const parentStat = await fs.lstat(parent);
    const realParent = await fs.realpath(parent);
    if (!parentStat.isDirectory() || parentStat.isSymbolicLink() || realParent !== parent)
      throw Object.assign(new Error("task_journal_directory_invalid"), {
        code: "task_journal_directory_invalid",
        status: 503
      });
    if (!processOwns(parentStat))
      throw Object.assign(new Error("task_journal_directory_owner_invalid"), {
        code: "task_journal_directory_owner_invalid",
        status: 503
      });
    if ((parentStat.mode & 0o077) !== 0)
      throw Object.assign(new Error("task_journal_directory_permissions_invalid"), {
        code: "task_journal_directory_permissions_invalid",
        status: 503
      });
    try {
      const stat = await fs.lstat(absolute);
      if (!stat.isFile() || stat.isSymbolicLink())
        throw Object.assign(new Error("task_journal_file_invalid"), { code: "task_journal_file_invalid", status: 503 });
      if (!processOwns(stat))
        throw Object.assign(new Error("task_journal_file_owner_invalid"), {
          code: "task_journal_file_owner_invalid",
          status: 503
        });
      if ((stat.mode & 0o077) !== 0)
        throw Object.assign(new Error("task_journal_permissions_invalid"), {
          code: "task_journal_permissions_invalid",
          status: 503
        });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  async function withFileLock(callback) {
    await assertReady();
    let release;
    try {
      release = await fileLock.lock(absolute, {
        realpath: false,
        stale: 60000,
        update: 20000,
        retries: { retries: 12, minTimeout: 20, maxTimeout: 250, factor: 1.5 }
      });
    } catch (error) {
      throw Object.assign(new Error("task_journal_lock_unavailable"), {
        code: "task_journal_lock_unavailable",
        status: 503,
        cause: error
      });
    }
    try {
      await assertReady();
      return await callback();
    } finally {
      await release();
    }
  }
  async function appendLocked(input) {
    return withFileLock(async () => {
      const record = safeRecord(input);
      if (!validRecord(record))
        throw Object.assign(new Error("task_journal_record_invalid"), {
          code: "task_journal_record_invalid",
          status: 400
        });
      const body = Buffer.from(JSON.stringify(record));
      if (body.length > MAX_RECORD_BYTES)
        throw Object.assign(new Error("task_journal_record_too_large"), {
          code: "task_journal_record_too_large",
          status: 413
        });
      const mac = crypto.createHmac("sha256", hmacKey).update(body).digest("hex");
      const line = Buffer.from(JSON.stringify({ record, mac }) + "\n");
      const flags =
        fsNative.constants.O_CREAT |
        fsNative.constants.O_APPEND |
        fsNative.constants.O_WRONLY |
        (fsNative.constants.O_NOFOLLOW || 0);
      const handle = await fs.open(absolute, flags, 0o600);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || !processOwns(stat) || (stat.mode & 0o077) !== 0)
          throw Object.assign(new Error("task_journal_file_invalid"), {
            code: "task_journal_file_invalid",
            status: 503
          });
        if (stat.size + line.length > readLimit)
          throw Object.assign(new Error("task_journal_capacity"), { code: "task_journal_capacity", status: 507 });
        await handle.writeFile(line);
        await handle.sync();
      } finally {
        await handle.close();
      }
      return { journaled: true, eventId: record.eventId || "", bytes: line.length };
    });
  }
  function append(input) {
    const previous = appendQueues.get(absolute) || Promise.resolve();
    const pending = previous.then(() => appendLocked(input));
    const tail = pending.catch(() => {});
    appendQueues.set(absolute, tail);
    void tail.then(() => {
      if (appendQueues.get(absolute) === tail) appendQueues.delete(absolute);
    });
    return pending;
  }
  async function read({ after = 0, limit = 500 } = {}) {
    const offsetInput = Number(after);
    const limitInput = Number(limit);
    if (
      !Number.isSafeInteger(offsetInput) ||
      offsetInput < 0 ||
      !Number.isInteger(limitInput) ||
      limitInput < 1 ||
      limitInput > 1000
    )
      throw Object.assign(new Error("task_journal_read_parameters_invalid"), {
        code: "task_journal_read_parameters_invalid",
        status: 400
      });
    return withFileLock(async () => {
      let handle;
      try {
        const flags = fsNative.constants.O_RDONLY | (fsNative.constants.O_NOFOLLOW || 0);
        handle = await fs.open(absolute, flags);
      } catch (error) {
        if (error.code === "ENOENT") return { items: [], nextOffset: offsetInput, bytes: 0 };
        throw error;
      }
      let stat;
      let content;
      try {
        stat = await handle.stat();
        if (!stat.isFile() || !processOwns(stat) || (stat.mode & 0o077) !== 0)
          throw Object.assign(new Error("task_journal_file_invalid"), {
            code: "task_journal_file_invalid",
            status: 503
          });
        if (stat.size > readLimit)
          throw Object.assign(new Error("task_journal_read_limit"), { code: "task_journal_read_limit", status: 413 });
        const buffer = Buffer.alloc(readLimit + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > readLimit)
          throw Object.assign(new Error("task_journal_read_limit"), { code: "task_journal_read_limit", status: 413 });
        content = buffer.subarray(0, bytesRead).toString("utf8");
      } finally {
        await handle.close();
      }
      const lines = content.split("\n");
      const items = [];
      let offset = offsetInput;
      for (; offset < lines.length && items.length < limitInput; offset++) {
        if (!lines[offset]) continue;
        let envelope;
        try {
          if (Buffer.byteLength(lines[offset]) > MAX_ENVELOPE_BYTES) throw new Error("oversized_line");
          envelope = JSON.parse(lines[offset]);
        } catch {
          throw Object.assign(new Error("task_journal_corrupt_line"), { code: "task_journal_corrupt_line", offset });
        }
        if (
          !envelope ||
          typeof envelope !== "object" ||
          Array.isArray(envelope) ||
          !envelope.record ||
          typeof envelope.record !== "object" ||
          Array.isArray(envelope.record) ||
          typeof envelope.mac !== "string" ||
          !/^[a-f0-9]{64}$/i.test(envelope.mac)
        )
          throw Object.assign(new Error("task_journal_corrupt_line"), { code: "task_journal_corrupt_line", offset });
        const body = Buffer.from(JSON.stringify(envelope.record));
        const expected = crypto.createHmac("sha256", hmacKey).update(body).digest();
        const received = Buffer.from(String(envelope.mac || ""), "hex");
        if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received))
          throw Object.assign(new Error("task_journal_integrity_failure"), {
            code: "task_journal_integrity_failure",
            offset
          });
        if (!validRecord(envelope.record))
          throw Object.assign(new Error("task_journal_invalid_record"), {
            code: "task_journal_invalid_record",
            offset
          });
        items.push(envelope.record);
      }
      return { items, nextOffset: offset, bytes: stat.size };
    });
  }
  return { status, append, read, assertReady, filePath: absolute, externalVolumeAsserted };
}
function createSupplementalJournal({ filePath, ...options }) {
  // Keep observational events from consuming capacity reserved for durable intents.
  const journal = createJournal({ ...options, filePath: filePath ? filePath + ".events" : "" });
  let writeError = "";
  async function record(event) {
    if (!journal.status().ready) return;
    try {
      await journal.append({
        type: event.type,
        taskId: String(event.taskId),
        eventId: String(event._id),
        seq: event.seq,
        status: event.nextStatus,
        occurredAt: event.occurredAt,
        ...(event.type === "task.terminality_changed" ? { isTerminal: event.safeParams?.isTerminal } : {})
      });
      writeError = "";
    } catch (error) {
      writeError = error.code || "task_journal_write_failed";
    }
  }
  async function status() {
    const configuration = journal.status();
    if (!configuration.ready) return configuration;
    try {
      await journal.assertReady({ createDirectory: false });
      const stat = await fs.lstat(journal.filePath).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      const error = writeError || (stat?.size >= MAX_READ_BYTES ? "task_journal_capacity" : "");
      return { ...configuration, recording: Boolean(stat?.size) && !error, writeError: error };
    } catch (error) {
      return { ...configuration, recording: false, writeError: error.code || "task_journal_unavailable" };
    }
  }
  return { record, status, read: journal.read };
}
function configuredKey() {
  if (process.env.TASK_JOURNAL_HMAC_KEY) return process.env.TASK_JOURNAL_HMAC_KEY;
  const keyFile = process.env.TASK_JOURNAL_HMAC_KEY_FILE;
  if (!keyFile || !path.isAbsolute(keyFile)) return "";
  try {
    return fsNative.readFileSync(keyFile, "utf8").trim();
  } catch {
    return "";
  }
}
const filePath = process.env.TASK_JOURNAL_PATH || "";
const hmacKey = configuredKey();
const instance = createJournal({ filePath, hmacKey });
const supplemental = createSupplementalJournal({ filePath, hmacKey });
module.exports = {
  ...instance,
  supplemental,
  createJournal,
  createSupplementalJournal,
  safeRecord,
  MAX_RECORD_BYTES,
  MAX_READ_BYTES
};
