"use strict";
/**
 * BK10: resolve application source from a GitHub repository reference.
 *
 * Accepts an owner/repo plus an optional ref (branch, tag, or commit SHA), or
 * a full repository URL. The resolver validates the reference against the same
 * repository-format contract used by production, downloads a bounded archive
 * into a staging directory, hashes its bytes and returns its location. A hash
 * calculated after download is not provenance and GitHub's archive format is
 * not necessarily the backup source format; callers must validate both before
 * using it. The resolver never executes source.
 */
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const AppError = require("./appError");

const REPO_FORMAT = new RegExp("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$");
const SHA_FORMAT = new RegExp("^[a-f0-9]{40}$");
const REF_FORMAT = new RegExp("^[A-Za-z0-9._/-]{1,200}$");

function parseReference(input) {
  if (!input || typeof input !== "string") throw new Error("invalid_source_reference");
  const trimmed = input.trim();
  // Full URL form: https://github.com/owner/repo(.git)?(/tree/ref)?
  const url = trimmed.match(
    /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})(?:\.git)?(?:\/tree\/([A-Za-z0-9._/-]{1,200}))?\/?$/
  );
  if (url) {
    if (!REPO_FORMAT.test(url[1] + "/" + url[2])) throw new Error("invalid_source_reference");
    let repo = url[2].replace(/\.git$/, "");
    return { owner: url[1], repo, ref: url[3] || "" };
  }
  // owner/repo[@ref] or owner/repo#ref form
  const at = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})(?:@([A-Za-z0-9._/-]{1,200}))?$/);
  if (at) {
    if (!REPO_FORMAT.test(at[1] + "/" + at[2])) throw new Error("invalid_source_reference");
    if (at[3] && !REF_FORMAT.test(at[3])) throw new Error("invalid_source_reference");
    return { owner: at[1], repo: at[2], ref: at[3] || "" };
  }
  throw new Error("invalid_source_reference");
}

function archiveUrl({ owner, repo, ref }) {
  // GitHub archive endpoint: returns a tarball of the ref (or default branch).
  const base = `https://codeload.github.com/${owner}/${repo}/tar.gz`;
  return ref ? `${base}/${encodeURIComponent(ref)}` : base;
}

async function fetchArchive(url, destination, root, timeout, assert) {
  const policy = require("./backupUploadPolicy");
  const transfer = require("./backupTransfer");
  const available = await policy.available(root);
  const reserved = await transfer.reservedBytes();
  if (![available, reserved].every(value => Number.isSafeInteger(value) && value >= 0))
    throw new AppError(409, "admin.backup_capacity");
  const limit = Math.min(policy.policy().maxUploadBytes || Number.MAX_SAFE_INTEGER, Math.max(0, available - reserved));
  if (limit < 1024) throw new AppError(409, "admin.backup_capacity");
  const signal = AbortSignal.timeout(timeout);
  let current = new URL(url);
  let response;
  for (let redirects = 0; ; redirects++) {
    assert();
    if (
      current.protocol !== "https:" ||
      !["codeload.github.com", "github.com"].includes(current.hostname) ||
      current.username ||
      current.password ||
      current.port ||
      current.hash
    )
      throw new Error("source_fetch_redirect_invalid");
    response = await fetch(current, {
      redirect: "manual",
      signal,
      headers: { "user-agent": "quangit-backup-source-resolver" }
    });
    try {
      assert();
    } catch (error) {
      await response.body?.cancel().catch(() => {});
      throw error;
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location || redirects >= 3) throw new Error("source_fetch_redirect_invalid");
    current = new URL(location, current);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("source_fetch_failed");
  }
  const length = response.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > limit)) {
    await response.body.cancel();
    throw new AppError(409, "admin.backup_capacity");
  }
  let output;
  try {
    output = await fs.open(destination, "wx", 0o600);
  } catch (error) {
    await response.body.cancel().catch(() => {});
    throw error;
  }
  let bytes = 0,
    checkedAt = -8 * 1024 ** 2;
  try {
    for await (const chunk of response.body) {
      assert();
      bytes += chunk.byteLength;
      if (!Number.isSafeInteger(bytes) || bytes > limit) throw new AppError(409, "admin.backup_capacity");
      if (bytes - checkedAt >= 8 * 1024 ** 2 || chunk.byteLength >= 8 * 1024 ** 2) {
        const needed = Math.max(8 * 1024 ** 2, chunk.byteLength) + (await transfer.reservedBytes());
        if (!Number.isSafeInteger(needed) || needed < 0) throw new AppError(409, "admin.backup_capacity");
        await policy.requireSpace(root, needed);
        checkedAt = bytes;
      }
      assert();
      await output.writeFile(chunk);
    }
    assert();
  } finally {
    await output.close();
  }
}

async function checksum(file, assert) {
  const handle = await fs.open(file, "r");
  try {
    const hash = crypto.createHash("sha256");
    const buffer = Buffer.alloc(1024 * 1024);
    for (;;) {
      assert();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    assert();
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

// Both HTTP reference operations hold this dedicated lease across download,
// normalization and capture. Only UUID-named stages created by this resolver
// are scavenged, so a killed request cannot fill the volume indefinitely.
async function withReferenceLease(root, work) {
  return require("./operationLock").run(
    "source-reference",
    async lease => {
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      const owned = /^\.source-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
      for (const entry of await fs.readdir(root, { withFileTypes: true })) {
        lease.assert();
        if (entry.isDirectory() && owned.test(entry.name))
          await fs.rm(path.join(root, entry.name), { recursive: true, force: true });
      }
      lease.assert();
      return work(lease);
    },
    { key: "backup-source-reference" }
  );
}

/**
 * Download and hash a source reference. The checksum is not provenance.
 * Returns { archive, sha256, reference, ref }.
 */
async function resolve({ reference, stagingRoot, expectedSha256 = null, timeout = 600000, assert = () => {} } = {}) {
  const parsed = parseReference(reference);
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600000) throw new Error("source_timeout_invalid");
  const root = stagingRoot || path.join(process.cwd(), "backups");
  assert();
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const stage = path.join(root, ".source-" + crypto.randomUUID());
  await fs.mkdir(stage, { mode: 0o700 });
  const archive = path.join(stage, "source.tar.gz");
  try {
    assert();
    await fetchArchive(archiveUrl(parsed), archive, root, timeout, assert);
    const digest = await checksum(archive, assert);
    if (expectedSha256 && digest !== expectedSha256) throw new Error("source_checksum_mismatch");
    // Basic archive sanity: must be a non-empty gzip/tar.
    const stat = await fs.stat(archive);
    if (stat.size < 1024) throw new Error("source_archive_invalid");
    assert();
    return { archive, sha256: digest, reference: parsed.owner + "/" + parsed.repo, ref: parsed.ref };
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { parseReference, archiveUrl, resolve, withReferenceLease, REPO_FORMAT, SHA_FORMAT };
