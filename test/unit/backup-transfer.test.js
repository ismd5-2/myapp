const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const transfer = require("../../services/backupTransfer");
const control = require("../../services/backupControl");
const backup = require("../../services/backup");
function entry(name, body = "", type = "0") {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write("0000600\0", 100);
  header.write(Buffer.byteLength(body).toString(8).padStart(11, "0") + "\0", 124);
  header.fill(32, 148, 156);
  header.write(type, 156);
  const checksum = [...header].reduce((a, b) => a + b, 0);
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148);
  return Buffer.concat([header, Buffer.from(body), Buffer.alloc((512 - (Buffer.byteLength(body) % 512)) % 512)]);
}
async function fixture(entries, work) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-transfer-"));
  const file = path.join(directory, "input.tar.gz");
  try {
    await fs.writeFile(file, zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)])));
    await work(file, directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
const id = "2026-11-12T00-00-00-000Z";
test("streamed archive inventory preserves recursive hash order without temporary extraction", async t => {
  const policy = require("../../services/backupUploadPolicy");
  t.mock.method(policy, "available", async () => 1024 ** 3);
  const files = [
    ["./package.json", '{"version":"1.2.3"}'],
    ["./z.txt", "last"],
    ["./a/z.txt", "nested"],
    ["./a.txt", "sibling"],
    ["./empty", ""],
    ["./nginx-error-pages/503.html", "generated"],
    ["./.env.example", "sample"]
  ];
  await fixture(
    files.map(([name, body]) => entry(name, body)),
    async (file, directory) => {
      const before = await fs.readdir(directory),
        expected = crypto.createHash("sha256");
      for (const name of ["a/z.txt", "a.txt", "empty", "package.json", "z.txt"]) {
        const body = files.find(([file]) => file === "./" + name)[1];
        expected.update(
          JSON.stringify([name, Buffer.byteLength(body), crypto.createHash("sha256").update(body).digest("hex")])
        );
      }
      const result = await backup.verifyArchive(file, { kind: "source", extract: true });
      assert.equal(result.files, 5);
      assert.equal(result.sha256, expected.digest("hex"));
      assert.equal(result.applicationVersion, "1.2.3");
      assert.ok(result.expandedTarBytes > result.bytes);
      assert.deepEqual(await fs.readdir(directory), before);
      let assertions = 0;
      await assert.rejects(
        backup.verifyArchive(file, {
          kind: "source",
          assert() {
            assertions++;
            throw new Error("lease_lost");
          }
        }),
        /lease_lost/
      );
      assert.equal(assertions, 1);
    }
  );
});
test("a prefixed repository tarball is not silently accepted as a backup-format source", async t => {
  t.mock.method(require("../../services/backupUploadPolicy"), "available", async () => 1024 ** 3);
  await fixture([entry("project-commit/package.json", '{"version":"1.2.3"}')], async file => {
    await assert.rejects(backup.verifyArchive(file, { kind: "source", extract: true }), /package version missing/);
  });
});
test("streaming runtime extraction keeps empty files and rejects file-directory collisions", async () => {
  await fixture(
    [
      entry("public/uploads/", "", "5"),
      entry("public/uploads/empty", ""),
      entry("public/uploads/item", "actual bytes")
    ],
    async (file, directory) => {
      const target = path.join(directory, "stage");
      await transfer.extract(file, target, { kind: "runtime", runtimePaths: ["public/uploads"] });
      assert.equal(await fs.readFile(path.join(target, "public/uploads/empty"), "utf8"), "");
      assert.equal(await fs.readFile(path.join(target, "public/uploads/item"), "utf8"), "actual bytes");
    }
  );
  for (const files of [
    [entry("a", "file"), entry("a/b", "nested")],
    [entry("a/b", "nested"), entry("a", "file")]
  ])
    await fixture(files, async file =>
      assert.rejects(transfer.extract(file, null, { kind: "source" }), /path_collision/)
    );
});
test("bounded importer extracts only canonical bundle files", async () => {
  await fixture(
    [
      entry(id + "/", "", "5"),
      entry(id + "/backup.json", "{}"),
      entry(id + "/mongodb/", "", "5"),
      entry(id + "/mongodb/users.ndjson", "{}\n")
    ],
    async (file, directory) => {
      const root = await transfer.extract(file, directory);
      assert.equal(root, id);
      assert.equal(await fs.readFile(path.join(directory, id, "backup.json"), "utf8"), "{}");
    }
  );
});
test("uploaded archive traversal, symlinks, duplicate files, extra roots and metadata bombs are refused", async () => {
  for (const entries of [
    [entry(id + "/../../escape", "x")],
    [entry("/" + id + "/backup.json", "{}")],
    [entry(id + "/backup.json", "", "2")],
    [entry(id + "/backup.json", "{}"), entry(id + "/backup.json", "{}")],
    [entry(id + "/backup.json", "{}"), entry("2027-11-12T00-00-00-000Z/backup.json", "{}")],
    [entry(id + "/anything.sh", "exit 0")],
    [entry(id + "/backup.json", " ".repeat(4 * 1024 ** 2 + 1))]
  ])
    await fixture(entries, async (file, directory) => assert.rejects(transfer.extract(file, directory)));
});
test("decompression and entry budgets are enforced without executing uploaded source", async () => {
  await fixture([entry(id + "/source.tar.gz", " ".repeat(10000))], async (file, directory) => {
    await assert.rejects(transfer.extract(file, directory, { maxBytes: 4096 }), /expansion_limit/);
  });
  await fixture([entry(id + "/", "", "5"), entry(id + "/backup.json", "{}")], async (file, directory) => {
    await assert.rejects(transfer.extract(file, directory, { maxEntries: 1 }), /entry_limit/);
  });
  await fixture([entry("./package.json", "{}"), entry("./script.js", "throw Error('must not execute')")], async file =>
    assert.equal(await transfer.extract(file, null, { kind: "source" }), "nested")
  );
});
test("truncated gzip/tar and nested secrets/links cannot pass the parser", async () => {
  await fixture([entry(id + "/backup.json", "{}")], async (file, directory) => {
    const bytes = await fs.readFile(file);
    await fs.writeFile(file, bytes.subarray(0, -5));
    await assert.rejects(transfer.extract(file, directory));
  });
  for (const name of [
    "./.env",
    "./config/.env.production",
    "./../escape",
    "./public/uploads/payload",
    "./public/custom/payload",
    "./addon-data/payload",
    "./locales/runtime/payload"
  ]) {
    await fixture([entry(name, "private")], async file =>
      assert.rejects(transfer.extract(file, null, { kind: "source" }))
    );
  }
});
test("bounded browser chunk-chain digest agrees across final short chunk", async () => {
  const file = path.join(os.tmpdir(), "qit-chain-" + crypto.randomUUID());
  const bytes = crypto.randomBytes(transfer.CHUNK + 17);
  try {
    await fs.writeFile(file, bytes);
    let expected = Buffer.alloc(32);
    for (let offset = 0; offset < bytes.length; offset += transfer.CHUNK)
      expected = crypto
        .createHash("sha256")
        .update(expected)
        .update(bytes.subarray(offset, offset + transfer.CHUNK))
        .digest();
    assert.equal(await transfer.transferDigest(file, "chain-v1"), expected.toString("hex"));
  } finally {
    await fs.rm(file, { force: true });
  }
});
test("backup signatures bind the full recovery manifest and reject a different key", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-sign-"));
  const previous = process.env.BACKUP_ENCRYPTION_KEY;
  try {
    process.env.BACKUP_ENCRYPTION_KEY = "21".repeat(32);
    await fs.writeFile(path.join(directory, "recovery.json"), '{"artifacts":["trusted"]}');
    await control.signBackup(directory);
    assert.equal((await control.provenance(directory)).trusted, true);
    process.env.BACKUP_ENCRYPTION_KEY = "22".repeat(32);
    assert.equal((await control.provenance(directory)).trusted, false);
    process.env.BACKUP_ENCRYPTION_KEY = "21".repeat(32);
    await fs.writeFile(path.join(directory, "recovery.json"), '{"artifacts":["modified"]}');
    assert.equal((await control.provenance(directory)).trusted, false);
  } finally {
    if (previous === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("recovery history cursors cover all jobs and protect an older unfinished checkpoint", async () => {
  const backup = require("../../services/backup");
  const previous = backup.BACKUP_ROOT;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-backup-history-"));
  backup.BACKUP_ROOT = directory;
  try {
    for (let index = 0; index < 15; index++) {
      const jobId = index.toString(16).padStart(32, "0");
      await control.atomic(path.join(control.root(), "jobs", jobId + ".json"), {
        createdAt: new Date(Date.UTC(2033, 0, index + 1)).toISOString(),
        status: index === 0 ? "recovery_required" : "success",
        backupId: "2099-01-01T00-00-00-000Z",
        rollbackId: "2099-01-02T00-00-00-000Z"
      });
    }
    const first = await control.history({ limit: 10 });
    const next = await control.history({ limit: 10, cursor: first.nextCursor });
    assert.equal(first.items.length, 10);
    assert.equal(next.items.length, 5);
    assert.equal(new Set([...first.items, ...next.items].map(item => item.id)).size, 15);
    assert.equal(next.nextCursor, null);
    assert.equal(await control.protectedBackup("2099-01-02T00-00-00-000Z"), true);
    await assert.rejects(control.history({ cursor: "invalid" }));
  } finally {
    backup.BACKUP_ROOT = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a recovery confirmation cannot approve a newly verified replacement or changed current release", async t => {
  t.mock.method(require("../../services/disasterRecovery"), "resources", async () => ({ sufficient: true }));
  const backup = require("../../services/backup");
  const id = "2088-11-12T00-00-00-000Z-123456";
  const directory = path.join(backup.BACKUP_ROOT, id);
  const previousKey = process.env.BACKUP_ENCRYPTION_KEY;
  const previousSha = process.env.RELEASE_SHA;
  process.env.BACKUP_ENCRYPTION_KEY = "22".repeat(32);
  process.env.RELEASE_SHA = "b".repeat(40);
  const manifest = { formatVersion: 2, encoding: "mongodb-ejson", checksumAlgorithm: "sha256", collections: [] };
  try {
    await fs.mkdir(path.join(directory, "mongodb"), { recursive: true });
    await fs.writeFile(path.join(directory, "mongodb/manifest.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(directory, "backup.json"), JSON.stringify({ id, database: manifest }));
    assert.equal(await control.verificationReceipt(id), null);
    await control.recordVerification(id, { success: true });
    assert.equal((await control.verificationReceipt(id)).result.success, true);
    const preview = await control.plan(id, "database");
    assert.equal(preview.allowed, true);
    await fs.writeFile(
      path.join(directory, "backup.json"),
      JSON.stringify({ id, database: manifest, reason: "replaced" })
    );
    assert.equal((await control.verificationReceipt(id)).result.success, true);
    assert.equal(await control.verification(id), null);
    await control.recordVerification(id, { success: true });
    await assert.rejects(
      control.enqueue(id, "database", preview.confirmation, "owner", {
        digest: preview.digest,
        currentSha: preview.current.releaseSha,
        token: preview.previewToken
      }),
      error => error.i18nKey === "admin.backup_preview_changed"
    );
    const refreshed = await control.plan(id, "database");
    process.env.RELEASE_SHA = "c".repeat(40);
    await assert.rejects(
      control.enqueue(id, "database", refreshed.confirmation, "owner", {
        digest: refreshed.digest,
        currentSha: refreshed.current.releaseSha,
        token: refreshed.previewToken
      }),
      error => error.i18nKey === "admin.backup_preview_changed"
    );
  } finally {
    if (previousKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previousKey;
    if (previousSha === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = previousSha;
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(path.join(control.root(), "verified", id + ".json"), { force: true });
  }
});

test("runtime addon backup directories round-trip while source backups and paths outside runtime stay blocked", async () => {
  const entries = [
    entry("addon-data/", "", "5"),
    entry("addon-data/backups/", "", "5"),
    entry("addon-data/backups/lifecycle.json", "{}")
  ];
  await fixture(entries, async file => {
    assert.equal(await transfer.extract(file, null, { kind: "runtime", runtimePaths: ["addon-data"] }), "nested");
    await assert.rejects(transfer.extract(file, null, { kind: "source" }));
    await assert.rejects(transfer.extract(file, null, { kind: "runtime", runtimePaths: ["public/uploads"] }));
  });
  for (const name of ["addon-data/.env", "addon-data/.git/config", "addon-data/.control/host.json"]) {
    await fixture([entry(name, "private")], async file => {
      await assert.rejects(transfer.extract(file, null, { kind: "runtime", runtimePaths: ["addon-data"] }));
    });
  }
});

test("missing and expired owned upload sessions have explicit resumable-status outcomes", async () => {
  const id = crypto.randomBytes(16).toString("hex");
  const directory = path.join(control.root(), "uploads", id);
  await assert.rejects(transfer.status(id, "owner"), e => e.statusCode === 404);
  await fs.mkdir(directory, { recursive: true });
  try {
    await fs.writeFile(
      path.join(directory, "upload.json"),
      JSON.stringify({ actor: "owner", createdAt: "2020-01-01" })
    );
    await assert.rejects(transfer.status(id, "other"), e => e.statusCode === 403);
    await assert.rejects(transfer.status(id, "owner"), e => e.statusCode === 410);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
