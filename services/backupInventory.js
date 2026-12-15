"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const AppError = require("./appError");
const control = require("./backupControl");

function category(reason) {
  if (typeof reason !== "string") return "other";
  if (reason === "manual") return "manual";
  if (reason === "scheduled" || reason.startsWith("automation:")) return "scheduled";
  if (/^(before-aws-source-release|pre-version-rollback|pre-deploy|pre-update)$/.test(reason)) return "release";
  if (/^pre-(host-)?restore:/.test(reason)) return "recovery";
  if (/^(source-upload:|import)/.test(reason)) return "import";
  return "other";
}

function filters({ origin = "", sha = "", since = "", until = "" } = {}) {
  const day = value =>
    typeof value === "string" &&
    (!value ||
      (/^\d{4}-\d\d-\d\d$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value));
  if (
    !["", "manual", "scheduled", "release", "recovery", "import", "other"].includes(origin) ||
    typeof sha !== "string" ||
    (sha && !/^[a-f0-9]{4,40}$/i.test(sha)) ||
    !day(since) ||
    !day(until) ||
    (since && until && since > until)
  )
    throw new AppError(400, "errors.validation");
  return { origin, sha: sha.toLowerCase(), since, until };
}

async function metadata(directory, id) {
  const read = async name => {
    try {
      const file = path.join(directory, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 4 * 1024 ** 2) return {};
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  };
  const [info, manifest] = await Promise.all([read("backup.json"), read("recovery.json")]);
  const item = info.id && info.id !== id ? {} : info;
  const sha = manifest.backupId === id && manifest.application?.release?.releaseSha;
  return {
    ...item,
    id,
    releaseSha: typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha) ? sha : null,
    origin: category(item.reason)
  };
}

function matches(item, filter) {
  if (!filter) return true;
  const date = Date.parse(item.createdAt);
  const day = Number.isFinite(date) ? new Date(date).toISOString().slice(0, 10) : null;
  return (
    (!filter.since || (day && day >= filter.since)) &&
    (!filter.until || (day && day <= filter.until)) &&
    (!filter.sha || item.releaseSha?.startsWith(filter.sha)) &&
    (!filter.origin || filter.origin === item.origin)
  );
}

async function evidence(id) {
  const receipt = await control.verificationReceipt(id);
  if (!receipt?.result?.success) return null;
  const intact = await control.canReplaceArchivedBackup(id);
  return {
    checkedAt: receipt.checkedAt,
    intact,
    isolated: receipt.result.scope === "isolated-data-files-credentials",
    credentials: receipt.result.credentials?.status === "verified",
    recoveryReady: receipt.result.recoveryReady === true && intact
  };
}
module.exports = { filters, category, metadata, matches, evidence };
