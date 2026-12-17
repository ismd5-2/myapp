"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { execFileSync } = require("node:child_process");

const root = sync.mkdtempSync(path.join(os.tmpdir(), "github-source-test-"));
process.env.BACKUP_ROOT = root;
const backup = require("../../services/backup");
const transfer = require("../../services/backupTransfer");
const policy = require("../../services/backupUploadPolicy");
const { normalize } = require("../../services/backupGitHubSource");
const { inventory } = require("../../scripts/backup-source-inventory");
const commit = "a".repeat(40),
  version = require("../../package.json").version,
  packageJson = JSON.stringify({ version }),
  wrapper = "repo-" + commit;

test.after(() => fs.rm(root, { recursive: true, force: true }));

function entry(name, value = "", type = "0", mode = 0o644) {
  const body = Buffer.from(value),
    header = Buffer.alloc(512);
  assert.ok(Buffer.byteLength(name) <= 100);
  header.write(name, 0, 100, "utf8");
  header.write(mode.toString(8).padStart(7, "0") + "\0", 100);
  header.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
  header.fill(32, 148, 156);
  header.write(type, 156);
  const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148);
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
function pax(key, value) {
  const payload = Buffer.from(key + "=" + value + "\n");
  let length = payload.length + 2;
  for (;;) {
    const next = payload.length + String(length).length + 1;
    if (next === length) return Buffer.concat([Buffer.from(length + " "), payload]);
    length = next;
  }
}
const globalHeader = (sha = commit) => entry("pax_global_header", pax("comment", sha), "g");
const baseEntries = () => [
  globalHeader(),
  entry(wrapper + "/", "", "5", 0o755),
  entry(wrapper + "/package.json", packageJson),
  entry(wrapper + "/app.js", "// installed application\n"),
  entry(wrapper + "/bin/", "", "5", 0o755),
  entry(wrapper + "/bin/tool.sh", "#!/bin/sh\nexit 0\n", "0", 0o755),
  entry(wrapper + "/public/", "", "5", 0o755),
  entry(wrapper + "/public/custom/", "", "5", 0o755),
  entry(wrapper + "/public/custom/template.js", "ignored runtime template"),
  entry(wrapper + "/.env.example", "ignored example"),
  entry(wrapper + "/docs/readme.md", "not in this image")
];

async function fixture(t) {
  const stage = await fs.mkdtemp(path.join(root, ".source-")),
    installed = path.join(stage, "installed"),
    archive = path.join(stage, "download.tar.gz");
  t.after(() => fs.rm(stage, { recursive: true, force: true }));
  await fs.mkdir(path.join(installed, "bin"), { recursive: true });
  await fs.writeFile(path.join(installed, "package.json"), packageJson);
  await fs.writeFile(path.join(installed, "app.js"), "// installed application\n");
  await fs.writeFile(path.join(installed, "bin/tool.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await fs.chmod(path.join(installed, "bin/tool.sh"), 0o755);
  async function prepare(entries, options = {}) {
    const bytes = zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
    await fs.writeFile(archive, bytes);
    return normalize({
      archive,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      expectedGitCommit: commit,
      sourceRoot: installed,
      ...options
    });
  }
  return { stage, installed, archive, prepare };
}

test("GitHub PAX and wrapper normalize into the installed image inventory without runtime files", async t => {
  const f = await fixture(t);
  const result = await f.prepare(baseEntries());
  assert.equal(result.applicationVersion, version);
  const checked = await backup.verifyArchive(result.archive, {
    kind: "source",
    extract: true,
    expectedCompressedSha256: result.sha256
  });
  assert.equal(checked.sha256, (await inventory(f.installed)).sha256);
  assert.equal(checked.files, 3);
  const restored = path.join(f.stage, "unpacked");
  await fs.mkdir(restored);
  // Assert archive modes independently of the runner's private umask.
  execFileSync("tar", ["--same-permissions", "-xzf", result.archive, "-C", restored]);
  assert.equal(await fs.readFile(path.join(restored, "app.js"), "utf8"), "// installed application\n");
  assert.equal((await fs.stat(path.join(restored, "bin/tool.sh"))).mode & 0o111, 0o111);
  await assert.rejects(fs.stat(path.join(restored, "public/custom/template.js")), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(restored, "docs/readme.md")), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(restored, ".env.example")), { code: "ENOENT" });
  // The ordinary upload reader must not silently gain GitHub/PAX support.
  await assert.rejects(backup.verifyArchive(f.archive, { kind: "source", extract: true }));
});

