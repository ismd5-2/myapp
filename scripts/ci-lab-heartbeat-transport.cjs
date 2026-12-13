"use strict";
// mTLS-only heartbeat transport. No shell, restore credentials, or arbitrary payload storage.
const https = require("node:https");
const dns = require("node:dns");
const { isIP } = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { readPrivate, privateDir } = require("./ci-lab-r2-cli.cjs");
const { collect } = require("./ci-lab-heartbeat.cjs");
const { acquireLock } = require("./ci-lab-observer-lock.cjs");
const MAX = 8192;
const ROUTE = "/v1/ldr/heartbeat";
function check(ok, code) {
  if (!ok) throw Error(code);
}
function privateAddress(address) {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split(".").map(Number);
  return address === "127.0.0.1" || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
function lookupPrivate(host, options, callback) {
  dns.lookup(host, { ...options, family: 4, all: true }, (err, records) => {
    if (err) return callback(err);
    if (!records.length || !records.every(r => privateAddress(r.address)))
      return callback(Error("ldr_transport_private_endpoint"));
    if (options.all) return callback(null, records);
    return callback(null, records[0].address, 4);
  });
}
function atomic(root, body) {
  const target = path.join(root, "heartbeat.json");
  const old = fs.lstatSync(target, { throwIfNoEntry: false });
  check(
    !old || (old.isFile() && old.nlink === 1 && old.uid === process.geteuid() && !(old.mode & 0o077)),
    "ldr_transport_target_invalid"
  );
  const tmp = path.join(root, ".heartbeat-" + randomUUID());
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, body);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
    const d = fs.openSync(root, "r");
    try {
      fs.fsyncSync(d);
    } finally {
      fs.closeSync(d);
    }
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
function accept({ root, config, body, now = Date.now() }) {
  root = privateDir(root);
  const fd = acquireLock(root, ".transport-lock");
  try {
    const target = path.join(root, "heartbeat.json");
    let previous = null,
      existing;
    if (fs.lstatSync(target, { throwIfNoEntry: false })) {
      existing = readPrivate(target, MAX);
      const prior = collect({ config, raw: existing, now });
      check(["heartbeat_fresh", "heartbeat_stale"].includes(prior.reason), "ldr_transport_previous_invalid");
      previous = prior.input;
    }
    const next = collect({ config, raw: body, previous, now });
    check(next.reason === "heartbeat_fresh", "ldr_transport_heartbeat_invalid");
    if (existing && next.input.observedAt === previous.observedAt) {
      check(existing.equals(body), "ldr_transport_replay_conflict");
      return "already-received";
    }
    atomic(root, body);
    return "received";
  } finally {
    fs.closeSync(fd);
  }
}
function server({ tls, root, config, clientFingerprint, bodyTimeout = 10000 }) {
  check(/^[A-F0-9]{64}$/.test(clientFingerprint), "ldr_transport_client_pin");
  privateDir(root);
  collect({ config, raw: null });
  const s = https.createServer(
    {
      key: tls.key,
      cert: tls.cert,
      ca: tls.ca,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.3",
      handshakeTimeout: 5000,
      requestTimeout: 10000,
      headersTimeout: 5000,
      maxHeaderSize: 4096
    },
    (req, res) => {
      const reply = code => {
        res.writeHead(code, { "Content-Type": "text/plain", "Cache-Control": "no-store", Connection: "close" });
        res.end(code === 200 ? "ok\n" : "rejected\n");
      };
      const peer = req.socket.getPeerCertificate();
      if (!req.socket.authorized || peer.fingerprint256?.replaceAll(":", "") !== clientFingerprint) return reply(403);
      if (req.method !== "POST" || req.url !== ROUTE || req.headers["content-type"] !== "application/json")
        return reply(404);
      const len = Number(req.headers["content-length"]);
      if (!Number.isInteger(len) || len < 1 || len > MAX || req.headers["transfer-encoding"]) return reply(413);
      const deadline = setTimeout(() => {
        if (!res.writableEnded) reply(408);
      }, bodyTimeout);
      res.once("close", () => clearTimeout(deadline));
      let count = 0,
        done = false;
      const parts = [];
      req.on("data", b => {
        if (done || res.writableEnded) return;
        count += b.length;
        if (count > len || count > MAX) {
          done = true;
          reply(413);
          return;
        }
        parts.push(b);
      });
      req.on("end", () => {
        clearTimeout(deadline);
        if (done || res.writableEnded) return;
        done = true;
        if (count !== len) return reply(400);
        try {
          accept({ root, config, body: Buffer.concat(parts) });
          reply(200);
        } catch {
          reply(409);
        }
      });
      req.on("error", () => {
        done = true;
        res.destroy();
      });
    }
  );
  s.keepAliveTimeout = 1000;
  s.maxConnections = 8;
  return s;
}
function send({ host, port, tls, body }) {
  check(
    typeof host === "string" &&
      /^[A-Za-z0-9.-]{1,253}$/.test(host) &&
      (!isIP(host) || privateAddress(host)) &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535,
    "ldr_transport_endpoint"
  );
  check(Buffer.isBuffer(body) && body.length > 0 && body.length <= MAX, "ldr_transport_body");
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        lookup: lookupPrivate,
        port,
        path: ROUTE,
        method: "POST",
        key: tls.key,
        cert: tls.cert,
        ca: tls.ca,
        rejectUnauthorized: true,
        minVersion: "TLSv1.3",
        agent: false,
        headers: { "Content-Type": "application/json", "Content-Length": body.length }
      },
      res => {
        const parts = [];
        let n = 0;
        res.on("data", b => {
          n += b.length;
          if (n > 128) req.destroy(Error("ldr_transport_response"));
          else parts.push(b);
        });
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(Error("ldr_transport_rejected"));
          if (res.headers["content-type"] !== "text/plain" || !Buffer.concat(parts).equals(Buffer.from("ok\n")))
            return reject(Error("ldr_transport_ack_invalid"));
          resolve({ status: "heartbeat-delivered", readinessAuthorized: false });
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(Error("ldr_transport_timeout")));
    const deadline = setTimeout(() => req.destroy(Error("ldr_transport_timeout")), 15000);
    req.on("close", () => clearTimeout(deadline));
    req.end(body);
  });
}
function credentials(dir) {
  dir = privateDir(dir);
  return Object.fromEntries(["key", "cert", "ca"].map(k => [k, readPrivate(path.join(dir, k + ".pem"), 65536)]));
}
async function main(args) {
  const [op, configFile, tlsDir, location, apply] = args;
  check(args.length === 5 && apply === "--apply" && ["receive", "send"].includes(op), "ldr_transport_apply_required");
  const c = JSON.parse(readPrivate(configFile, 32768)),
    tls = credentials(tlsDir);
  if (op === "send") {
    check(
      Object.keys(c).length === 4 && c.schema === 1 && c.repositoryId === require("./ci-repository.cjs").repositoryContext().repositoryId && typeof c.host === "string",
      "ldr_transport_config"
    );
    return send({ host: c.host, port: c.port, tls, body: readPrivate(location, MAX) });
  }
  check(
    Object.keys(c).length === 6 &&
      c.schema === 1 &&
      c.repositoryId === require("./ci-repository.cjs").repositoryContext().repositoryId &&
      privateAddress(c.bind) &&
      Number.isInteger(c.port) &&
      c.port >= 1024 &&
      c.port <= 65535,
    "ldr_transport_config"
  );
  const s = server({ tls, root: location, config: c.collector, clientFingerprint: c.clientFingerprint });
  await new Promise((resolve, reject) => {
    s.once("error", reject);
    s.listen(c.port, c.bind, resolve);
  });
  return { status: "receiver-listening", readinessAuthorized: false };
}
module.exports = { accept, server, send, main };
if (require.main === module) {
  process.umask(0o077);
  main(process.argv.slice(2))
    .then(x => console.log(JSON.stringify(x)))
    .catch(e => {
      console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_transport_failed");
      process.exitCode = 2;
    });
}
