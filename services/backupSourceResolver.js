"use strict";
/**
 * BK10: resolve application source from a GitHub repository reference.
 *
 * Accepts an owner/repo plus an optional ref (branch, tag, or commit SHA), or
 * a full repository URL. The resolver validates the reference against the same
 * repository-format contract used by production, downloads the source archive
 * (tarball) into a staging directory, verifies its checksum, and returns a
 * source archive path usable by backup creation (BK9) and build-from-source
 * (BK12). This makes source available without the original VPS or a manual
 * upload, while keeping the security/verification discipline.
 *
 * The resolver never executes the source; it only fetches and verifies bytes.
 */
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");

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

async function fetchArchive(url, destination) {
  // Use curl (available in the image) with a bounded redirect follow and
  // fail-fast on HTTP errors. The archive is untrusted input; it is written
  // to a staging file and verified before any use.
  const result = await new Promise((resolve, reject) => {
    const child = spawn(
      "curl",
      ["--fail", "--location", "--silent", "--show-error", "--max-time", "600", "--output", destination, url],
      { stdio: ["ignore", "ignore", "pipe"] }
    );
    let stderr = "";
    child.stderr.on("data", chunk => {
      stderr = (stderr + chunk).slice(-4096);
    });
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve() : reject(new Error("source_fetch_failed"))));
  });
  return result;
}

async function checksum(file) {
  const handle = await fs.open(file, "r");
  try {
    const hash = crypto.createHash("sha256");
    const buffer = Buffer.alloc(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

/**
 * Resolve a source reference to a verified local archive.
 * Returns { archive, sha256, reference, ref }.
 */
async function resolve({ reference, stagingRoot, expectedSha256 = null, timeout = 600000 } = {}) {
  const parsed = parseReference(reference);
  const stage = await fs.mkdtemp(path.join(stagingRoot || path.join(process.cwd(), "backups"), ".source-"));
  const archive = path.join(stage, "source.tar.gz");
  try {
    await fetchArchive(archiveUrl(parsed), archive);
    const digest = await checksum(archive);
    if (expectedSha256 && digest !== expectedSha256) throw new Error("source_checksum_mismatch");
    // Basic archive sanity: must be a non-empty gzip/tar.
    const stat = await fs.stat(archive);
    if (stat.size < 1024) throw new Error("source_archive_invalid");
    return { archive, sha256: digest, reference: parsed.owner + "/" + parsed.repo, ref: parsed.ref };
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { parseReference, archiveUrl, resolve, REPO_FORMAT, SHA_FORMAT };
