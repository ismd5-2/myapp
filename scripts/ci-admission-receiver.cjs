"use strict";
// Loopback-only HTTP receiver. No GitHub token, no GitHub API, no merge.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac, timingSafeEqual, randomUUID } = require("node:crypto");
const { classify } = require("./ci-admission-event.cjs");
const MAX_BODY = 256 * 1024,
  MAX_FILES = 256,
  MAX_ENVELOPE = 384 * 1024;
const DELIVERY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validSignature(raw, signature, secret) {
  if (typeof signature !== "string" || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature.slice(7), "hex"), createHmac("sha256", secret).update(raw).digest());
}
function decode(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || raw.length > MAX_BODY || !validSignature(raw, signature, secret))
    throw Error("invalid signature or size");
  return JSON.parse(raw.toString("utf8"));
}
function syncDir(dir) {
  const fd = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function readSpoolFile(file, uid) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    // Publication briefly has two names for the same fsynced inode. The
    // receiver may also have exited after linking the final name.
    if (!st.isFile() || st.uid !== uid || ![1, 2].includes(st.nlink) || st.mode & 0o027 || st.size > MAX_ENVELOPE)
      throw Error("unsafe envelope");
    const data = Buffer.alloc(st.size + 1);
    let size = 0;
    while (size < data.length) {
      const count = fs.readSync(fd, data, size, data.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size !== st.size) throw Error("envelope size changed");
    return data.subarray(0, size);
  } finally {
    fs.closeSync(fd);
  }
}
function enqueue(dir, delivery, signature, raw) {
  if (!DELIVERY.test(delivery)) throw Error("invalid delivery");
  const files = fs.readdirSync(dir);
  const normalized = delivery.toLowerCase();
  const target = path.join(dir, normalized + ".json");
  const envelope = Buffer.from(JSON.stringify({ delivery: normalized, signature, body: raw.toString("base64") }));
  const compareExisting = () => {
    const same = readSpoolFile(target, process.getuid()).equals(envelope);
    syncDir(dir);
    return same ? "duplicate" : "conflict";
  };
  if (files.includes(path.basename(target))) return compareExisting();
  if (files.length >= MAX_FILES) throw Error("spool capacity reached");
  const temp = path.join(dir, ".tmp-" + randomUUID());
  try {
    const fd = fs.openSync(temp, "wx", 0o640);
    try {
      fs.writeFileSync(fd, envelope);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // No replacement of an existing delivery, including across processes.
    try {
      fs.linkSync(temp, target);
    } catch (e) {
      if (e.code === "EEXIST") return compareExisting();
      throw e;
    }
    return "accepted";
  } finally {
    try {
      fs.unlinkSync(temp);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    syncDir(dir);
  }
}
function server({ secret, spool, bodyTimeout = 10000, observer = false }) {
  let inflight = 0;
  const s = http.createServer({ maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    const reply = (status, message) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", connection: "close" });
      res.end(JSON.stringify({ status: message }));
    };
    if (req.method !== "POST" || req.url !== "/github/workflow") return reply(404, "not_found");
    if (inflight >= 8) return reply(503, "busy");
    if (req.headers["content-encoding"] || !/^application\/json(?:\s*;.*)?$/i.test(req.headers["content-type"] || ""))
      return reply(415, "unsupported");
    const delivery = req.headers["x-github-delivery"],
      signature = req.headers["x-hub-signature-256"];
    if (typeof delivery !== "string" || !DELIVERY.test(delivery) || typeof signature !== "string")
      return reply(401, "denied");
    if (Number(req.headers["content-length"]) > MAX_BODY) return reply(413, "too_large");
    inflight++;
    const timer = setTimeout(() => {
      if (res.writableEnded) return;
      reply(408, "timeout");
    }, bodyTimeout);
    res.once("close", () => {
      clearTimeout(timer);
      inflight--;
    });
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      if (res.writableEnded) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        reply(413, "too_large");
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", () => res.destroy());
    req.on("end", () => {
      clearTimeout(timer);
      if (res.writableEnded) return;
      const raw = Buffer.concat(chunks);
      let payload;
      try {
        payload = decode(raw, signature, secret);
      } catch {
        return reply(401, "denied");
      }
      if (req.headers["x-github-event"] !== "workflow_run" || !classify(payload, { hint: observer }))
        return reply(202, "ignored");
      try {
        const result = enqueue(spool, delivery, signature, raw);
        reply(result === "conflict" ? 409 : 202, result);
      } catch {
        return reply(503, "spool_unavailable");
      }
    });
  });
  s.maxConnections = 16;
  return s;
}
function main() {
  const { parseArgs } = require("node:util");
  const { values } = parseArgs({
    options: {
      spool: { type: "string" },
      port: { type: "string", default: "43183" },
      "secret-file": { type: "string" },
      "observer-hints": { type: "boolean", default: false }
    }
  });
  if (process.getuid() === 0) throw Error("receiver must not run as root");
  const st = fs.lstatSync(values.spool);
  if (
    !st.isDirectory() ||
    st.uid !== process.getuid() ||
    st.mode & 0o027 ||
    fs.realpathSync(values.spool) !== values.spool
  )
    throw Error("unsafe spool");
  const fd = fs.openSync(
    values["secret-file"],
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  );
  let secret;
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.uid !== process.getuid() || s.mode & 0o077 || s.size > 1024) throw Error("unsafe secret");
    secret = fs.readFileSync(fd, "utf8").trim();
  } finally {
    fs.closeSync(fd);
  }
  if (secret.length < 32 || secret.length > 256) throw Error("invalid secret");
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("invalid port");
  server({ secret, spool: values.spool, observer: values["observer-hints"] }).listen(port, "127.0.0.1");
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Receiver startup denied");
    process.exitCode = 2;
  }
}
module.exports = { validSignature, decode, readSpoolFile, enqueue, server, MAX_BODY, MAX_FILES, DELIVERY };
