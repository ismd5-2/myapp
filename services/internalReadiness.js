const fs = require("node:fs/promises");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const socketPath = "/tmp/quangit-readiness/ready.sock";
// The managed peer's SSH key permits this fixed loopback destination.
const peerListener = { host: "127.0.0.1", port: 39081 };
const endpoint = "/api/system/ready";

function localSocket() {
  return process.env.VPS_NODE_ID ? null : socketPath;
}

async function prepareSocket(socket) {
  const directory = path.dirname(socket);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const dir = await fs.lstat(directory);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o7777) !== 0o700) {
    throw new Error("readiness_directory_permissions");
  }

  const existing = await fs.lstat(socket).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (existing) {
    if (!existing.isSocket() || existing.uid !== process.getuid()) throw new Error("readiness_socket_invalid");
    // SIGKILL can leave an inode behind. Remove it only if its listener is gone.
    await new Promise((resolve, reject) => {
      const client = net.createConnection(socket);
      client.setTimeout(300, () => client.destroy(new Error("readiness_socket_busy")));
      client.on("error", error => (error.code === "ECONNREFUSED" ? resolve() : reject(error)));
      client.on("connect", () => {
        client.destroy();
        reject(new Error("readiness_socket_busy"));
      });
    });
    await fs.unlink(socket);
  }
}

async function listen(webServer, { socket = localSocket() } = {}) {
  if (socket) await prepareSocket(socket);
  const server = http.createServer({ requestTimeout: 2000, headersTimeout: 1500 }, (req, res) => {
    if (req.method !== "GET" || req.url !== endpoint) {
      res.writeHead(404).end();
      return;
    }
    const data = require("./health").ready();
    const ready = webServer.listening && data.ready;
    res.writeHead(ready ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ...data, ready }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socket ?? peerListener, resolve);
  });
  try {
    if (socket) await fs.chmod(socket, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return server;
}

function request(socket = localSocket()) {
  const connection = socket ? { socketPath: socket } : { hostname: peerListener.host, port: peerListener.port };
  return new Promise((resolve, reject) => {
    const req = http.get({ ...connection, path: endpoint, agent: false }, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", chunk => {
        raw += chunk;
        if (raw.length > 16384) req.destroy(new Error("readiness_response_too_large"));
      });
      res.on("error", reject);
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        } catch {
          reject(new Error("readiness_response_invalid"));
        }
      });
    });
    req.on("error", reject);
    req.setTimeout(1500, () => req.destroy(new Error("readiness_timeout")));
  });
}

async function assertReady(sha) {
  const { status, body } = await request();
  if (status !== 200 || body?.ready !== true || body.release?.releaseSha !== sha || body.checks?.addons !== "ready") {
    throw new Error("release_readiness_mismatch");
  }
}

module.exports = { listen, request, assertReady };
