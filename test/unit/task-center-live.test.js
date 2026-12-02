"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createClient() {
  const listeners = new Map();
  const commands = [];
  const socket = {
    connected: true,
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
      if (event === "task-center:watch" && enabled === true) ack?.({ items: [{ id: "snapshot" }] });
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
  const window = { App: { socket } };
  const source = fs.readFileSync("admin-assets/js/task-center-live.js", "utf8");
  vm.runInNewContext(source, { window, document, setTimeout, clearTimeout });
  return { live: window.TaskCenterLive, socket, document, commands };
}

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
  assert.equal(secondSnapshots.length, 0, "late consumers fetch their own scoped snapshot from the API");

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
