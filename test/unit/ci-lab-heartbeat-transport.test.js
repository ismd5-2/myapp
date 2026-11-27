"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { generateKeyPairSync, X509Certificate } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const https = require("node:https");
const h = require("../../scripts/ci-lab-heartbeat.cjs"),
  transport = require("../../scripts/ci-lab-heartbeat-transport.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ldr-tls-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const inbox = path.join(root, "inbox");
  fs.mkdirSync(inbox, { mode: 0o700 });
  const key = generateKeyPairSync("ed25519").privateKey;
  const config = {
    schema: 1,
    repositoryId: 1414460988,
    labId: "lab1",
    heartbeatPublicKey: h.keyDer(key),
    observerPublicKey: h.keyDer(generateKeyPairSync("ed25519").privateKey),
    restorePublicKey: h.keyDer(generateKeyPairSync("ed25519").privateKey),
    backups: []
  };
  return { root, inbox, key, config };
}
test("inbox verifies signature, rejects stale and replay, duplicate is idempotent", t => {
  const f = fixture(t),
    now = Date.now(),
    body = h.emit({ labId: "lab1", key: f.key, now: now - 1000 });
  const a = { root: f.inbox, config: f.config, now, body };
  assert.equal(transport.accept(a), "received");
  assert.equal(transport.accept(a), "already-received");
  assert.throws(
    () => transport.accept({ ...a, body: h.emit({ labId: "lab1", key: f.key, now: now - 2000 }) }),
    /heartbeat_invalid/
  );
  assert.throws(() => transport.accept({ ...a, body: Buffer.from("invalid") }), /heartbeat_invalid/);
  assert.throws(() => transport.accept({ ...a, body: Buffer.concat([body, Buffer.from("\n")]) }), /replay_conflict/);
  assert.deepEqual(fs.readFileSync(path.join(f.inbox, "heartbeat.json")), body);
});
test("real loopback mTLS requires pinned client and signed heartbeat", async t => {
  const f = fixture(t),
    openssl = (...a) => execFileSync("openssl", a, { cwd: f.root, stdio: "ignore" });
  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-days",
    "1",
    "-subj",
    "/CN=LDR Test CA"
  );
  for (const n of ["server", "client", "other"]) {
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", n + ".key", "-out", n + ".csr", "-subj", "/CN=" + n);
    fs.writeFileSync(
      path.join(f.root, n + ".ext"),
      n === "server" ? "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n" : "extendedKeyUsage=clientAuth\n"
    );
    openssl(
      "x509",
      "-req",
      "-in",
      n + ".csr",
      "-CA",
      "ca.pem",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-out",
      n + ".pem",
      "-days",
      "1",
      "-extfile",
      n + ".ext"
    );
  }
  const tls = n => ({
    key: fs.readFileSync(path.join(f.root, n + ".key")),
    cert: fs.readFileSync(path.join(f.root, n + ".pem")),
    ca: fs.readFileSync(path.join(f.root, "ca.pem"))
  });
  const pin = new X509Certificate(tls("client").cert).fingerprint256.replaceAll(":", "");
  const s = transport.server({
    tls: tls("server"),
    root: f.inbox,
    config: f.config,
    clientFingerprint: pin,
    bodyTimeout: 200
  });
  await new Promise((resolve, reject) => {
    s.once("error", reject);
    s.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => s.close(resolve)));
  const body = h.emit({ labId: "lab1", key: f.key }),
    args = { host: "127.0.0.1", port: s.address().port, body, tls: tls("client") };
  assert.equal((await transport.send(args)).status, "heartbeat-delivered");
  await assert.rejects(transport.send({ ...args, tls: tls("other") }), /rejected/);
  await assert.rejects(transport.send({ ...args, body: Buffer.from("invalid") }), /rejected/);
  assert.throws(() => transport.send({ ...args, host: "8.8.8.8" }), /transport_endpoint/);
  const slowStatus = await new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: args.host,
        port: args.port,
        method: "POST",
        path: "/v1/ldr/heartbeat",
        ...tls("client"),
        headers: { "Content-Type": "application/json", "Content-Length": 10 }
      },
      res => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }
    );
    req.once("error", reject);
    req.write("{");
  });
  assert.equal(slowStatus, 408);
  assert.deepEqual(fs.readFileSync(path.join(f.inbox, "heartbeat.json")), body);
  const fake = https.createServer(tls("server"), (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("invalid acknowledgement\n");
  });
  await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => fake.close(resolve)));
  await assert.rejects(transport.send({ ...args, port: fake.address().port }), /ack_invalid/);
});
