"use strict";
const { Client } = require("ssh2");
const { keypair, validPrivateKey } = require("./sshKeys");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const plan = require("./vpsPlan");
const fp = key => "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
const fail = code => Object.assign(new Error(code), { code });
function connect(options, { signal, observe = false, compress = false } = {}) {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let seen = "",
      settled = false;
    const abort = () => {
      client.destroy();
      finish(fail("operation_interrupted"));
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      error ? reject(error) : resolve(value);
    };
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    client.on("error", error => {
      client.destroy();
      if (observe && seen) finish(null, { fingerprint: seen, verification: "observed_tofu" });
      else
        finish(
          fail(
            seen && seen !== options.fingerprint
              ? "host_identity_changed"
              : error.level === "client-authentication"
                ? "ssh_authentication_failed"
                : "ssh_unreachable"
          )
        );
    });
    client.on("ready", () => finish(null, client));
    client.connect({
      host: options.address,
      port: options.port,
      username: options.username || "observe",
      password: options.password,
      privateKey: options.privateKey,
      passphrase: options.passphrase,
      readyTimeout: 10000,
      keepaliveInterval: 10000,
      keepaliveCountMax: 2,
      ...(compress ? { algorithms: { compress: ["zlib@openssh.com", "zlib", "none"] } } : {}),
      hostVerifier: key => {
        seen = fp(key);
        return !observe && seen === options.fingerprint;
      }
    });
  });
}
async function observe(address, port) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(address || "") || !Number.isInteger(port) || port < 1 || port > 65535)
    throw fail("invalid_connection");
  return connect({ address, port }, { observe: true });
}
function channel(client, command) {
  return new Promise((resolve, reject) =>
    client.exec(command, (error, stream) => (error ? reject(fail("ssh_command_failed")) : resolve(stream)))
  );
}
async function execute(client, command, input = "", { signal, onRecord, timeoutMs = 120000, maxBytes = 262144 } = {}) {
  if (signal?.aborted) throw fail("operation_interrupted");
  const stream = await channel(client, command);
  let output = "",
    errors = "",
    buffer = "",
    bytes = 0,
    settled = false;
  return new Promise((resolve, reject) => {
    const end = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      error ? reject(error) : resolve(value);
    };
    const abort = () => {
      stream.destroy();
      end(fail("operation_interrupted"));
    };
    const timer = setTimeout(() => {
      stream.destroy();
      end(fail("ssh_command_timeout"));
    }, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    stream.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        stream.destroy();
        end(fail("ssh_output_budget"));
        return;
      }
      const text = chunk.toString();
      output += text;
      buffer += text;
      while (buffer.includes("\n")) {
        const at = buffer.indexOf("\n"),
          line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        try {
          const record = JSON.parse(line);
          if (record.event) onRecord?.(record);
        } catch {}
      }
    });
    stream.stderr.on("data", chunk => {
      errors = (errors + chunk.toString()).slice(-4096);
    });
    stream.on("error", () => end(fail("ssh_transport_lost")));
    stream.on("close", code => {
      const lines = output.trim().split("\n");
      let result;
      try {
        result = JSON.parse(lines.at(-1));
      } catch {}
      if (code || result?.error)
        return end(
          Object.assign(fail(result?.error?.code || result?.error || "host_command_failed"), {
            detail: plan.redact(result?.error?.detail || errors)
          })
        );
      end(null, result ?? output.trim());
    });
    stream.end(input);
  });
}
// A rejected command has not executed. Never retry a timeout or a transport
// failure, and do not persist this transient capability in connection secrets.
const legacyFleet = new WeakSet();
function fleetCommand(connection, action) {
  return (legacyFleet.has(connection) ? "quangit-fleet " : "ismd5-fleet ") + action;
}
async function call(connection, action, input = {}, options = {}) {
  if (!/^[a-z-]{3,32}$/.test(action)) throw fail("invalid_action");
  const client = await connect(connection, options);
  try {
    const data = JSON.stringify(input);
    try {
      return await execute(client, fleetCommand(connection, action), data, options);
    } catch (error) {
      if (error.code !== "command_not_allowed" || legacyFleet.has(connection)) throw error;
      const response = await execute(client, "quangit-fleet " + action, data, options);
      legacyFleet.add(connection);
      return response;
    }
  } finally {
    client.end();
  }
}
function sftp(client) {
  return new Promise((resolve, reject) => client.sftp((error, value) => (error ? reject(error) : resolve(value))));
}
async function put(client, name, content, mode = 0o600) {
  const ftp = await sftp(client);
  try {
    await new Promise((resolve, reject) => {
      const out = ftp.createWriteStream(name, { mode });
      out.on("error", reject);
      out.on("close", resolve);
      out.end(content);
    });
  } finally {
    ftp.end();
  }
}
async function bootstrapIdentity(connection, options = {}) {
  const client = await connect(connection, options);
  try {
    const value = await execute(client, "cat /etc/machine-id", "", options);
    if (!/^[a-f0-9]{32}$/.test(value)) throw fail("host_identity_unavailable");
    return crypto.createHash("sha256").update(value).digest("hex");
  } finally {
    client.end();
  }
}
async function bootstrap(connection, input, options = {}) {
  const client = await connect(connection, options);
  let dir = "";
  try {
    const preflight = await execute(client, "umask 077; mktemp -d /tmp/ismd5-enroll.XXXXXXXXXXXX", "", options);
    dir = String(preflight);
    if (!/^\/tmp\/ismd5-enroll\.[a-zA-Z0-9]{12}$/.test(dir)) throw fail("bootstrap_directory_invalid");
    for (const [name, source] of [
      ["install.sh", "vps-bootstrap.sh"],
      ["agent.php", "vps-node-agent.php"],
      ["common.php", "vps-host-common.php"]
    ])
      await put(client, dir + "/" + name, await fs.readFile(path.join(__dirname, "../scripts", source)), 0o700);
    await put(client, dir + "/input.json", JSON.stringify(input));
    const command = "/bin/sh " + dir + "/install.sh " + dir;
    let prefix = "",
      secret = "";
    if (connection.username !== "root") {
      try {
        await execute(client, "sudo -n true", "", options);
        prefix = "sudo -n ";
      } catch {
        secret = connection.sudoPassword || connection.password || "";
        if (!secret) throw fail("sudo_password_required");
        prefix = "sudo -S -p '' ";
      }
    }
    return await execute(client, prefix + command, secret ? secret + "\n" : "", {
      ...options,
      timeoutMs: 1200000,
      maxBytes: 1048576
    });
  } finally {
    if (dir) await execute(client, "rm -rf -- " + dir, "", { timeoutMs: 10000 }).catch(() => {});
    client.end();
  }
}
async function transfer(source, target, { sourceCommand, targetCommand, sourceInput, targetInput, signal, onBytes }) {
  signal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(900000)]);
  const connections = await Promise.allSettled([
    connect(source, { signal, compress: true }),
    connect(target, { signal, compress: true })
  ]);
  if (connections.some(x => x.status === "rejected")) {
    for (const x of connections) if (x.status === "fulfilled") x.value.destroy();
    throw connections.find(x => x.status === "rejected").reason;
  }
  const [a, b] = connections.map(x => x.value);
  try {
    const [read, write] = await Promise.all([channel(a, sourceCommand), channel(b, targetCommand)]);
    let bytes = 0,
      errors = "";
    read.stderr.on("data", chunk => {
      errors = (errors + chunk.toString()).slice(-1024);
    });
    write.stderr.on("data", chunk => {
      errors = (errors + chunk.toString()).slice(-1024);
    });
    const exit = stream =>
      new Promise((resolve, reject) => {
        stream.on("close", code =>
          code ? reject(Object.assign(fail("artifact_transfer_failed"), { detail: plan.redact(errors) })) : resolve()
        );
        stream.on("error", () => reject(fail("artifact_transfer_interrupted")));
      });
    const sourceExit = exit(read),
      targetExit = exit(write);
    if (targetInput) write.write(JSON.stringify(targetInput) + "\n");
    if (sourceInput) read.end(JSON.stringify(sourceInput));
    else read.end();
    read.on("data", chunk => {
      bytes += chunk.length;
      onBytes?.(bytes);
    });
    let answer = "";
    write.on("data", chunk => {
      answer = (answer + chunk.toString()).slice(-8192);
    });
    await Promise.all([pipeline(read, write, { signal }), sourceExit, targetExit]);
    return { bytes, answer };
  } finally {
    a.destroy();
    b.destroy();
  }
}
module.exports = {
  connect,
  observe,
  execute,
  call,
  fleetCommand,
  bootstrapIdentity,
  bootstrap,
  transfer,
  fp,
  keypair,
  validPrivateKey
};
