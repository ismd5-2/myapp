"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cli = require("../../scripts/ci-lab-r2-cli.cjs");
test("network operations require an explicit operator apply flag", async () => {
  await assert.rejects(cli.main(["stage", "missing", "missing", "missing", "missing"]), /explicit_apply/);
  await assert.rejects(cli.main(["fetch-staged", "missing", "missing", "missing"]), /explicit_apply/);
});
test("operator config file must be private, exact purpose and not a symlink", t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ldr-cli-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, "config.json"),
    link = path.join(d, "link.json");
  const value = {
    schema: 1,
    accountId: "a".repeat(32),
    bucket: "quangit-ci-lab-dr",
    purpose: "restore",
    approved: true,
    accessKeyId: "synthetic-only",
    secretAccessKey: "synthetic-only"
  };
  fs.writeFileSync(f, JSON.stringify(value), { mode: 0o600 });
  assert.equal(cli.config(f, "restore").purpose, "restore");
  assert.throws(() => cli.config(f, "upload"), /config_invalid/);
  fs.symlinkSync(f, link);
  assert.throws(() => cli.readPrivate(link, 16384), /file_path_invalid/);
  fs.chmodSync(f, 0o644);
  assert.throws(() => cli.config(f, "restore"), /private_file_required/);
});
