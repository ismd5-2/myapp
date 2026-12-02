const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const socketPath = "/crawler-control/chromium.sock";
const executable = fs.globSync("/ms-playwright/chromium-*/chrome-linux64/chrome");
if (executable.length !== 1 || process.getuid() === 0) throw new Error("chromium_worker_configuration");
process.umask(0o077);

let active;
const server = net.createServer(socket => {
  if (active) return socket.destroy();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "crawler-"));
  const child = spawn(
    executable[0],
    [
      "--headless",
      "--remote-debugging-pipe",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-extensions",
      "--disable-sync",
      "--disable-gpu",
      "--mute-audio",
      "--no-startup-window",
      "--user-data-dir=" + profile
    ],
    {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      env: { ...process.env, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile }
    }
  );
  active = child;
  const kill = () => {
    socket.destroy();
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  };
  const deadline = setTimeout(kill, 125000);
  socket.on("error", kill);
  socket.once("close", kill);
  child.stdio[3].on("error", kill);
  child.stdio[4].on("error", kill);
  child.on("error", kill);
  child.once("close", () => {
    clearTimeout(deadline);
    kill();
    fs.rmSync(profile, { recursive: true, force: true });
    active = undefined;
  });
  socket.pipe(child.stdio[3]);
  child.stdio[4].pipe(socket);
});
const health = net.createServer(socket => {
  socket.on("error", () => socket.destroy());
  socket.end(active ? "busy" : "ready");
});
for (const [endpoint, serverInstance] of [
  [socketPath, server],
  [socketPath + ".health", health]
]) {
  fs.rmSync(endpoint, { force: true });
  serverInstance.listen(endpoint, () => fs.chmodSync(endpoint, 0o660));
}
process.once("SIGTERM", () => {
  if (active?.pid) {
    try {
      process.kill(-active.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  process.exit(0);
});
