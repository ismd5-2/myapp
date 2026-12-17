"use strict";
// Runs only inside the disposable editor container. No host socket, credentials or network.
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { StringDecoder } = require("node:string_decoder");
const { pathToFileURL } = require("node:url");
const socketPath = process.env.EDITOR_TOOLS_SOCKET || "/tmp/editor-tools.sock";
const workspace = process.env.EDITOR_TOOLS_WORKSPACE || "/workspace";
const safePath = name => {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 500 ||
    name.split("/").some(p => !p || p === "." || p === ".." || p.startsWith(".")) ||
    /[\\\x00-\x1f]/.test(name)
  )
    throw Error("invalid_path");
  return path.join(workspace, name);
};
async function regular(name, unlimited = false) {
  const target = safePath(name);
  let current = workspace;
  for (const part of name.split("/")) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw Error("invalid_path");
  }
  const stat = await fs.stat(target);
  if (!stat.isFile() || (!unlimited && stat.size > 2 * 1024 * 1024)) throw Error("file_too_large");
  return target;
}
async function serve() {
  await fs.mkdir(workspace, { recursive: true });
  if (process.env.EDITOR_TOOLS_SEED) {
    await fs.cp(process.env.EDITOR_TOOLS_SEED, workspace, { recursive: true });
    await fs.symlink("/app/node_modules", path.join(workspace, "node_modules"));
  }
  let output = "",
    sequence = 0,
    term,
    child,
    ws,
    debug = { status: "stopped", frames: [], variables: [] },
    idle = Date.now();
  let next = 0,
    outputEnd = 0;
  const scripts = new Map();
  const pending = new Map();
  const append = chunk => {
    const value = String(chunk);
    outputEnd += value.length;
    output = (output + value).slice(-65536);
    sequence++;
  };
  function shell() {
    term = spawn("python3", [path.join(__dirname, "code-editor-pty.py")], {
      cwd: workspace,
      env: { PATH: process.env.PATH, HOME: "/tmp", TERM: "xterm-256color", NODE_PATH: "/app/node_modules" },
      detached: true
    });
    const instance = term;
    let lines = "";
    const decoder = new StringDecoder("utf8");
    term.stdout.on("data", chunk => {
      lines += chunk.toString();
      const parts = lines.split("\n");
      lines = parts.pop();
      for (const part of parts) {
        try {
          append(decoder.write(Buffer.from(JSON.parse(part).output, "base64")));
        } catch {
          /* malformed bridge output */
        }
      }
    });
    term.stderr.on("data", append);
    term.on("exit", code => {
      append("\n[shell exit " + code + "]\n");
      if (term === instance) term = null;
    });
  }
  shell();
  const shutdown = () => {
    clearDebugger();
    if (term) {
      try {
        process.kill(-term.pid, "SIGTERM");
      } catch {}
    }
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1) return reject(Error("debug_not_running"));
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error("debug_timeout"));
      }, 3000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  function clearDebugger() {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(Error("debug_stopped"));
    }
    pending.clear();
    ws?.close();
    ws = null;
    if (child) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      child = null;
    }
    debug = { status: "stopped", frames: [], variables: [] };
  }
  async function debuggerEvent(message) {
    if (message.id) {
      const item = pending.get(message.id);
      if (item) {
        clearTimeout(item.timer);
        pending.delete(message.id);
        message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result || {});
      }
      return;
    }
    if (message.method === "Debugger.scriptParsed") scripts.set(message.params.scriptId, message.params.url);
    if (message.method === "Debugger.resumed") {
      debug = { ...debug, status: "running", frames: [], variables: [] };
      sequence++;
    }
    if (message.method === "Debugger.paused") {
      const frames = message.params.callFrames.slice(0, 20);
      debug = {
        status: "paused",
        reason: message.params.reason,
        frames: frames.map(f => ({
          id: f.callFrameId,
          name: f.functionName,
          path: decodeURIComponent((f.url || scripts.get(f.location.scriptId) || "").replace(/^file:\/\//, "")).replace(
            workspace + "/",
            ""
          ),
          line: f.location.lineNumber + 1,
          column: f.location.columnNumber + 1
        })),
        variables: []
      };
      sequence++;
      const local = frames[0]?.scopeChain.find(s => s.type === "local");
      if (local) {
        const frameId = frames[0].callFrameId;
        const props = await send("Runtime.getProperties", {
          objectId: local.object.objectId,
          ownProperties: true,
          generatePreview: true
        });
        if (debug.status === "paused" && debug.frames[0]?.id === frameId)
          debug.variables = (props.result || []).slice(0, 80).map(p => ({
            name: p.name,
            value: String(p.value?.value ?? p.value?.description ?? p.value?.type ?? "").slice(0, 1000)
          }));
        sequence++;
      }
    }
  }
  async function startDebug(data) {
    const entry = await regular(data.path, data.unlimited === true);
    if (!/\.(?:js|cjs|mjs)$/.test(entry)) throw Error("debug_javascript_only");
    if (!Array.isArray(data.breakpoints) || data.breakpoints.length > 100) throw Error("invalid_breakpoints");
    const points = [];
    for (const point of data.breakpoints) {
      await regular(point.path, data.unlimited === true);
      if (!Number.isInteger(point.line) || point.line < 1 || point.line > 100000) throw Error("invalid_breakpoints");
      points.push(point);
    }
    clearDebugger();
    const proc = spawn(process.execPath, ["--inspect-brk=127.0.0.1:9229", entry], {
      cwd: workspace,
      detached: true,
      env: { PATH: process.env.PATH, HOME: "/tmp", NODE_PATH: "/app/node_modules" }
    });
    child = proc;
    proc.stdout.on("data", append);
    proc.stderr.on("data", append);
    proc.on("exit", code => {
      if (child === proc) {
        append("\n[debug exit " + code + "]\n");
        clearDebugger();
        sequence++;
      }
    });
    let target;
    for (let i = 0; i < 50; i++) {
      try {
        target = (await (await fetch("http://127.0.0.1:9229/json/list")).json())[0]?.webSocketDebuggerUrl;
      } catch {}
      if (target) break;
      await new Promise(r => setTimeout(r, 40));
    }
    if (!target) {
      clearDebugger();
      throw Error("debug_not_running");
    }
    ws = new WebSocket(target);
    ws.addEventListener("message", event => {
      debuggerEvent(JSON.parse(String(event.data))).catch(e => append("\n" + e.message + "\n"));
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    await send("Runtime.enable");
    await send("Debugger.enable");
    await send("Debugger.setPauseOnExceptions", { state: "uncaught" });
    for (const point of points)
      await send("Debugger.setBreakpointByUrl", {
        lineNumber: point.line - 1,
        url: pathToFileURL(safePath(point.path)).href
      });
    debug.status = "running";
    await send("Runtime.runIfWaitingForDebugger");
    sequence++;
  }
  async function action(data) {
    idle = Date.now();
    if (data.action === "state") return { sequence, output, outputEnd, shell: !!term, debug };
    if (data.action === "input") {
      if (typeof data.text !== "string" || data.text.length > 8192) throw Error("input_limit");
      if (!term) shell();
      term.stdin.write(JSON.stringify({ input: Buffer.from(data.text).toString("base64") }) + "\n");
      return { accepted: true };
    }
    if (data.action === "resize") {
      if (
        !Number.isInteger(data.rows) ||
        data.rows < 2 ||
        data.rows > 200 ||
        !Number.isInteger(data.cols) ||
        data.cols < 10 ||
        data.cols > 300 ||
        !term
      )
        throw Error("invalid_size");
      term.stdin.write(JSON.stringify({ rows: data.rows, cols: data.cols }) + "\n");
      return { accepted: true };
    }
    if (data.action === "interrupt") {
      // Restart the shell process group, terminating background descendants too.
      if (term) {
        const old = term;
        term = null;
        try {
          process.kill(-old.pid, "SIGTERM");
        } catch {}
      }
      shell();
      append("\n[shell restarted]\n");
      return { accepted: true };
    }
    if (data.action === "file") {
      const target = await regular(data.path, data.unlimited === true);
      if (data.unlimited !== true && (await fs.stat(target)).size > 262144) throw Error("file_too_large");
      const bytes = await fs.readFile(target);
      if (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes)) throw Error("binary");
      return { path: data.path, content: bytes.toString("utf8") };
    }
    if (data.action === "debug") {
      if (data.command === "start") await startDebug(data);
      else if (data.command === "stop") {
        clearDebugger();
        sequence++;
      } else if (["resume", "stepOver", "stepInto", "stepOut", "pause"].includes(data.command))
        await send("Debugger." + data.command);
      else if (data.command === "evaluate") {
        if (debug.status !== "paused" || typeof data.expression !== "string" || data.expression.length > 2000)
          throw Error("debug_not_paused");
        const result = await send("Debugger.evaluateOnCallFrame", {
          callFrameId: debug.frames[0].id,
          expression: data.expression,
          returnByValue: true,
          silent: true,
          timeout: 1000
        });
        debug.evaluation = String(
          result.exceptionDetails?.text ?? result.result?.value ?? result.result?.description ?? ""
        ).slice(0, 4096);
        sequence++;
      } else throw Error("invalid_action");
      return { accepted: true };
    }
    throw Error("invalid_action");
  }
  const server = http.createServer(async (req, res) => {
    let input = "";
    try {
      for await (const chunk of req) {
        input += chunk;
        if (input.length > 20000) throw Error("input_limit");
      }
      const result = await action(JSON.parse(input));
      res.end(JSON.stringify({ ok: true, ...result }));
    } catch (e) {
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
  });
  await fs.rm(socketPath, { force: true });
  server.listen(socketPath);
  // A detached container cannot live forever when its browser/application disappears.
  setInterval(() => {
    if (Date.now() - idle > 15 * 60000) shutdown();
  }, 30000).unref();
  setTimeout(shutdown, 60 * 60000).unref();
}
async function client() {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 20000) throw Error("input_limit");
  }
  const request = http.request({ socketPath, path: "/", method: "POST", timeout: 8000 }, res =>
    res.pipe(process.stdout)
  );
  request.on("timeout", () => request.destroy(Error("timeout")));
  request.on("error", e => {
    console.log(JSON.stringify({ ok: false, error: e.message }));
    process.exitCode = 1;
  });
  request.end(input);
}
if (process.argv[2] === "server")
  serve().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
else if (process.argv[2] === "client")
  client().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
module.exports = { safePath, regular };
