"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createClient({ connected = true, read = async () => ({ summary: { running: 1 } }), request } = {}) {
  const listeners = new Map();
  const commands = [];
  const socket = {
    connected,
    active: true,
    timeout(ms) {
      assert.equal(ms, 10000);
      return this;
    },
    emitWithAck(event) {
      commands.push({ event });
      return read();
    },
    on(event, listener) {
      const rows = listeners.get(event) || new Set();
      rows.add(listener);
      listeners.set(event, rows);
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    emit(event, enabled, ack) {
      commands.push({ event, enabled });
      if (event === "task-center:watch" && enabled === true) ack?.(null, { items: [{ id: "snapshot" }] });
    },
    dispatch(event, ...args) {
      for (const listener of listeners.get(event) || []) listener(...args);
    },
    listenerCount(event) {
      return listeners.get(event)?.size || 0;
    }
  };
  const documentListeners = new Map();
  const document = {
    hidden: false,
    addEventListener(event, listener) {
      const rows = documentListeners.get(event) || new Set();
      rows.add(listener);
      documentListeners.set(event, rows);
    },
    removeEventListener(event, listener) {
      documentListeners.get(event)?.delete(listener);
    },
    dispatch(event) {
      for (const listener of documentListeners.get(event) || []) listener();
    },
    listenerCount(event) {
      return documentListeners.get(event)?.size || 0;
    }
  };
  const window = { App: { socket, request } };
  const source = fs.readFileSync("admin-assets/js/task-center-live.js", "utf8");
  vm.runInNewContext(source, { window, document, setTimeout, clearTimeout, AbortController });
  return { live: window.TaskCenterLive, socket, document, commands };
}

test("task snapshots keep identical DOM rows and only change rows that were added, updated or removed", () => {
  const { live } = createClient();
  const children = [];
  const target = {
    get firstElementChild() {
      return children[0] || null;
    },
    insertBefore(row, next) {
      row.remove();
      children.splice(next ? children.indexOf(next) : children.length, 0, row);
    },
    append: row => children.push(row)
  };
  const input = id => ({ id, status: "running" });
  const rows = live.rowList(target, item => ({
    id: item.id,
    get nextElementSibling() {
      return children[children.indexOf(this) + 1] || null;
    },
    contains: () => false,
    remove() {
      const index = children.indexOf(this);
      if (index >= 0) children.splice(index, 1);
    },
    replaceWith(row) {
      children.splice(children.indexOf(this), 1, row);
    }
  }));
  rows.reconcile([input("a"), input("b"), input("c")]);
  const stable = rows.get("a");
  const changed = rows.get("b");
  rows.reconcile([input("d"), input("a"), { id: "b", status: "success" }]);
  assert.deepEqual(
    children.map(row => row.id),
    ["d", "a", "b"]
  );
  assert.equal(rows.get("a"), stable);
  assert.notEqual(rows.get("b"), changed);
  assert.equal(rows.get("c"), undefined);
  rows.reconcile([input("a"), input("e")], true);
  assert.deepEqual(
    children.map(row => row.id),
    ["d", "a", "b", "e"]
  );
  assert.equal(rows.get("a"), stable);
});

test("a cursor refresh reconciles the pages already loaded and continues from the new cursor", async () => {
  class Element {
    isConnected = true;
    closest() {
      return null;
    }
    replaceChildren() {
      assert.fail("incremental refresh cleared all rows");
    }
  }
  const window = {
    addEventListener() {},
    App: {
      infiniteTable: options => ({
        check: () => options.loadMore(),
        destroy() {}
      })
    }
  };
  const document = { readyState: "loading", addEventListener() {}, querySelector: () => null };
  vm.runInNewContext(fs.readFileSync("public/js/ui-components.js", "utf8"), {
    window,
    document,
    Element,
    AbortController
  });
  let records = ["a", "b", "c", "d", "e", "f"];
  let displayed = [];
  let resets = 0;
  const pager = window.App.ui.remoteTable({
    target: new Element(),
    mode: "cursor",
    limit: 2,
    fetchPage: async ({ cursor, limit }) => {
      const start = cursor ? records.indexOf(cursor) + 1 : 0;
      const items = records.slice(start, start + limit);
      return { items, nextCursor: start + limit < records.length ? items.at(-1) : null };
    },
    append: items => displayed.push(...items),
    reconcile: items => {
      displayed = [...items];
    },
    reset: () => {
      resets++;
    }
  });
  await pager.ready;
  await pager.check();
  assert.deepEqual(displayed, ["a", "b", "c", "d"]);
  records = ["new", "a", "c", "d", "e", "f"];
  await pager.refresh();
  assert.deepEqual(displayed, ["new", "a", "c", "d"]);
  assert.equal(resets, 1);
  await pager.check();
  assert.deepEqual(displayed, ["new", "a", "c", "d", "e", "f"]);
});

