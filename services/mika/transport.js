"use strict";
const http = require("node:http");
const https = require("node:https");
const { isIPv4 } = require("node:net");
const { createHash } = require("node:crypto");
const { decrypt } = require("../secretCrypto");
const AppError = require("../appError");
const invalid = () => new AppError(409, "mika.invalid");
const hash = s => createHash("sha256").update(s).digest("hex");

// Operators provision the route. User input never supplies a URL, protocol, path or port.
function target(device, raw = process.env.MIKA_ENDPOINTS) {
  let route;
  try {
    route = JSON.parse(raw)[String(device)];
  } catch {
    throw invalid();
  }
  const { ip, host, port, vpn } = route || {};
  if (!isIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535) throw invalid();
  const [a, b] = ip.split(".").map(Number);
  const privateIp =
    a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  if (!privateIp || ip === "100.100.100.200") throw invalid();
  if (host !== undefined) {
    if (typeof host !== "string" || host.length > 253 || !/^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(host))
      throw invalid();
  } else if (vpn !== true || port !== 8765) throw invalid();
  return { ip, host, port, pin: hash(JSON.stringify([ip, host, port])) };
}
const pending = new Map();
async function request(connection, path, body, extra = {}) {
  const id = String(connection.device);
  if ((pending.get(id) || 0) >= 3 || pending.size >= 16) throw new AppError(429, "mika.busy");
  pending.set(id, (pending.get(id) || 0) + 1);
  try {
    return await exchange(connection, path, body, extra);
  } finally {
    const left = pending.get(id) - 1;
    if (left) pending.set(id, left);
    else pending.delete(id);
  }
}
function exchange(connection, path, body, extra) {
  const route = target(connection.device);
  if (route.pin !== connection.pin) throw invalid();
  const token = decrypt(connection.secret);
  if (!/^[\x21-\x7e]{20,512}$/.test(token)) throw invalid();
  const headers = { Accept: "application/json, text/event-stream", Authorization: "Bearer " + token, ...extra };
  if (route.host) headers.Host = route.host + (route.port === 443 ? "" : ":" + route.port);
  const payload = body === undefined ? null : JSON.stringify(body);
  if (payload) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = Buffer.byteLength(payload);
  }
  return new Promise((resolve, reject) => {
    const fail = () => reject(new AppError(503, "mika.offline"));
    const req = (route.host ? https : http).request(
      {
        hostname: route.ip,
        servername: route.host,
        port: route.port,
        path,
        headers,
        agent: false,
        method: payload ? "POST" : "GET",
        signal: AbortSignal.timeout(26000)
      },
      res => {
        if (![200, 201, 202, 204].includes(res.statusCode)) {
          reject(
            new AppError(
              [401, 403].includes(res.statusCode) ? 403 : 409,
              [401, 403].includes(res.statusCode) ? "mika.tokenError" : "mika.remoteError",
              {},
              { diagnosticCode: "MIKA_HTTP_" + res.statusCode }
            )
          );
          res.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        res.on("error", fail);
        res.on("data", c => {
          size += c.length;
          if (size > 1024 * 1024) {
            fail();
            res.destroy();
          } else chunks.push(c);
        });
        res.on("end", () => {
          try {
            resolve({
              value: size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null,
              session: res.headers["mcp-session-id"]
            });
          } catch {
            fail();
          }
        });
      }
    );
    req.on("error", fail);
    req.end(payload);
  });
}
function api(connection, send = request) {
  const route = async (path, body) => (await send(connection, "/api/v1" + path, body)).value;
  const ident = id => {
    if (typeof id !== "string" || !/^[-a-zA-Z0-9_]{1,128}$/.test(id)) throw invalid();
    return id;
  };
  async function handshake() {
    let n = 0,
      session;
    const version = "2025-11-25";
    async function rpc(method, params, notify = false) {
      const id = ++n;
      const { value, session: next } = await send(
        connection,
        "/mcp",
        { jsonrpc: "2.0", method, params, ...(notify ? {} : { id }) },
        { ...(session ? { "Mcp-Session-Id": session } : {}), ...(id === 1 ? {} : { "MCP-Protocol-Version": version }) }
      );
      if (next && /^[\x21-\x7e]{1,256}$/.test(next)) session = next;
      if (notify) return;
      if (value?.id !== id || value.error || !value.result || value.result.isError) throw invalid();
      return value.result;
    }
    const intro = await rpc("initialize", {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: "android-agent-bridge", version: require("../../package.json").version }
    });
    if (intro.protocolVersion !== version) throw invalid();
    await rpc("notifications/initialized", {}, true);
    const list = await rpc("tools/list", {});
    if (!["mika_send", "mika_read", "mika_file"].every(k => list.tools?.some(t => t.name === k))) throw invalid();
    return async (name, args) => (await rpc("tools/call", { name, arguments: args })).structuredContent;
  }
  return {
    async probe() {
      const info = await route("");
      if (
        info?.api_version !== 1 ||
        !Array.isArray(info.capabilities) ||
        !["tasks", "task_recovery"].every(k => info.capabilities.includes(k))
      )
        throw invalid();
      const capabilities = ["tasks", "task_recovery", "task_steer", "task_files", "device_state"].filter(k =>
        info.capabilities.includes(k)
      );
      const mcp = await handshake().then(
        () => true,
        () => false
      );
      return {
        version: String(info.server_version || "")
          .replace(/[^a-zA-Z0-9.+_-]/g, "")
          .slice(0, 36),
        capabilities,
        mcp
      };
    },
    start: (id, goal, uploads = []) =>
      route("/tasks", { goal, request_id: ident(id), ...(uploads.length ? { attachments: uploads } : {}) }),
    read: id => route("/tasks/" + ident(id)),
    action: (id, op, text) => {
      if (!["cancel", "answer", "steer"].includes(op)) throw invalid();
      return route("/tasks/" + ident(id) + "/" + op, op === "cancel" ? {} : { text });
    },
    async chat(text, conversation, cursor) {
      if (!text && (!conversation || !cursor)) throw invalid();
      const call = await handshake();
      const out = await (text
        ? call("mika_send", { text, ...(conversation ? { conversation } : { new: true }) })
        : call("mika_read", { conversation, cursor }));
      if (
        typeof out?.conversation !== "string" ||
        !out.conversation ||
        out.conversation.length > 256 ||
        typeof out.cursor !== "string" ||
        !out.cursor ||
        out.cursor.length > 500 ||
        (conversation && out.conversation !== conversation)
      )
        throw invalid();
      return out;
    },
    async upload(name, bytes) {
      const id = ident((await route("/uploads", { name, size: bytes.length })).upload_id);
      try {
        for (let offset = 0; offset < bytes.length; offset += 131072) {
          const chunk = bytes.subarray(offset, offset + 131072);
          const ack = await route("/uploads/" + id, { offset, data: chunk.toString("base64") });
          if (ack.next_offset !== offset + chunk.length) throw invalid();
        }
        return id;
      } catch (e) {
        await route("/uploads/" + id + "/discard", {}).catch(() => {});
        throw e;
      }
    },
    discard: id => route("/uploads/" + ident(id) + "/discard", {}),
    download: (id, file, offset) => route("/tasks/" + ident(id) + "/files/" + ident(file) + "?offset=" + offset)
  };
}
module.exports = { api, target, hash };
