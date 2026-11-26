"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/backup-recovery.js"), "utf8");

function fixture(mode, selected = [], allowed = true) {
  const inputs = [],
    calls = [],
    messages = [],
    alerts = [],
    prompts = [];
  const container = { append() {} };
  const document = {
    createElement(tag) {
      const element = { tag, checked: false, append() {} };
      if (tag === "input") inputs.push(element);
      return element;
    }
  };
  let dialog = 0;
  const Swal = {
    async fire(options) {
      dialog++;
      if (dialog === 1) return { isConfirmed: true, value: mode };
      options.didOpen();
      assert.equal(options.preConfirm(), false, "an empty custom scope is rejected");
      for (const input of inputs) input.checked = selected.includes(input.value);
      return { isConfirmed: true, value: options.preConfirm() };
    },
    getHtmlContainer() {
      return { querySelector: () => container };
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
    async prompt(value) {
      prompts.push(value);
      return "RESTORE ID CUSTOM";
    },
    async ensureRecentAuth() {
      return true;
    }
  };
  const window = { Swal, App };
  vm.runInNewContext(source, { window, document });
  const plan = {
    allowed,
    blockers: allowed ? [] : ["insufficient_capacity"],
    components: mode === "custom" ? [...selected].sort() : null,
    current: { releaseSha: "a".repeat(40) },
    target: { release: { releaseSha: "b".repeat(40) } },
    digest: "d".repeat(64),
    previewToken: "e".repeat(64),
    confirmation: "RESTORE ID CUSTOM",
    capacity: { requiredBytes: 2 * 1024 ** 3, availableBytes: 4 * 1024 ** 3 }
  };
  async function request(url, options) {
    calls.push({ url, body: options.body });
    return calls.length === 1 ? plan : { status: "queued" };
  }
  return { window, request, calls, messages, alerts, prompts };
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
});

test("the scoped browser translation bundle includes all durable upload failure messages", () => {
  const assets = require("../../services/adminBrowserAssets");
  const keys = require("../../services/frontendI18n").select([assets.prefix + "/js/backup-recovery.js"]);
  for (const key of [
    "admin.backup_capacity",
    "admin.backup_invalid_upload",
    "admin.backup_source_archive_unsupported",
    "admin.backup_publish_unconfirmed"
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
