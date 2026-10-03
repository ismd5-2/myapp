/** Admin update manager. Host actions are executed through a forced-command SSH key. */
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { Client } = require("ssh2");
const AppError = require("./appError");
const logger = require("./logger");

const watchers = new Set();
let timer = null;
let last = null;
let busy = false;

function fingerprint(key) {
  return "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/g, "");
}
function settings() {
  return {
    host: process.env.UPDATE_SSH_HOST || "host.docker.internal",
    port: Number(process.env.UPDATE_SSH_PORT || 22),
    username: process.env.UPDATE_SSH_USER || "root",
    privateKeyPath: process.env.UPDATE_SSH_PRIVATE_KEY || "/run/secrets/system_update_key",
    expectedFingerprint: String(process.env.UPDATE_SSH_FINGERPRINT || "").trim()
  };
}
async function available() {
  const config = settings();
  if (!config.expectedFingerprint || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    return false;
  try {
    const stat = await fs.stat(config.privateKeyPath);
    return stat.isFile() && stat.size > 0 && stat.size <= 65536;
  } catch {
    return false;
  }
}
function allowed(command) {
  return (
    command === "check" ||
    command === "status" ||
    command === "history" ||
    command === "deploy" ||
    /^rollback [0-9a-f]{40}$/i.test(command)
  );
}
async function run(command) {
  if (!allowed(command)) throw new AppError(400, "errors.validation");
  const config = settings();
  if (!(await available())) throw new AppError(503, "errors.service_unavailable");
  const privateKey = await fs.readFile(config.privateKeyPath, "utf8");

  return new Promise((resolve, reject) => {
    const client = new Client();
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      try {
        client.end();
      } catch {}
      error ? reject(error) : resolve(value);
    };
    const timeout = setTimeout(() => finish(new AppError(504, "errors.timeout")), 30000);
    timeout.unref?.();

    client
      .on("ready", () => {
        client.exec(command, (error, stream) => {
          if (error) {
            clearTimeout(timeout);
            return finish(error);
          }
          let output = "";
          let stderr = "";
          stream.on("data", chunk => {
            output += String(chunk);
            if (output.length > 262144) stream.close();
          });
          stream.stderr.on("data", chunk => {
            stderr += String(chunk);
            if (stderr.length > 32768) stderr = stderr.slice(-32768);
          });
          stream.on("close", code => {
            clearTimeout(timeout);
            let data;
            try {
              const lines = output.trim().split("\n").filter(Boolean);
              data = JSON.parse(lines.at(-1) || "{}");
            } catch {
              return finish(new Error("invalid_update_agent_response"));
            }
            if (data?.error || code !== 0) {
              const reason = String(data?.error || stderr || "update_agent_failed").slice(0, 500);
              return finish(Object.assign(new Error(reason), { code: "UPDATE_AGENT_FAILED" }));
            }
            finish(null, data);
          });
        });
      })
      .on("error", error => {
        clearTimeout(timeout);
        finish(error);
      })
      .connect({
        host: config.host,
        port: config.port,
        username: config.username,
        privateKey,
        readyTimeout: 10000,
        keepaliveInterval: 5000,
        keepaliveCountMax: 2,
        hostVerifier: key => fingerprint(key) === config.expectedFingerprint
      });
  });
}
function normalized(data) {
  return {
    ...data,
    available: true,
    packageVersion: require("../package.json").version
  };
}
async function status() {
  if (!(await available())) return { available: false, packageVersion: require("../package.json").version };
  try {
    last = normalized(await run("status"));
    return last;
  } catch (error) {
    logger.warn("system_updates.status_failed", { error });
    return { available: false, packageVersion: require("../package.json").version, error: "unavailable" };
  }
}
async function check() {
  const data = normalized(await run("check"));
  last = data;
  await publish(data);
  return data;
}
async function trigger(action, target = "") {
  if (!["deploy", "rollback"].includes(action)) throw new AppError(400, "errors.validation");
  const command = action === "deploy" ? "deploy" : "rollback " + String(target).toLowerCase();
  const data = await run(command);
  await refreshAndPublish().catch(() => {});
  return data;
}
async function publish(data = null) {
  if (!watchers.size) return;
  const payload = data || last || (await status());
  for (const socket of watchers) {
    if (socket.connected && socket.data.role === "admin") socket.emit("system:updates", payload);
  }
}
async function refreshAndPublish() {
  if (busy) return;
  busy = true;
  try {
    const data = await status();
    await publish(data);
    const running = ["queued", "running"].includes(data?.state?.status);
    if (!running && timer && !watchers.size) stopTimer();
  } finally {
    busy = false;
  }
}
function startTimer() {
  if (timer) return;
  timer = setInterval(() => refreshAndPublish().catch(() => {}), 2000);
  timer.unref?.();
}
function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}
async function subscribe(socket) {
  if (socket.data.role !== "admin" || !socket.data.userId) throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  startTimer();
  return status();
}
function unsubscribe(socket) {
  watchers.delete(socket);
  if (!watchers.size) stopTimer();
}
function close() {
  watchers.clear();
  stopTimer();
}

module.exports = { available, status, check, trigger, subscribe, unsubscribe, close, settings, allowed };
