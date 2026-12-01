const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createJournal, createSupplementalJournal, safeRecord } = require("../../services/tasks/journal");

test("journal is fail-closed unless the path, external-volume assertion and HMAC key are configured", async () => {
  const journal = createJournal({ filePath: "", hmacKey: "", externalVolumeAsserted: false });
  assert.equal(journal.status().ready, false);
  await assert.rejects(journal.append({ type: "task.intent" }), error => error.code === "task_journal_unavailable");
});

test("journal refuses a relative path even when its other gates are configured", async () => {
  const journal = createJournal({
    filePath: "relative-task-journal.ndjson",
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  assert.equal(journal.status().ready, false);
  assert.equal(journal.status().reason, "journal_path_must_be_absolute");
  await assert.rejects(journal.append({ type: "task.intent" }), error => error.code === "task_journal_unavailable");
});

test("journal rejects symbolic-link ancestry and permissive directories", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-path-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, "private");
  const linked = path.join(dir, "linked");
  await fs.mkdir(target, { mode: 0o700 });
  await fs.symlink(target, linked, "dir");
  const throughLink = createJournal({
    filePath: path.join(linked, "child", "journal.ndjson"),
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  await assert.rejects(
    throughLink.append({ type: "task.intent" }),
    error => error.code === "task_journal_directory_invalid"
  );

  const permissive = path.join(dir, "permissive");
  await fs.mkdir(permissive, { mode: 0o755 });
  await fs.chmod(permissive, 0o755);
  const exposed = createJournal({
    filePath: path.join(permissive, "journal.ndjson"),
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  await assert.rejects(
    exposed.append({ type: "task.intent" }),
    error => error.code === "task_journal_directory_permissions_invalid"
  );
});

test("journal treats malformed record envelopes as corruption", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-corrupt-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "journal.ndjson");
  await fs.writeFile(filePath, '{"mac":"not-a-record"}\n', { mode: 0o600 });
  await fs.chmod(filePath, 0o600);
  const journal = createJournal({
    filePath,
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  await assert.rejects(journal.read(), error => error.code === "task_journal_corrupt_line");
});

test("journal refuses appends that would exceed its bounded readable capacity", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-capacity-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const journal = createJournal({
    filePath: path.join(dir, "journal.ndjson"),
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true,
    maxReadBytes: 512
  });
  let appended = 0;
  let capacityReached = false;
  for (let index = 0; index < 20; index++) {
    try {
      await journal.append({ type: "task.intent", taskId: "task-" + index });
      appended++;
    } catch (error) {
      assert.equal(error.code, "task_journal_capacity");
      capacityReached = true;
      break;
    }
  }
  assert.ok(appended > 0);
  assert.equal(capacityReached, true);
  const read = await journal.read();
  assert.ok(read.bytes <= 512);
  assert.equal(read.items.length, appended);
});

test("concurrent journal writers serialize capacity checks across journal instances", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-concurrent-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "journal.ndjson");
  const options = { filePath, hmacKey: "x".repeat(48), externalVolumeAsserted: true, maxReadBytes: 2048 };
  const journals = [createJournal(options), createJournal(options)];
  const results = await Promise.allSettled(
    Array.from({ length: 24 }, (_, index) =>
      journals[index % journals.length].append({ type: "task.intent", taskId: "parallel-" + index })
    )
  );
  const read = await journals[0].read({ limit: 100 });
  const successful = results.filter(result => result.status === "fulfilled").length;
  assert.ok(successful > 0);
  assert.ok(results.some(result => result.status === "rejected" && result.reason.code === "task_journal_capacity"));
  assert.equal(read.items.length, successful);
  assert.ok(read.bytes <= 2048);
});

test("journal lock coordinates appenders in separate processes and protects read snapshots", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-process-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "journal.ndjson");
  const journalModule = path.resolve(__dirname, "../../services/tasks/journal.js");
  const source = `
    const { createJournal } = require(${JSON.stringify(journalModule)});
    const journal = createJournal({
      filePath: process.env.TASK_JOURNAL_FILE,
      hmacKey: process.env.TASK_JOURNAL_KEY,
      externalVolumeAsserted: true,
      maxReadBytes: 8192
    });
    Promise.all(Array.from({ length: 8 }, (_, index) =>
      journal.append({ type: "task.intent", taskId: process.pid + "-" + index })
    )).then(() => process.exit(0)).catch(error => {
      console.error(error.code || error.message);
      process.exit(1);
    });
  `;
  const runWriter = () =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", source], {
        cwd: path.resolve(__dirname, "../.."),
        env: {
          ...process.env,
          TASK_JOURNAL_FILE: filePath,
          TASK_JOURNAL_KEY: "x".repeat(48)
        },
        stdio: ["ignore", "ignore", "pipe"]
      });
      let stderr = "";
      child.stderr.setEncoding("utf8").on("data", chunk => (stderr += chunk));
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error("journal writer exited " + (signal || code) + ": " + stderr));
      });
    });
  const reader = createJournal({
    filePath,
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true,
    maxReadBytes: 8192
  });
  const writers = Promise.all([runWriter(), runWriter()]);
  const snapshot = await reader.read({ limit: 100 });
  await writers;
  const read = await reader.read({ limit: 100 });
  assert.ok(snapshot.items.length <= read.items.length);
  assert.equal(new Set(snapshot.items.map(item => item.taskId)).size, snapshot.items.length);
  assert.equal(read.items.length, 16);
  assert.equal(new Set(read.items.map(item => item.taskId)).size, 16);
  assert.ok(read.bytes <= 8192);
});

