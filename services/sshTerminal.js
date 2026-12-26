/**
 * Admin-only SSH terminal sessions. Credentials live only in memory for the
 * lifetime of a Socket.IO connection and are never persisted or logged.
 */
const crypto = require("node:crypto");
const { Client } = require("ssh2");
const AppError = require("./appError");
const vpsSsh = require("./vpsSsh");
const SshKnownHost = require("../models/SshKnownHost");
const VpsNode = require("../models/VpsNode");
const AdminOperationHost = require("../models/AdminOperationHost");

const sessions = new Map();
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_PRIVATE_KEY_BYTES = 64 * 1024;

function text(value, max) {
  const result = String(value ?? "").trim();
  return result && Buffer.byteLength(result) <= max ? result : "";
}

function fingerprint(key) {
  return "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/g, "");
}

function publicError(error) {
  const code = String(error?.level || error?.code || "").toLowerCase();
  if (code.includes("client-authentication") || code.includes("authentication")) return "authentication_failed";
  if (code.includes("timeout") || error?.message === "Timed out while waiting for handshake") return "timeout";
  return "connection_failed";
}

function close(socket, { emit = true, reason = "disconnected" } = {}) {
  const current = sessions.get(socket.id);
  if (!current) return;
  sessions.delete(socket.id);
  clearTimeout(current.idleTimer);
  try {
    current.stream?.end();
  } catch {}
  try {
    current.client.end();
  } catch {}
  if (emit && socket.connected) socket.emit("ssh:state", { connected: false, reason });
}

function armIdle(socket) {
  const current = sessions.get(socket.id);
  if (!current) return;
  clearTimeout(current.idleTimer);
  current.idleTimer = setTimeout(() => close(socket, { reason: "idle_timeout" }), IDLE_TIMEOUT_MS);
  current.idleTimer.unref?.();
}

function normalized(input = {}) {
  const host = text(input.host, 253);
  const username = text(input.username, 128);
  const port = Number(input.port || 22);
  const password = String(input.password ?? "");
  const privateKey = String(input.privateKey ?? "");
  const passphrase = String(input.passphrase ?? "");
  const expectedFingerprint = text(input.fingerprint, 160);

  if (!host || !/^[a-zA-Z0-9._:\-\[\]]+$/.test(host)) throw new AppError(400, "errors.validation");
  if (!username || /[\r\n\0]/.test(username)) throw new AppError(400, "errors.validation");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError(400, "errors.validation");
  if (!password && !privateKey) throw new AppError(400, "errors.validation");
  if (Buffer.byteLength(password) > 2048 || Buffer.byteLength(passphrase) > 2048)
    throw new AppError(400, "errors.validation");
  if (Buffer.byteLength(privateKey) > MAX_PRIVATE_KEY_BYTES) throw new AppError(400, "errors.validation");
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(expectedFingerprint)) throw new AppError(400, "errors.validation");

  return { host, username, port, password, privateKey, passphrase, expectedFingerprint };
}

function requireAdmin(socket) {
  if (socket.data.role !== "admin" || !socket.data.userId || socket.data.sessionInvalid || !socket.connected)
    throw new AppError(403, "errors.forbidden");
}

function target(input = {}) {
  const host = text(input.host, 253).toLowerCase();
  const port = Number(input.port || 22);
  if (!host || !/^[a-z0-9._:\-\[\]]+$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new AppError(400, "errors.validation");
  return { host, port };
}

function codedError(code) {
  return Object.assign(new Error(code), { publicCode: code });
}

async function knownHost(socket, host, port) {
  // Registered VPS identities take precedence over user approvals.
  const [fleet, managed, saved] = await Promise.all([
    VpsNode.findOne({ address: host, port, activeRegistration: true }).select("fingerprint").lean(),
    AdminOperationHost.findOne({ address: host, port, enabled: true }).select("fingerprint").lean(),
    SshKnownHost.findOne({ userId: String(socket.data.userId), host, port }).lean()
  ]);
  if (fleet?.fingerprint) return { fingerprint: fleet.fingerprint, source: "managed" };
  if (managed?.fingerprint) return { fingerprint: managed.fingerprint, source: "managed" };
  return { fingerprint: saved?.fingerprint || "", source: saved ? "saved" : "" };
}

function observeError(error) {
  if (error.publicCode || error.statusCode) return error;
  return codedError(error.code === "invalid_connection" ? "invalid_connection" : "connection_failed");
}

// Observe the SSH host key during key exchange. No password or private key is sent.
async function probe(socket, input) {
  requireAdmin(socket);
  const { host, port } = target(input);
  let result;
  try {
    result = await vpsSsh.observe(host.replace(/^\[|\]$/g, ""), port);
  } catch (error) {
    throw observeError(error);
  }
  requireAdmin(socket);
  const known = await knownHost(socket, host, port);
  requireAdmin(socket);
  return {
    host,
    port,
    fingerprint: result.fingerprint,
    trustedFingerprint: known.fingerprint,
    source: known.source,
    verified: Boolean(known.fingerprint && known.fingerprint === result.fingerprint),
    changed: Boolean(known.fingerprint && known.fingerprint !== result.fingerprint)
  };
}

async function trust(socket, input) {
  requireAdmin(socket);
  const { host, port } = target(input);
  const expectedFingerprint = text(input.fingerprint, 160);
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(expectedFingerprint) || input.confirmed !== true)
    throw new AppError(400, "errors.validation");
  // Re-observe immediately before persisting so stale UI results cannot be trusted.
  const observed = await probe(socket, { host, port });
  if (observed.fingerprint !== expectedFingerprint) throw codedError("host_key_mismatch");
  if (observed.source === "managed" && observed.changed) throw codedError("managed_host_key_changed");
  if (observed.changed && input.replace !== true) throw codedError("host_key_changed");
  requireAdmin(socket);
  await SshKnownHost.findOneAndUpdate(
    { userId: String(socket.data.userId), host, port },
    { $set: { fingerprint: expectedFingerprint } },
    { upsert: true, runValidators: true }
  );
  requireAdmin(socket);
  return { host, port, fingerprint: expectedFingerprint, verified: true };
}

