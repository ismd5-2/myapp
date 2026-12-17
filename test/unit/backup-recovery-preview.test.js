"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/backup-recovery.js"), "utf8");

function fixture(mode, selected = [], allowed = true, interruption = null) {
  const inputs = [],
    calls = [],
    messages = [],
    alerts = [],
    prompts = [];
  const container = { append() {} };
  const document = {
    createElement(tag) {
      const element = {
        tag,
        checked: false,
        append(...children) {
          for (const child of children)
            if (child.tag === "button" && child.onclick) {
              messages.push(child.textContent);
              queueMicrotask(child.onclick);
            }
        }
      };
      if (tag === "input") inputs.push(element);
      return element;
    }
  };
  let dialog = 0;
  let close;
  let activeBody;
  const Swal = {
    async fire(options) {
      dialog++;
      if (dialog === 1) return { isConfirmed: true, value: mode };
      if (options.html && typeof options.html !== "string") {
        activeBody = options.html;
        return new Promise(resolve => (close = resolve));
      }
      if (options.input === "text") {
        prompts.push(options.text);
        assert.ok(options.inputValidator(""));
        assert.ok(options.inputValidator("MAYBE"));
        assert.equal(options.inputValidator("YES"), undefined);
        return { isConfirmed: true, value: "YES" };
      }
      options.didOpen();
      assert.equal(options.preConfirm(), false, "an empty custom scope is rejected");
      for (const input of inputs) input.checked = selected.includes(input.value);
      return { isConfirmed: true, value: options.preConfirm() };
    },
    close() {
      close();
    },
    getHtmlContainer() {
      return { querySelector: () => container, contains: element => element === activeBody };
    },
    showValidationMessage(message) {
      messages.push(message);
    }
  };
  const App = {
    t: value => value,
    toast: () => {},
    async alert(value) {
      alerts.push(value);
    },
    async ensureRecentAuth() {
      return true;
    }
  };
  const window = {
    Swal,
    App,
    AdminReleaseProgress: {
      createTimeline: () => ({ element: {}, render() {} }),
      createLog: () => ({ element: {}, update() {} }),
      orderedSteps: () => []
    }
  };
  const storage = new Map();
  vm.runInNewContext(source, {
    setTimeout,
    clearTimeout,
    window,
    document,
    location: { pathname: "/admin" },
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    AbortController
  });
  const plan = {
    allowed,
    blockers: allowed ? [] : ["insufficient_capacity"],
    components: mode === "custom" ? [...selected].sort() : null,
    dispatchPolicy:
      mode === "full" || mode === "database" || selected.includes("database") ? "review-before-dispatch-v1" : null,
    databaseRestorePolicy:
      mode === "full" || mode === "database" || selected.includes("database") ? "preserve-live-task-center-v1" : null,
    current: { releaseSha: "a".repeat(40) },
    target: { release: { releaseSha: "b".repeat(40) } },
    digest: "d".repeat(64),
    previewToken: "e".repeat(64),
    confirmation: "YES",
    capacity: { requiredBytes: 2 * 1024 ** 3, availableBytes: 4 * 1024 ** 3 }
  };
  const taskId = "1".repeat(24);
  async function request(url, options) {
    if (url.endsWith("/prepare/" + taskId) && interruption) {
      const retryAllowed = interruption === "expired";
      interruption = null;
      return { id: taskId, status: "unknown", retryAllowed };
    }
    if (url.endsWith("/prepare/" + taskId)) return { id: taskId, status: "success" };
    if (url.endsWith("?preview=true")) return { id: taskId, status: "success", plan };
    calls.push({ url, body: options.body });
    return url.endsWith("/prepare") ? { id: taskId } : { status: "queued" };
  }
  return { window, request, calls, messages, alerts, prompts, plan };
}

test("custom recovery preview shows the exact components and submits the same bound selection", async () => {
  const f = fixture("custom", ["database", "runtime-files"]);
  await f.window.openBackupRestore("ID", { request: f.request, active: () => true });
  assert.equal(f.messages.length, 1);
  assert.equal(f.calls.length, 2);
  assert.deepEqual([...f.calls[0].body.components], ["database", "runtime-files"]);
  assert.deepEqual([...f.calls[1].body.components], ["database", "runtime-files"]);
  assert.equal(f.calls[1].body.previewToken, "e".repeat(64));
  assert.match(f.prompts[0], /component_database/);
  assert.match(f.prompts[0], /component_runtime/);
  assert.match(f.prompts[0], /2\.00 GiB \/ 4\.00 GiB/);
  assert.match(f.prompts[0], /host_capacity_unverified/);
  assert.match(f.prompts[0], /task_center_preserved/);
});

test("the Task Center warning is shown only for database scopes and unknown policy fails closed", async () => {
  for (const [mode, selected, expectsWarning] of [
    ["full", [], true],
    ["database", [], true],
    ["custom", ["code", "database"], true],
    ["custom", ["code"], false],
    ["code", [], false],
    ["runtime-files", [], false]
  ]) {
    const f = fixture(mode, selected);
    await f.window.openBackupRestore("ID", { request: f.request, active: () => true });
    assert.equal(f.calls.length, 2, mode);
    assert.equal(f.prompts[0].includes("task_center_preserved"), expectsWarning, mode);
  }
  for (const field of ["databaseRestorePolicy", "dispatchPolicy"])
    for (const policy of [null, "older", "future"]) {
      const f = fixture("database");
      f.plan[field] = policy;
      await f.window.openBackupRestore("ID", { request: f.request, active: () => true });
      assert.equal(f.calls.length, 1);
      assert.equal(f.prompts.length, 0);
      assert.match(f.alerts[0], /database_policy_changed/);
    }
});

test("the scoped browser translation bundle includes all durable upload failure messages", () => {
  const assets = require("../../services/adminBrowserAssets");
  const keys = require("../../services/frontendI18n").select([assets.prefix + "/js/backup-recovery.js"]);
  for (const key of [
    "admin.backup_capacity",
    "admin.backup_invalid_upload",
    "admin.backup_source_archive_unsupported",
    "admin.backup_publish_unconfirmed",
    "backup_recovery.task_center_preserved",
    "backup_recovery.database_policy_changed"
  ])
    assert.ok(keys.includes(key), key);
});

test("a blocked runtime-only preview never sends a recovery request", async () => {
  const f = fixture("runtime-files", [], false);
  await f.window.openBackupRestore("ID", { request: f.request, active: () => true });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.scope, "runtime-files");
  assert.equal(f.prompts.length, 0);
  assert.match(f.alerts[0], /insufficient_capacity/);
});

test("unknown preparation only restarts after acknowledged worker loss and explicit retry", async () => {
  for (const state of ["expired", "unconfirmed"]) {
    const f = fixture("custom", ["database"], false, state);
    await f.window.openBackupRestore("ID", { request: f.request, active: () => true });
    assert.equal(f.calls.length, state === "expired" ? 2 : 1);
    assert.ok(f.messages.at(-1).endsWith(state === "expired" ? "prepare_retry" : "prepare_recheck"));
    for (const call of f.calls) {
      assert.match(call.url, /\/prepare$/);
      assert.deepEqual([...call.body.components], ["database"]);
    }
    assert.equal(f.prompts.length, 0);
  }
});
