"use strict";
// Loopback-only HTTP receiver. No GitHub token, no GitHub API, no merge.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac, timingSafeEqual, randomUUID } = require("node:crypto");
const { classify } = require("./ci-admission-event.cjs");
const MAX_BODY = 256 * 1024,
  MAX_FILES = 256;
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
function enqueue(dir, delivery, signature, raw) {
  if (!DELIVERY.test(delivery)) throw Error("invalid delivery");
  const files = fs.readdirSync(dir);
  const target = path.join(dir, delivery.toLowerCase() + ".json");
  if (files.includes(path.basename(target))) return "duplicate";
  if (files.length >= MAX_FILES) throw Error("spool capacity reached");
  const temp = path.join(dir, ".tmp-" + randomUUID());
  try {
    const fd = fs.openSync(temp, "wx", 0o640);
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ delivery: delivery.toLowerCase(), signature, body: raw.toString("base64") })
      );
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // No replacement of an existing delivery, including across processes.
    try {
      fs.linkSync(temp, target);
    } catch (e) {
      if (e.code === "EEXIST") return "duplicate";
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
function server({ secret, spool }) {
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
    let released = false;
    const release = () => {
      if (!released) {
        inflight--;
        released = true;
      }
    };
    res.on("close", release);
    const chunks = [];
    let size = 0,
      over = false;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        over = true;
        reply(413, "too_large");
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", () => {
      release();
    });
    req.on("end", () => {
      if (over) return;
      const raw = Buffer.concat(chunks);
      let payload;
      try {
        payload = decode(raw, signature, secret);
      } catch {
        return reply(401, "denied");
      }
      if (req.headers["x-github-event"] !== "workflow_run" || !classify(payload)) return reply(202, "ignored");
      try {
        reply(202, enqueue(spool, delivery, signature, raw));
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
      "secret-file": { type: "string" }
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
  server({ secret, spool: values.spool }).listen(port, "127.0.0.1");
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Receiver startup denied");
    process.exitCode = 2;
  }
}
module.exports = { validSignature, decode, enqueue, server, MAX_BODY, MAX_FILES, DELIVERY };