test("progress view shows a real zero and suppresses a misleading terminal percentage", () => {
  const { live } = createClient();
  const t = key => key;
  const measured = {
    status: "running",
    progressMode: "determinate",
    progress: 0,
    progressCompleted: 0,
    progressTotal: 10,
    progressUnit: "rows"
  };
  const view = live.progressView(measured, t);
  assert.equal(view.percent, 0);
  assert.equal(view.value, "0 / 10 progress_unit_rows · 0%");
  assert.equal(live.progressView({ ...measured, status: "failed", progress: 100 }, t).percent, null);
  assert.match(live.progressView({ ...measured, status: "failed", progress: 41 }, t).value, /^progress_last.*41%$/);
  assert.equal(live.progressView({ status: "running", stage: "backup_verifying" }, t).phase, "phase_backup_verifying");
  assert.equal(live.progressView({ status: "waiting", stage: "wait_runner" }, t).animated, false);
  const success = live.progressView({ status: "success", stage: "repair_verify" }, t);
  assert.equal(success.phase, "phase_repair_verify");
  assert.equal(success.percent, null);
  assert.equal(success.value, "");
  assert.match(
    live.progressView({ ...measured, status: "success", progress: 100, progressCompleted: 10 }, t).value,
    /^progress_last.*100%$/
  );
});

test("shared task realtime store keeps one socket watch for header and inspector consumers", () => {
  const { live, socket, commands } = createClient();
  const firstSnapshots = [],
    secondSnapshots = [],
    firstChanges = [],
    secondChanges = [];
  const releaseFirst = live.acquire({
    onSnapshot: value => firstSnapshots.push(value),
    onChanged: value => firstChanges.push(value)
  });
  const releaseSecond = live.acquire({
    onSnapshot: value => secondSnapshots.push(value),
    onChanged: value => secondChanges.push(value)
  });

  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === true).length, 1);
  assert.equal(socket.listenerCount("task-center:changed"), 1);
  assert.equal(firstSnapshots.length, 1);
  assert.equal(secondSnapshots.length, 0, "late consumers do not start another watch");

  socket.dispatch("task-center:changed", { id: "changed", version: 2 });
  assert.equal(firstChanges.length, 1);
  assert.equal(firstChanges[0].id, "changed");
  assert.equal(secondChanges.length, 1);
  assert.equal(secondChanges[0].id, "changed");

  releaseFirst();
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === false).length, 0);
  releaseSecond();
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === false).length, 1);
  assert.equal(socket.listenerCount("task-center:changed"), 0);
});

test("shared task realtime watch pauses while hidden and resumes once visible", () => {
  const { live, socket, document, commands } = createClient();
  const release = live.acquire();
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === true).length, 1);

  document.hidden = true;
  document.dispatch("visibilitychange");
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === false).length, 1);
  assert.equal(socket.listenerCount("task-center:changed"), 1);

  document.hidden = false;
  document.dispatch("visibilitychange");
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === true).length, 2);

  release();
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === false).length, 2);
  assert.equal(document.listenerCount("visibilitychange"), 0);
});

test("shared task realtime store resubscribes once after socket reconnect", () => {
  const { live, socket, commands } = createClient();
  const release = live.acquire();
  socket.connected = false;
  socket.dispatch("disconnect");
  socket.connected = true;
  socket.dispatch("connect");

  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === true).length, 2);
  assert.equal(socket.listenerCount("task-center:changed"), 1);

  release();
  assert.equal(commands.filter(item => item.event === "task-center:watch" && item.enabled === false).length, 1);
  assert.equal(socket.listenerCount("task-center:connect"), 0);
});

test("database task progress separates accepted, written, rejected and remaining rows in both languages", () => {
  const { live } = createClient();
  for (const code of ["vi", "en"]) {
    const strings = require("../../locales/" + code + ".json").frontend.task_center_v2;
    const t = key => {
      assert.ok(strings[key], key);
      return strings[key];
    };
    const task = {
      kind: "database.transfer",
      status: "running",
      stage: "running",
      progressCompleted: 10,
      progressTotal: 25,
      progressUnit: "rows",
      metadata: { phase: "apply", operation: "import", applied: 8, skipped: 2, remaining: 15 }
    };
    assert.ok(live.taskTitle(task, t).includes(strings.db_import));
    let view = live.progressView(task, t);
    for (const [key, value] of [
      ["db_applied", 8],
      ["db_rejected", 2],
      ["db_remaining", 15]
    ])
      assert.ok(view.value.includes(t(key) + " " + value));
    task.metadata.phase = "scan";
    task.metadata.remaining = null;
    task.progressTotal = null;
    view = live.progressView(task, t);
    assert.ok(view.value.includes(t("db_valid") + " 8"));
    assert.ok(!view.value.includes(t("db_remaining")));
  }
});

