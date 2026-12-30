"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http");
const { spawn, execFileSync } = require("node:child_process");
const { PHP_BIN, phpAvailable, skipMessage } = require("../helpers/php");
const policy = require("../../services/adminEditorPolicy");
const { createService } = require("../../services/codeEditor");
test("tools snapshot excludes metadata; importing checks revisions, paths and retains history", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "editor-tools-files-"));
  const api = createService(dir),
    owner = "a".repeat(24),
    other = "b".repeat(24);
  try {
    await api.create(owner, { path: "sample.js" });
    let file = await api.read(owner, "sample.js");
    await api.save(owner, { ...file, content: "let a = 1;\n" });
    await api.toolState(owner, { id: "c".repeat(24), hashes: {} });
    const snapshot = await api.toolSnapshot(owner);
    assert.deepEqual(
      snapshot.files.map(f => f.path),
      ["sample.js"]
    );
    assert.deepEqual(await api.toolState(other), {});
    const old = await api.read(owner, "sample.js");
    const imported = await api.toolImport(owner, { path: old.path, revision: old.revision, content: "let a = 2;\n" });
    assert.equal(imported.content, "let a = 2;\n");
    assert.ok((await api.history(owner, old.path)).length);
    await assert.rejects(
      api.toolImport(owner, { path: old.path, revision: old.revision, content: "lost edit" }),
      /conflict/
    );
    await assert.rejects(api.toolImport(owner, { path: ".tools.json", revision: null, content: "{}" }), /invalid_path/);
    await assert.rejects(api.read(owner, ".tools.json"), /invalid_path/);
    await assert.rejects(api.toolImport(owner, { path: "../x.js", revision: null, content: "" }), /invalid_path/);
    await api.toolImport(owner, { path: "services/new.js", revision: null, content: "console.log(1);" });
    await assert.rejects(
      api.toolImport(owner, { path: "services/new.js", revision: null, content: "overwrite" }),
      /conflict/
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test(
  "real shell stdin, sandbox file reads and Node inspector breakpoint/step/locals/evaluate",
  { timeout: 30000 },
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "editor-tools-runtime-")),
      workspace = path.join(dir, "workspace"),
      socket = path.join(dir, "socket");
    await fs.mkdir(workspace);
    await fs.writeFile(
      path.join(workspace, "sample #.cjs"),
      "function work() {\n  let value = 40;\n  value += 2;\n  console.log(value);\n}\nwork();\n"
    );
    const proc = spawn(process.execPath, [path.resolve("scripts/code-editor-runtime.cjs"), "server"], {
      env: { PATH: process.env.PATH, EDITOR_TOOLS_WORKSPACE: workspace, EDITOR_TOOLS_SOCKET: socket },
      stdio: ["ignore", "ignore", "pipe"]
    });
    let errors = "";
    proc.stderr.on("data", c => (errors += c));
    function rpc(data) {
      return new Promise((resolve, reject) => {
        const req = http.request({ socketPath: socket, path: "/", method: "POST" }, res => {
          let text = "";
          res.on("data", c => (text += c));
          res.on("end", () => {
            try {
              resolve(JSON.parse(text));
            } catch (e) {
              reject(e);
            }
          });
        });
        req.on("error", reject);
        req.end(JSON.stringify(data));
      });
    }
    async function until(check) {
      for (let i = 0; i < 100; i++) {
        try {
          const result = await check();
          if (result) return result;
        } catch {}
        await new Promise(r => setTimeout(r, 40));
      }
      throw Error("timed out: " + errors);
    }
    try {
      await until(() => rpc({ action: "state" }));
      assert.equal(
        (await rpc({ action: "input", text: "printf 'terminal-real\\n'; printf 'changed\\n' > out.txt\n" })).ok,
        true
      );
      await until(async () => (await rpc({ action: "state" })).output.includes("terminal-real"));
      await until(async () => (await rpc({ action: "file", path: "out.txt" })).content === "changed\n");
      await rpc({ action: "input", text: "if test -t 0; then echo __PTY_READY__; fi\n" });
      await until(async () => (await rpc({ action: "state" })).output.includes("__PTY_READY__\r\n"));
      assert.equal((await rpc({ action: "resize", cols: 97, rows: 31 })).ok, true);
      await rpc({ action: "input", text: "stty size\n" });
      await until(async () => /\b31 97\r\n/.test((await rpc({ action: "state" })).output));
      // Split the marker so an echoed command cannot satisfy the readiness check.
      await rpc({ action: "input", text: "sh -c 'echo __SLEEP_\"READY__\"; exec sleep 30'\n" });
      await until(async () => (await rpc({ action: "state" })).output.includes("__SLEEP_READY__\r\n"));
      await rpc({ action: "input", text: "\x03" });
      await rpc({ action: "input", text: 'echo __INTERRUPT"ED__"\n' });
      await until(async () => (await rpc({ action: "state" })).output.includes("__INTERRUPTED__\r\n"));
      await fs.symlink("/etc/passwd", path.join(workspace, "escape.txt"));
      assert.equal((await rpc({ action: "file", path: "escape.txt" })).ok, false);
      assert.equal((await rpc({ action: "file", path: "../escape" })).ok, false);
      assert.equal(
        (
          await rpc({
            action: "debug",
            command: "start",
            path: "sample #.cjs",
            breakpoints: [{ path: "sample #.cjs", line: 3 }]
          })
        ).ok,
        true
      );
      await until(async () => (await rpc({ action: "state" })).debug.status === "paused");
      await rpc({ action: "debug", command: "resume" });
      const paused = await until(async () => {
        const s = await rpc({ action: "state" });
        return (
          s.debug.frames?.[0]?.line === 3 && s.debug.variables.some(v => v.name === "value" && v.value === "40") && s
        );
      });
      assert.equal(paused.debug.frames[0].path, "sample #.cjs");
      await rpc({ action: "debug", command: "evaluate", expression: "value + 2" });
      assert.equal((await rpc({ action: "state" })).debug.evaluation, "42");
      await rpc({ action: "debug", command: "stepOver" });
      await until(async () => {
        const s = await rpc({ action: "state" });
        return s.debug.frames?.[0]?.line === 4 && s.debug.variables.some(v => v.name === "value" && v.value === "42");
      });
      await rpc({ action: "debug", command: "stop" });
      assert.equal((await rpc({ action: "state" })).debug.status, "stopped");
      await rpc({ action: "interrupt" });
      await rpc({ action: "input", text: "echo restarted\n" });
      await until(async () => (await rpc({ action: "state" })).output.includes("restarted"));
    } finally {
      // Stop all child process groups before removing fixture paths.
      try {
        await rpc({ action: "debug", command: "stop" });
      } catch {}
      proc.kill("SIGTERM");
      await new Promise(r => proc.once("exit", r));
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);

test("Admin starts with all saved text files above the delegated count, file, total and transport limits", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "editor-start-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const api = createService(dir);
  const owner = "d".repeat(24);
  const folder = path.join(dir, owner);
  await fs.mkdir(folder);
  for (let i = 0; i <= 1000; i++) await fs.writeFile(path.join(folder, i + ".js"), "// ok");
  await assert.rejects(api.toolSnapshot(owner), { statusCode: 413, i18nKey: "code_editor.tools_snapshot_limit" });
  await fs.writeFile(path.join(folder, "large.js"), "x".repeat(16 * 1024 * 1024));
  const { files, hashes } = await policy.run({ role: "admin" }, () => api.toolSnapshot(owner));
  assert.equal(files.length, 1002);
  assert.equal(Object.keys(hashes).length, files.length);
  assert.equal(Buffer.byteLength(files.find(f => f.path === "large.js").base64, "base64"), 16 * 1024 * 1024);
  const input = JSON.stringify({ files, unlimited: true });
  assert.ok(input.length > 20 * 1024 * 1024);
  const updates = require("../../services/systemUpdates");
  const command = "editor-tools " + owner + " start";
  const before = process.env.UPDATE_SSH_ENABLED;
  process.env.UPDATE_SSH_ENABLED = "false";
  t.after(() => {
    if (before === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = before;
  });
  await assert.rejects(updates.run(command, input), { i18nKey: "code_editor.tools_snapshot_limit" });
  await policy.run({ role: "admin" }, async () => {
    // The complete input reaches the disabled transport. Other commands keep their limits.
    await assert.rejects(updates.run(command, input), { i18nKey: "errors.service_unavailable" });
    await assert.rejects(updates.run("editor-tools " + owner + " input", input), { i18nKey: "errors.validation" });
  });
});

test("start and debug use the verified role even when the client supplies unlimited", async t => {
  const editor = require("../../services/codeEditor");
  const tools = require("../../services/codeEditorTools");
  const updates = require("../../services/systemUpdates");
  const owner = "e".repeat(24);
  t.after(() => tools.unwatch(owner));
  let saved, submitted;
  const hashes = { "a.js": "a".repeat(64) };
  t.mock.method(editor, "toolState", async (_, value) => (saved = value ?? saved));
  t.mock.method(editor, "toolSnapshot", async () => ({
    baseSha: "a".repeat(40),
    files: [{ path: "a.js", base64: "" }],
    hashes
  }));
  t.mock.method(updates, "run", async (command, body) => {
    if (!command.endsWith(" state")) submitted = JSON.parse(body);
    return { ok: true, sequence: 0 };
  });
  for (const role of ["user", "admin"]) {
    saved = {};
    await policy.run({ role }, async () => {
      for (const action of ["start", "debug"]) {
        await tools.action(owner, { action, unlimited: role !== "admin" });
        assert.equal(submitted.unlimited, role === "admin");
        assert.equal(submitted.hashes, undefined);
        assert.deepEqual(saved.hashes, hashes);
      }
    });
    tools.unwatch(owner);
  }
});

test("host checks delegated quotas and validates every Admin file", { skip: !phpAvailable && skipMessage }, () => {
  const script = `
    require 'scripts/code-editor-tools.php';
    function denied($files, $flag, $expected) {
        try { editorToolsFiles(['files' => $files, 'unlimited' => $flag]); }
        catch (RuntimeException $e) { if ($e->getMessage() === $expected) return; throw $e; }
        throw new RuntimeException('expected rejection');
    }
    $many = [];
    for ($i = 0; $i <= 1000; $i++) $many[] = ['path' => "$i.js", 'base64' => ''];
    $large = [['path' => 'large.js', 'base64' => base64_encode(str_repeat('x', 2097153))]];
    $total = array_slice($many, 0, 7);
    $block = base64_encode(str_repeat('x', 2097152));
    foreach ($total as $i => $file) $total[$i]['base64'] = $block;
    foreach ([$many, $large, $total] as $files) {
        denied($files, false, 'tools_snapshot_limit');
        denied($files, 'true', 'tools_snapshot_limit');
        if (editorToolsFiles(['files' => $files, 'unlimited' => true]) !== $files) exit(1);
    }
    denied([$many[0], $many[0]], true, 'publish_path');
    denied([['path' => '../escape.js', 'base64' => '']], true, 'publish_path');
    denied([['path' => 'bad.js', 'base64' => '!']], true, 'invalid_input');
    denied([['path' => 'binary.js', 'base64' => 'AA==']], true, 'invalid_input');
  `;
  execFileSync(PHP_BIN, ["-r", script], { cwd: path.resolve(__dirname, "../..") });
});

test("forced tools allowlist accepts only generated IDs and fixed actions", () => {
  const updates = require("../../services/systemUpdates");
  assert.equal(updates.allowed("editor-tools " + "a".repeat(24) + " start"), true);
  assert.equal(updates.allowed("editor-git " + "b".repeat(40)), true);
  for (const command of [
    "editor-tools ../../etc state",
    "editor-tools " + "a".repeat(24) + " exec",
    "editor-tools " + "a".repeat(24) + " start;id",
    "editor-git main",
    "editor-git " + "b".repeat(40) + ";id"
  ])
    assert.equal(updates.allowed(command), false);
});

test("host tools failures are localized without exposing command contents", () => {
  const { hostFailure } = require("../../services/systemUpdates");
  const command = "editor-tools " + "a".repeat(24) + " debug";
  const start = "editor-tools " + "a".repeat(24) + " start";
  assert.equal(hostFailure(start, "tools_snapshot_limit").i18nKey, "code_editor.tools_snapshot_limit");
  assert.equal(hostFailure(start, "tools_start_failed").i18nKey, "code_editor.tools_start_failed");
  assert.equal(hostFailure(command, "publish_busy").statusCode, 409);
  assert.equal(hostFailure(command, "ENOENT private expression").i18nKey, "code_editor.tools_command_failed");
  assert.equal(hostFailure(command, "publish_stale").i18nKey, "code_editor.publish_stale");
});

test("live tools output excludes revoked, expired, invalid and other-account sockets", () => {
  const { emitState } = require("../../services/codeEditorTools");
  const owner = "a".repeat(24),
    deliveries = [];
  const socket = (name, grants, overrides = {}) => ({
    data: {
      userId: owner,
      adminAccessVerified: true,
      expiresAt: Date.now() + 60000,
      user: { role: "user", permissions: { admin: grants } },
      ...overrides
    },
    emit: (event, value) => deliveries.push({ name, event, value })
  });
  const sockets = new Map([
    ["allowed", socket("allowed", ["layout.code", "system.write"])],
    ["unverified", socket("unverified", ["layout.code", "system.write"], { adminAccessVerified: false })],
    ["revoked", socket("revoked", ["layout.code"])],
    ["expired", socket("expired", ["layout.code", "system.write"], { expiresAt: Date.now() - 1 })],
    ["invalid", socket("invalid", ["layout.code", "system.write"], { sessionInvalid: true })],
    ["other", socket("other", ["layout.code", "system.write"], { userId: "b".repeat(24) })]
  ]);
  const io = { sockets: { sockets } },
    value = { sequence: 1, output: "private terminal" };
  emitState(owner, value, io);
  assert.deepEqual(
    deliveries.map(d => d.name),
    ["allowed"]
  );
  deliveries.length = 0;
  sockets.get("allowed").data.user.permissions.admin = [];
  emitState(owner, value, io);
  assert.equal(deliveries.length, 0);
});

test("interactive terminal input requires current grants and verified Admin device", async () => {
  const tools = require("../../services/codeEditorTools");
  const AuthSession = require("../../models/AuthSession");
  const updates = require("../../services/systemUpdates");
  const editor = require("../../services/codeEditor");
  const trust = require("../../services/adminDeviceTrust");
  const original = {
    authorize: trust.authorize,
    findOne: AuthSession.findOne,
    run: updates.run,
    toolState: editor.toolState
  };
  const owner = "a".repeat(24),
    id = "b".repeat(24),
    commands = [];
  let trusted = true;
  const socket = {
    connected: true,
    data: {
      userId: owner,
      authSessionId: "c".repeat(24),
      expiresAt: Date.now() + 60000,
      user: { role: "user", permissions: { admin: ["layout.code", "system.write"] } }
    }
  };
  let approvedAt = new Date(),
    reauthRequired = true;
  trust.authorize = async req => {
    req.adminAccessVerified = trusted;
    req.adminActionContext = { device: "fixture", at: approvedAt, reauthRequired };
    return trusted;
  };
  editor.toolState = async user => {
    assert.equal(user, owner);
    return { id };
  };
  updates.run = async (command, input) => {
    commands.push({ command, input });
    return command.endsWith(" state") ? { ok: true, sequence: 1, output: "", outputEnd: 0 } : { ok: true };
  };
  try {
    await tools.terminalInput(socket, { action: "input", text: "\x03" });
    assert.equal(commands[0].command, "editor-tools " + id + " input");
    assert.equal(JSON.parse(commands[0].input).text, "\x03");
    let stateReads = 0;
    editor.toolState = async () => {
      if (stateReads++ === 0) return { id };
      throw Error("refresh failed");
    };
    const before = commands.length;
    assert.equal((await tools.terminalInput(socket, { action: "input", text: "once" })).accepted, true);
    assert.equal(commands.length, before + 1, "accepted input is not reported as retryable when refresh fails");
    editor.toolState = async user => {
      assert.equal(user, owner);
      return { id };
    };
    await tools.terminalInput(socket, { action: "resize", rows: 31, cols: 97 });
    await assert.rejects(tools.terminalInput(socket, { action: "resize", rows: 0, cols: 80 }), /validation/);
    await assert.rejects(tools.terminalInput(socket, { action: "input", text: "x".repeat(8193) }), /validation/);
    const acceptedCount = commands.length;
    approvedAt = new Date(Date.now() - 300000);
    await assert.rejects(
      tools.terminalInput(socket, { action: "input", text: "expired" }),
      /reauthentication_required/
    );
    assert.equal(commands.length, acceptedCount);
    reauthRequired = false;
    assert.equal((await tools.terminalInput(socket, { action: "input", text: "opted out" })).accepted, true);
    trusted = false;
    await assert.rejects(tools.terminalInput(socket, { action: "input", text: "x" }), /admin_device.required/);
    trusted = true;
    socket.data.user.permissions.admin = ["layout.code"];
    await assert.rejects(tools.terminalInput(socket, { action: "input", text: "x" }), /forbidden/);
    socket.data.user.permissions.admin = ["layout.code", "system.write"];
    socket.data.sessionInvalid = true;
    await assert.rejects(tools.terminalInput(socket, { action: "input", text: "x" }), /forbidden/);
  } finally {
    tools.unwatch(owner);
    trust.authorize = original.authorize;
    AuthSession.findOne = original.findOne;
    updates.run = original.run;
    editor.toolState = original.toolState;
  }
});

test("JavaScript, CSS and EJS diagnostics validate without executing source", async () => {
  const { analyze } = require("../../services/codeEditor");
  for (const input of [
    { path: "service.mjs", content: "export const value = 1;\n" },
    { path: "screen.js", content: "const f = x => x + 1;\n" },
    { path: "theme.css", content: "body { color: red; }\n" },
    { path: "page.ejs", content: "<% if (user) { %><p><%= user.name %></p><% } %>" }
  ]) {
    const result = await analyze(input);
    assert.equal(result.supported, true, input.path);
    assert.equal(result.diagnostics.length, 0, input.path);
  }
  for (const input of [
    { path: "service.js", content: "const value = ;" },
    { path: "theme.css", content: "body {" },
    { path: "page.ejs", content: "<% if ( %>bad" }
  ])
    assert.ok((await analyze(input)).diagnostics.length, input.path);
});
