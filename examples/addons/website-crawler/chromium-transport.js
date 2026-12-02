const net = require("node:net");
const fs = require("node:fs/promises");
const { fail } = require("./http");

const MAX_MESSAGE = 32 * 1024 * 1024;

function settings(localNode) {
  const socket = process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET;
  const node = process.env.WEBSITE_CRAWLER_CHROMIUM_NODE || (socket ? localNode : "");
  const users = new Set(
    (process.env.WEBSITE_CRAWLER_CHROMIUM_USERS || "")
      .split(",")
      .map(id => id.trim())
      .filter(id => /^[a-f0-9]{24}$/.test(id))
  );
  return {
    socket,
    node,
    local:
      !!socket && users.size > 0 && node === localNode && (process.env.APP_PROCESS_ROLE || "combined") === "combined",
    allows: user => users.has(String(user._id))
  };
}

async function available(config) {
  if (!config.local) return false;
  try {
    const memory = /^MemAvailable:\s+(\d+) kB/m.exec(await fs.readFile("/proc/meminfo", "utf8"));
    if (!memory || Number(memory[1]) < 1280 * 1024) return false;
    return await new Promise(resolve => {
      const socket = net.createConnection(config.socket + ".health");
      const done = value => {
        socket.destroy();
        resolve(value);
      };
      socket.setTimeout(750, () => done(false));
      socket.once("error", () => done(false));
      socket.once("end", () => done(false));
      socket.once("data", data => done(data.toString() === "ready"));
    });
  } catch {
    return false;
  }
}

async function connect(puppeteer, config, signal) {
  if (!config.local) fail("browser_unavailable", 503);
  signal.throwIfAborted();
  const socket = net.createConnection(config.socket);
  let pending = Buffer.alloc(0);
  const transport = {
    send(message) {
      socket.write(message + "\0");
    },
    close() {
      socket.destroy();
    }
  };
  const abort = () => transport.close();
  signal.addEventListener("abort", abort, { once: true });
  socket.on("error", abort);
  socket.once("close", () => {
    signal.removeEventListener("abort", abort);
    transport.onclose?.();
  });
  socket.on("data", data => {
    pending = Buffer.concat([pending, data]);
    if (pending.length > MAX_MESSAGE) return transport.close();
    let delimiter;
    while ((delimiter = pending.indexOf(0)) >= 0) {
      const frame = pending.subarray(0, delimiter).toString();
      pending = pending.subarray(delimiter + 1);
      try {
        transport.onmessage?.(frame);
      } catch {
        return transport.close();
      }
    }
  });
  try {
    return await puppeteer.connect({ transport, protocolTimeout: 10000 });
  } catch {
    transport.close();
    signal.throwIfAborted();
    fail("browser_unavailable", 503);
  }
}

module.exports = { available, connect, settings };