test("GitHub local PAX path supports bounded long names without applying other metadata", async t => {
  const f = await fixture(t);
  const relative = ["d".repeat(110), "e".repeat(110), "f".repeat(110)].join("/");
  await fs.mkdir(path.join(f.installed, path.dirname(relative)), { recursive: true });
  await fs.writeFile(path.join(f.installed, relative), "long-name");
  const records = [
    ...baseEntries(),
    entry("safe.paxheader", pax("path", wrapper + "/" + relative), "x"),
    entry("safe.data", "long-name")
  ];
  const result = await f.prepare(records);
  const checked = await backup.verifyArchive(result.archive, { kind: "source", extract: true });
  assert.equal(checked.files, 4);
  assert.equal(checked.sha256, (await inventory(f.installed)).sha256);
});

test("GitHub reader refuses traversal, links, collisions, extra roots and unsafe PAX even in ignored files", async t => {
  const f = await fixture(t);
  const bad = [
    [entry(wrapper + "/../../escape", "x")],
    [entry(wrapper + "/docs/link", "", "2")],
    [entry(wrapper + "/docs/hardlink", "", "1")],
    [entry(wrapper + "/app.js", "// installed application\n")],
    [entry(wrapper + "/app.js/child", "x")],
    [entry("another-root/payload", "x")],
    [globalHeader()],
    [entry("pax", pax("path", wrapper + "/../escape"), "x"), entry("dummy", "x")],
    [entry("pax", pax("linkpath", "../../escape"), "x"), entry("dummy", "x")],
    [entry("pax", pax("size", "99999999"), "x"), entry("dummy", "x")],
    [entry("pax", Buffer.alloc(8193, 65), "x"), entry("dummy", "x")],
    [entry("pax", pax("path", wrapper + "/safe"), "x"), entry("pax2", pax("path", wrapper + "/other"), "x")]
  ];
  for (const extra of bad) {
    await assert.rejects(f.prepare([...baseEntries(), ...extra]));
    assert.equal(
      (await fs.readdir(f.stage)).some(name => name.startsWith(".normalize-")),
      false
    );
  }
  await assert.rejects(fs.stat(path.join(f.stage, "escape")), { code: "ENOENT" });
});

test("GitHub comment, downloaded checksum, gzip and installed image mismatches fail closed", async t => {
  const f = await fixture(t);
  const records = baseEntries();
  await assert.rejects(f.prepare([globalHeader("b".repeat(40)), ...records.slice(1)]), /identity_mismatch/);
  await assert.rejects(f.prepare(records, { sha256: "b".repeat(64) }), /checksum_mismatch/);
  await assert.rejects(f.prepare(records.filter((_, index) => index !== 3)), /installed_source_mismatch/);
  const changed = records.map((item, index) =>
    index === 3 ? entry(wrapper + "/app.js", "// installed applicatioN\n") : item
  );
  await assert.rejects(f.prepare(changed), /installed_source_mismatch/);
  const wrongMode = records.map((item, index) =>
    index === 5 ? entry(wrapper + "/bin/tool.sh", "#!/bin/sh\nexit 0\n", "0", 0o644) : item
  );
  await assert.rejects(f.prepare(wrongMode), /installed_source_mismatch/);
  const bytes = zlib.gzipSync(Buffer.concat([...records, Buffer.alloc(1024)]));
  await fs.writeFile(f.archive, bytes.subarray(0, -8));
  const truncatedSha = crypto.createHash("sha256").update(bytes.subarray(0, -8)).digest("hex");
  await assert.rejects(
    normalize({ archive: f.archive, sha256: truncatedSha, expectedGitCommit: commit, sourceRoot: f.installed })
  );
  assert.equal(
    (await fs.readdir(f.stage)).some(name => name.startsWith(".normalize-")),
    false
  );
});

test("GitHub entry, expansion and outstanding-reservation budgets are enforced", async t => {
  const f = await fixture(t);
  const bytes = zlib.gzipSync(Buffer.concat([...baseEntries(), Buffer.alloc(1024)]));
  await fs.writeFile(f.archive, bytes);
  const options = {
    kind: "github",
    expectedGitCommit: commit,
    expectedCompressedSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    selectGitHubFile: () => true
  };
  await assert.rejects(
    transfer.extract(f.archive, path.join(f.stage, "unused"), { ...options, maxEntries: 2 }),
    /entry_limit/
  );
  await assert.rejects(
    transfer.extract(f.archive, path.join(f.stage, "unused"), { ...options, maxBytes: 1024 }),
    /expansion_limit/
  );
  t.mock.method(policy, "available", async () => 8 * 1024 ** 2);
  t.mock.method(transfer, "reservedBytes", async () => 8 * 1024 ** 2);
  await assert.rejects(f.prepare(baseEntries()), error => error.i18nKey === "admin.backup_capacity");
  await assert.rejects(
    backup.verifyArchive(f.archive, { kind: "source" }),
    error => error.i18nKey === "admin.backup_capacity"
  );
});
