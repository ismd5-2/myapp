"use strict";
// A child has no listening port, inherited application secrets, writable credentials file or log stream.
const cp = require("node:child_process");
const { createHmac } = require("node:crypto");
const path = require("node:path");
const { equal } = require("../zaloBot/common");
const { bridge } = require("./hooks");
const { bridgeBinary } = require("./bridgeBinary");
const { allowedPeer, numeric, connectionIssues } = require("./config");
const { z } = require("zod");
// Only on the signed private pipe. This packet can terminate a session, never authenticate it.
const failure = z.strictObject({
  account: z.string().refine(numeric),
  action: z.literal("connectionError"),
  at: z.number().int(),
  nonce: z.string().regex(/^[a-f0-9]{32}$/),
  reason: z.enum(connectionIssues)
});
const result = z.strictObject({
  account: z.string().refine(numeric),
  action: z.literal("operationResult"),
  at: z.number().int(),
  nonce: z.string().regex(/^[a-f0-9]{32}$/),
  ticket: z.string().regex(/^[\w-]{24}$/),
  ok: z.boolean(),
  output: z.string().max(3000000)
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
  let timer, outstanding, timeout;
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
    watchdog(cfg.session.e2ee ? 120000 : 45000);
    socket.setEncoding("utf8");
    socket.write(JSON.stringify({ account: cfg.account, run, probe, key: cfg.key, ...cfg.session }) + "\n");
    let buffer = "",
      sequence = 0;
    for await (const bytes of socket) {
      buffer += bytes;
      if (buffer.length > (outstanding ? 3100000 : 65536)) throw Error("invalid_frame");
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
      if (parsed.action === "connectionError") {
        const diagnostic = failure.parse(parsed);
        if (diagnostic.account !== cfg.account || Math.abs(Date.now() - diagnostic.at) > 60000)
          throw Error("invalid_packet");
        return diagnostic.reason;
      }
      const packet = parsed.action === "operationResult" ? result.parse(parsed) : bridge.parse(parsed);
      if (packet.action === "operationResult") {
        if (packet.ticket !== outstanding) throw Error("unknown_operation");
        outstanding = null;
      } else if (raw.length > 65536) throw Error("invalid_frame");
      if (
        packet.account !== cfg.account ||
        Math.abs(Date.now() - packet.at) > 60000 ||
        (packet.mode &&
          packet.mode !== (cfg.session.e2ee ? "e2ee" : "standard") &&
          !(cfg.session.e2ee && packet.action === "receive" && packet.mode === "standard")) ||
        (packet.peer && !packet.group && !allowedPeer(cfg.session, packet.peer, cfg.account)) ||
        ((sequence === 1 || probe) && packet.action !== "claim")
      )
        throw Error("invalid_packet");
      if (packet.action === "claim") watchdog(24000, "offline");
      const reply = await onPacket(packet);
      if (reply?.operation) {
        if (outstanding || probe) throw Error("unexpected_operation");
        outstanding = reply.operation.ticket;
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
      throw error;
    } finally {
      stop();
    }
  }
  return { stop, done: runChild() };
}
module.exports = { launch };