test("journal progress keeps null measurements indeterminate and rejects invalid record kinds", async t => {
  const record = safeRecord({
    type: "task.intent",
    progress: { mode: "indeterminate", percent: null, completed: 0, total: null }
  });
  assert.equal(record.progress.percent, null);
  assert.equal(record.progress.completed, 0);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-invalid-record-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const journal = createJournal({
    filePath: path.join(dir, "journal.ndjson"),
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  await assert.rejects(
    journal.append({ type: "not a task type" }),
    error => error.code === "task_journal_record_invalid"
  );
});

test("HMAC NDJSON journal fsync/read verifies records and redacts secrets", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const journal = createJournal({
    filePath: path.join(dir, "journal.ndjson"),
    hmacKey: "x".repeat(48),
    externalVolumeAsserted: true
  });
  const result = await journal.append({
    type: "task.intent",
    taskId: "t1",
    sourceNamespace: "lab",
    sourceId: "native-1",
    errorMessage: "token=SYNTHETIC_SECRET",
    metadata: { accessToken: "SHOULD_NOT_BE_INCLUDED" }
  });
  assert.equal(result.journaled, true);
  const read = await journal.read();
  assert.equal(read.items.length, 1);
  const json = JSON.stringify(read.items[0]);
  assert.equal(json.includes("SHOULD_NOT_BE_INCLUDED"), false);
  assert.equal(json.includes("SYNTHETIC_SECRET"), false);
  const pathStat = await fs.stat(journal.filePath);
  assert.equal(pathStat.mode & 0o077, 0);
  assert.ok(pathStat.mode & 0o600);
});

test("Supplemental events use separate storage and report failures without blocking the caller", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "utc-journal-supplemental-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "intent.ndjson");
  const options = { filePath, hmacKey: "x".repeat(48), externalVolumeAsserted: true };
  const supplemental = createSupplementalJournal(options);
  const event = {
    type: "task.status_changed",
    taskId: "task-a",
    _id: "event-a",
    seq: 2,
    nextStatus: "success",
    occurredAt: new Date(),
    safeMessage: "private data"
  };
  assert.equal((await supplemental.status()).recording, false);
  await supplemental.record(event);
  assert.equal((await supplemental.status()).recording, true);
  const events = (await supplemental.read()).items;
  assert.equal(events[0].eventId, "event-a");
  assert.equal(events[0].status, "success");
  assert.equal(Object.hasOwn(events[0], "safeMessage"), false);
  assert.equal((await createJournal(options).read()).items.length, 0);
  await fs.chmod(filePath + ".events", 0o644);
  await supplemental.record(event);
  assert.equal((await supplemental.status()).recording, false);
  assert.equal((await supplemental.status()).writeError, "task_journal_permissions_invalid");
});