// Preserve manually pinned connections, but never let the client override a known VPS identity.
async function verifyKnown(socket, input) {
  requireAdmin(socket);
  const { host, port } = target(input);
  const expectedFingerprint = text(input.fingerprint, 160);
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(expectedFingerprint)) throw new AppError(400, "errors.validation");
  const known = await knownHost(socket, host, port);
  requireAdmin(socket);
  if (known.fingerprint && known.fingerprint !== expectedFingerprint) throw codedError("host_key_mismatch");
}

async function connect(socket, input) {
  if (socket.data.role !== "admin" || !socket.data.userId || socket.data.sessionInvalid)
    throw new AppError(403, "errors.forbidden");
  close(socket, { emit: false });

  const options = normalized(input);
  const client = new Client();
  // Thu hồi socket cũng phải đóng được kết nối đang bắt tay, trước khi có shell.
  sessions.set(socket.id, { client, stream: null, idleTimer: null });
  let observedFingerprint = "",
    fingerprintMismatch = false;

  const result = await new Promise((resolve, reject) => {
    let settled = false;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      error ? reject(error) : resolve(value);
    };

    client
      .on("ready", () => {
        if (!socket.connected || socket.data.sessionInvalid || sessions.get(socket.id)?.client !== client)
          return done(Object.assign(new Error("forbidden"), { publicCode: "forbidden" }));
        client.shell({ term: "xterm-256color", cols: 120, rows: 32 }, (error, stream) => {
          if (error) return done(error);
          if (!socket.connected || socket.data.sessionInvalid || sessions.get(socket.id)?.client !== client) {
            stream.end();
            return done(Object.assign(new Error("forbidden"), { publicCode: "forbidden" }));
          }
          const session = { client, stream, idleTimer: null };
          sessions.set(socket.id, session);
          armIdle(socket);

          const output = chunk => {
            if (sessions.get(socket.id) !== session) return;
            if (!socket.connected || socket.data.sessionInvalid) return close(socket, { emit: false });
            armIdle(socket);
            const value = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
            socket.emit("ssh:output", value.slice(0, 65536));
          };
          stream.on("data", output);
          stream.stderr?.on("data", output);
          stream.on("close", () => {
            if (sessions.get(socket.id) === session) close(socket, { reason: "remote_closed" });
          });

          done(null, {
            connected: true,
            host: options.host,
            port: options.port,
            username: options.username,
            fingerprint: observedFingerprint
          });
        });
      })
      .on("error", error => {
        const code = fingerprintMismatch ? "host_key_mismatch" : publicError(error);
        if (!settled) done(Object.assign(new Error(code), { publicCode: code }));
        else if (sessions.get(socket.id)?.client === client) close(socket, { reason: code });
      })
      .on("close", () => {
        if (!settled)
          done(
            Object.assign(new Error("connection_closed"), {
              publicCode: socket.data.sessionInvalid ? "forbidden" : "connection_failed"
            })
          );
        if (sessions.get(socket.id)?.client === client) close(socket, { reason: "remote_closed" });
      });

    client.connect({
      host: options.host.replace(/^\[|\]$/g, ""),
      port: options.port,
      username: options.username,
      password: options.password || undefined,
      privateKey: options.privateKey || undefined,
      passphrase: options.passphrase || undefined,
      readyTimeout: 10000,
      keepaliveInterval: 10000,
      keepaliveCountMax: 3,
      hostVerifier: key => {
        observedFingerprint = fingerprint(key);
        fingerprintMismatch = Boolean(options.expectedFingerprint !== observedFingerprint);
        return !fingerprintMismatch;
      }
    });
  }).catch(error => {
    if (sessions.get(socket.id)?.client === client) close(socket, { emit: false });
    try {
      client.end();
    } catch {}
    throw Object.assign(error, { publicCode: error.publicCode || publicError(error) });
  });

  return result;
}

function input(socket, value) {
  const current = sessions.get(socket.id);
  if (!current?.stream || !socket.connected) return false;
  const data = String(value ?? "");
  if (!data || Buffer.byteLength(data) > 8192) return false;
  armIdle(socket);
  current.stream.write(data);
  return true;
}

function resize(socket, input = {}) {
  const current = sessions.get(socket.id);
  if (!current?.stream) return false;
  const cols = Math.min(240, Math.max(20, Number(input.cols) || 120));
  const rows = Math.min(80, Math.max(8, Number(input.rows) || 32));
  current.stream.setWindow(rows, cols, 0, 0);
  armIdle(socket);
  return true;
}

module.exports = { connect, input, resize, close, probe, trust, verifyKnown };
