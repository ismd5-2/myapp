"use strict";
// A child has no listening port, inherited application secrets, writable credentials file or log stream.
const cp = require("node:child_process");
const { createHmac } = require("node:crypto");
const path = require("node:path");
const { equal } = require("../zaloBot/common");
const { bridge } = require("./hooks");

function launch(cfg, run, probe, onPacket) {
  const child = cp.spawn(
    "python3",
    ["-I", "-B", "-u", path.resolve(__dirname, "../../integrations/facebook/managed.py")],
    {
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
      stdio: ["ignore", "ignore", "ignore", "pipe"],
      cwd: "/"
    }
  );
  const socket = child.stdio[3];
  let timer;
  function stop() {
    clearTimeout(timer);
    socket?.destroy();
    if (!child.killed && child.exitCode === null) child.kill("SIGKILL");
  }
  child.on("error", stop);
  child.once("exit", () => socket?.destroy());
  function watchdog(ms) {
    clearTimeout(timer);
    timer = setTimeout(stop, ms);
    timer.unref();
  }
  async function processPackets() {
    if (!socket) throw Error("missing_pipe");
    watchdog(45000);
    socket.setEncoding("utf8");
    socket.write(JSON.stringify({ account: cfg.account, run, probe, key: cfg.key, ...cfg.session }) + "\n");
    let buffer = "",
      sequence = 0;
    for await (const bytes of socket) {
      buffer += bytes;
      if (buffer.length > 65536) throw Error("invalid_frame");
      const end = buffer.indexOf("\n");
      if (end < 0) continue;
      if (end !== buffer.length - 1 || buffer[64] !== " ") throw Error("invalid_frame");
      const raw = buffer.slice(65, end);
      const mac = createHmac("sha256", cfg.key)
        .update(run + "." + ++sequence + "." + raw)
        .digest("hex");
      if (!equal(buffer.slice(0, 64), mac)) throw Error("invalid_signature");
      buffer = "";
      const packet = bridge.parse(JSON.parse(raw));
      if (
        packet.account !== cfg.account ||
        Math.abs(Date.now() - packet.at) > 60000 ||
        (packet.mode && packet.mode !== "standard") ||
        (packet.peer && !cfg.session.peers.includes(packet.peer)) ||
        ((sequence === 1 || probe) && packet.action !== "claim")
      )
        throw Error("invalid_packet");
      if (packet.action === "claim") watchdog(24000);
      const reply = await onPacket(packet);
      if (socket.destroyed) return;
      socket.write(JSON.stringify(reply || null) + "\n");
      if (probe) return;
    }
  }
  return { stop, done: processPackets().finally(stop) };
}
module.exports = { launch };