test("progress uses measured counts, preserves more precise native values and leaves unknown totals unset", () => {
  const { live } = createClient();
  const task = { status: "running", progressCompleted: 1, progressTotal: 3 };
  const view = extra => live.progressView({ ...task, ...extra }, key => key);
  assert.equal(view({}).percent, 33.33);
  assert.equal(view({ progress: 49.5 }).percent, 49.5);
  assert.equal(view({ progressCompleted: 0 }).percent, 0);
  assert.equal(view({ progressTotal: 0 }).percent, null);
  assert.equal(view({ progressTotal: null }).animated, true);
  assert.equal(view({ progressMode: "indeterminate", progress: 1 }).percent, null);
});

const settle = () => new Promise(resolve => setImmediate(resolve));

test("one socket summary feeds both views, coalesces bursts and catches changes during a read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  const read = t.mock.fn(async () => ({ summary: { running: 3 } }));
  read.mock.mockImplementationOnce(async () => ({ summary: { running: 1 } }));
  read.mock.mockImplementationOnce(() => pending.promise, 1);
  const request = t.mock.fn();
  const { live, socket, commands } = createClient({ read, request });
  const header = [];
  const page = [];
  const closeHeader = live.acquire({ onSummary: data => header.push(data.running) });
  await settle();
  const closePage = live.acquire({ onSummary: data => page.push(data.running) });
  assert.deepEqual(page, [1]);
  assert.equal(read.mock.callCount(), 1);
  for (let i = 0; i < 10; i++) socket.dispatch("task-center:changed", { id: i });
  t.mock.timers.tick(250);
  assert.equal(read.mock.callCount(), 2);
  socket.dispatch("task-center:changed", { refresh: true });
  t.mock.timers.tick(250);
  assert.equal(read.mock.callCount(), 2);
  pending.resolve({ summary: { running: 2 } });
  await settle();
  t.mock.timers.tick(250);
  await settle();
  assert.deepEqual(header, [1, 2, 3]);
  assert.deepEqual(page, header);
  assert.equal(commands.filter(item => item.event === "task-center:summary").length, 3);
  assert.equal(request.mock.callCount(), 0);
  closePage();
  closeHeader();
});

test("startup waits for the handshake and a failed summary ACK never enables HTTP", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const request = t.mock.fn();
  const failure = t.mock.fn();
  const read = t.mock.fn(async () => ({ error: "forbidden" }));
  read.mock.mockImplementationOnce(async () => {
    throw new Error("timeout");
  });
  const { socket, live } = createClient({ connected: false, read, request });
  const release = live.acquire({ onSummaryError: failure });
  await live.refreshSummary();
  t.mock.timers.tick(60000);
  assert.equal(read.mock.callCount(), 0);
  socket.connected = true;
  socket.dispatch("connect");
  await settle();
  t.mock.timers.tick(5000);
  await settle();
  t.mock.timers.tick(60000);
  assert.equal(failure.mock.callCount(), 2);
  assert.equal(request.mock.callCount(), 0);
  release();
});

test("disconnected summary backs off, pauses while hidden and cancels stale HTTP on reconnect", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  const request = t.mock.fn(async () => ({ data: { running: 4 } }));
  request.mock.mockImplementationOnce(() => pending.promise, 2);
  const { live, socket, document } = createClient({ connected: false, request });
  const counts = [];
  const release = live.acquire({ onSummary: data => counts.push(data.running) });
  socket.dispatch("connect_error");
  t.mock.timers.tick(500);
  await settle();
  socket.dispatch("connect_error");
  t.mock.timers.tick(4999);
  assert.equal(request.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await settle();
  t.mock.timers.tick(9999);
  assert.equal(request.mock.callCount(), 2);
  document.hidden = true;
  document.dispatch("visibilitychange");
  t.mock.timers.tick(60000);
  assert.equal(request.mock.callCount(), 2);
  document.hidden = false;
  document.dispatch("visibilitychange");
  t.mock.timers.tick(500);
  const [url, { signal }] = request.mock.calls[2].arguments;
  assert.equal(url, "/api/admin/system/tasks/summary");
  socket.connected = true;
  socket.dispatch("connect");
  assert.equal(signal.aborted, true);
  pending.resolve({ data: { running: 99 } });
  await settle();
  t.mock.timers.tick(60000);
  assert.deepEqual(counts, [4, 4, 1]);
  assert.equal(request.mock.callCount(), 3);
  socket.connected = false;
  socket.dispatch("disconnect");
  release();
  t.mock.timers.tick(60000);
  assert.equal(request.mock.callCount(), 3);
});

test("late socket replies cannot replace the disconnected summary or outlive the view", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  const request = t.mock.fn(async () => ({ data: { running: 5 } }));
  const { live, socket } = createClient({ read: () => pending.promise, request });
  const counts = [];
  const release = live.acquire({ onSummary: data => counts.push(data.running) });
  socket.connected = false;
  socket.dispatch("disconnect");
  t.mock.timers.tick(500);
  await settle();
  pending.resolve({ summary: { running: 99 } });
  await settle();
  assert.deepEqual(counts, [5]);
  release();
  t.mock.timers.tick(60000);
  assert.equal(request.mock.callCount(), 1);
});
