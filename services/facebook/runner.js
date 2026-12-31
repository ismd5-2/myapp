"use strict";
// A child has no listening port, inherited application secrets, writable credentials file or log stream.
const { maxBase64 } = require("../mcp/attachmentLimits");
const cp = require("node:child_process");
const { createHmac } = require("node:crypto");
const path = require("node:path");
const { equal } = require("../zaloBot/common");
const { bridge } = require("./hooks");
const { bridgeBinary } = require("./bridgeBinary");
const { allowedPeer, numeric, connectionIssues, goDiagnostic } = require("./config");
const { z } = require("zod");
// Private signed pipe only. The external webhook cannot request extra startup time.
const envelope = {
  account: z.string().refine(numeric),
  at: z.number().int(),
  nonce: z.string().regex(/^[a-f0-9]{32}$/)
};
const failure = z.strictObject({
  ...envelope,
  action: z.literal("connectionError"),
  reason: z.enum(connectionIssues),
  goDiagnostic: goDiagnostic.optional()
});
const startup = z.strictObject({
  ...envelope,
  action: z.literal("goStartup"),
  seconds: z.number().int().min(1).max(420)
});
const result = z.strictObject({
  ...envelope,
  action: z.literal("operationResult"),
  ticket: z.string().regex(/^[\w-]{24}$/),
  ok: z.boolean(),
  output: z.string().max(maxBase64)
});

function launch(cfg, run, probe, onPacket) {
  const env = { PATH: process.env.PATH, LANG: "C.UTF-8" };
  if (cfg.session.e2ee) {
    const verified = bridgeBinary();
    if (!verified) throw Error("missing_bridge");
    Object.assign(env, verified);
  }
  const child = cp.spawn(
    "python3",
    ["-I", "-B", "-u", path.resolve(__dirname, "../../integrations/facebook/managed.py")],
    {
      env,
      stdio: ["ignore", "ignore", "ignore", "pipe"],
      cwd: "/"
    }
  );
  const socket = child.stdio[3];
  let timer,
    outstanding,
    timeout,
    downloading,
    cancelled = false;
  function stop() {
    clearTimeout(timer);
    socket?.destroy();
    if (!child.killed && child.exitCode === null) child.kill("SIGKILL");
  }
  child.on("error", stop);
  child.once("exit", () => socket?.destroy());
  function watchdog(ms, reason = "timeout") {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timeout = reason;
      stop();
    }, ms);
    timer.unref();
  }
  async function processPackets() {
    if (!socket) throw Error("missing_pipe");
    // Bound the session/ID check separately from the SDK's multi-phase Go handshake.
    watchdog(45000);
    socket.setEncoding("utf8");
    socket.write(JSON.stringify({ account: cfg.account, run, probe, key: cfg.key, ...cfg.session }) + "\n");
    let buffer = "",
      sequence = 0,
      ready = false;
    for await (const bytes of socket) {
      buffer += bytes;
      if (buffer.length > (downloading ? maxBase64 + 65536 : outstanding ? 3100000 : 65536))
        throw Error("invalid_frame");
      const end = buffer.indexOf("\n");
      if (end < 0) continue;
      if (end !== buffer.length - 1 || buffer[64] !== " ") throw Error("invalid_frame");
      const raw = buffer.slice(65, end);
      const mac = createHmac("sha256", cfg.key)
        .update(run + "." + ++sequence + "." + raw)
        .digest("hex");
      if (!equal(buffer.slice(0, 64), mac)) throw Error("invalid_signature");
      buffer = "";
      const parsed = JSON.parse(raw);
      if (parsed.account !== cfg.account || Math.abs(Date.now() - parsed.at) > 60000) throw Error("invalid_packet");
      if (parsed.action === "connectionError") {
        const { reason, goDiagnostic } = failure.parse(parsed);
        if (!goDiagnostic) return reason;
        if (!cfg.session.e2ee || !["goInit", "goAuth", "goMessenger", "network", "device", "e2ee"].includes(reason))
          throw Error("invalid_packet");
        return { reason, goDiagnostic };
      }
      if (parsed.action === "goStartup") {
        if (!cfg.session.e2ee || sequence !== 1) throw Error("invalid_startup");
        const { seconds } = startup.parse(parsed);
        // One bounded window, including five seconds for the final signed reply.
        watchdog((seconds + 5) * 1000, "goTimeout");
        socket.write("null\n");
        continue;
      }
      const packet = parsed.action === "operationResult" ? result.parse(parsed) : bridge.parse(parsed);
      if (packet.action === "operationResult") {
        if (packet.ticket !== outstanding) throw Error("unknown_operation");
        outstanding = null;
        downloading = false;
      } else if (raw.length > 65536) throw Error("invalid_frame");
      if (
        (packet.mode &&
          packet.mode !== (cfg.session.e2ee ? "e2ee" : "standard") &&
          !(cfg.session.e2ee && packet.action === "receive" && packet.mode === "standard")) ||
        (packet.peer && !packet.group && !allowedPeer(cfg.session, packet.peer, cfg.account)) ||
        ((!ready || probe) && packet.action !== "claim")
      )
        throw Error("invalid_packet");
      if (packet.action === "claim") {
        ready = true;
        watchdog(24000, "offline");
      }
      const reply = await onPacket(packet);
      if (reply?.asset) watchdog(29000, "offline");
      if (reply?.operation) {
        if (outstanding || probe) throw Error("unexpected_operation");
        outstanding = reply.operation.ticket;
        downloading = reply.operation.name === "download";
      }
      if (socket.destroyed) return;
      socket.write(JSON.stringify(reply || null) + "\n");
      if (probe) return;
    }
  }
  async function runChild() {
    try {
      const issue = await processPackets();
      return timeout || issue;
    } catch (error) {
      if (timeout) return timeout;
      if (cancelled && error.code === "ERR_STREAM_PREMATURE_CLOSE") return;
      throw error;
    } finally {
      stop();
    }
  }
  return {
    stop() {
      cancelled = true;
      stop();
    },
    done: runChild()
  };
}
module.exports = { launch };
