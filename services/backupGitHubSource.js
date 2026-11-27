"use strict";
// Normalize a GitHub git-archive only for the currently running release.
// No archive code is run, and neither its comment nor a download hash proves
// provenance. Recovery still independently verifies Git, CI and the image.
const fs = require("node:fs/promises");
const path = require("node:path");
const backup = require("./backup");
const transfer = require("./backupTransfer");
const policy = require("./backupUploadPolicy");
const AppError = require("./appError");
const { inventory } = require("../scripts/backup-source-inventory");

async function normalize({
  archive,
  sha256,
  expectedGitCommit,
  sourceRoot = path.resolve(__dirname, ".."),
  assert = () => {}
}) {
  if (!/^[a-f0-9]{40}$/.test(expectedGitCommit || "") || !/^[a-f0-9]{64}$/.test(sha256 || ""))
    throw new Error("backup_github_identity_invalid");
  assert();
  const stage = path.dirname(archive),
    settings = policy.policy(),
    available = await policy.available(stage),
    reserved = await transfer.reservedBytes();
  if (![available, reserved].every(value => Number.isSafeInteger(value) && value >= 0))
    throw new AppError(409, "admin.backup_capacity");
  const maximum = Math.min(settings.maxExpandedBytes || Number.MAX_SAFE_INTEGER, available - reserved);
  if (maximum <= 0) throw new AppError(409, "admin.backup_capacity");
  const installed = await inventory(sourceRoot, { collect: true, maxEntries: settings.maxEntries, assert });
  if (!installed.files.has("package.json")) throw new Error("backup_github_installed_source_invalid");
  const work = await fs.mkdtemp(path.join(stage, ".normalize-"));
  const tree = path.join(work, "tree"),
    normalized = path.join(work, "source.tar.gz");
  let completed = false;
  try {
    await fs.mkdir(tree, { mode: 0o700 });
    const needed = 8 * 1024 ** 2 + (await transfer.reservedBytes());
    if (!Number.isSafeInteger(needed) || needed < 8 * 1024 ** 2) throw new AppError(409, "admin.backup_capacity");
    await policy.requireSpace(stage, needed);
    const matched = new Set();
    await transfer.extract(archive, tree, {
      kind: "github",
      expectedGitCommit,
      expectedCompressedSha256: sha256,
      maxBytes: maximum,
      maxEntries: settings.maxEntries,
      reserved: transfer.reservedBytes,
      assert,
      selectGitHubFile({ name, size, mode }) {
        const expected = installed.files.get(name);
        if (!expected) return false;
        if (expected.bytes !== size || expected.executable !== Boolean(mode & 0o111))
          throw new Error("backup_github_installed_source_mismatch");
        matched.add(name);
        return true;
      }
    });
    if (matched.size !== installed.files.size) throw new Error("backup_github_installed_source_mismatch");
    assert();
    await backup.archiveSourceDirectory(tree, normalized, assert);
    const normalizedSha256 = await backup.checksumFile(normalized, assert);
    const verified = await backup.verifyArchive(normalized, {
      kind: "source",
      extract: true,
      assert,
      expectedCompressedSha256: normalizedSha256
    });
    if (verified.sha256 !== installed.sha256) throw new Error("backup_github_installed_source_mismatch");
    assert();
    completed = true;
    return { archive: normalized, sha256: normalizedSha256, applicationVersion: verified.applicationVersion };
  } finally {
    // Keep only the verified compressed artifact until create() has copied it;
    // the resolver's private parent is removed by the caller in all cases.
    await fs.rm(completed ? tree : work, { recursive: true, force: true });
  }
}

module.exports = { normalize };
