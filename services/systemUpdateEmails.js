const Receipt = require("../models/UpdateEmailReceipt");
const alerts = require("./systemAlerts");
const config = require("./config");
const email = require("./email");
const templates = require("./emailTemplates");
const identity = require("./releaseIdentity");
const logger = require("./logger");
const updates = require("./systemUpdates");
const operationLock = require("./operationLock");
const { REPO_ID } = require("./ciEconomy");

const INTERVAL = 60_000;
const DEPLOY_LOOKBACK = 24 * 60 * 60 * 1000;
const shaPattern = /^[a-f0-9]{40}$/;
const repoPattern = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;
let timer;
let pending;

function availableNotice(candidate) {
  const baselineSha = candidate?.release?.runtime?.deployedSha || candidate?.current?.sha;
  if (
    candidate?.updateAvailable !== true ||
    candidate.release?.state !== "UPDATE_AVAILABLE" ||
    candidate.release.remoteSha !== candidate.latest?.sha ||
    !shaPattern.test(candidate.latest?.sha || "") ||
    !shaPattern.test(baselineSha || "") ||
    baselineSha === candidate.latest.sha
  )
    return null;

  const { sha, version } = candidate.latest;
  return {
    kind: "update_available",
    key: sha,
    sha,
    version,
    baselineSha,
    changeSummary: candidate.changeSummary,
    time: candidate.checkedAt,
    link: require("./emailLayout").baseUrl() + "/admin?tab=updates"
  };
}

function deployedNotices(production, release, now) {
  if (
    production?.error ||
    production?.transportError ||
    !repoPattern.test(production?.repository || "") ||
    !Array.isArray(production?.runs)
  )
    return [];

  return production.runs
    .filter(run => {
      const finished = Date.parse(run.updatedAt);
      return (
        run.status === "completed" &&
        run.conclusion === "success" &&
        run.outcome === "deployed" &&
        run.repositoryId === REPO_ID &&
        run.repository === production.repository &&
        Number.isSafeInteger(run.runId) &&
        run.runId > 0 &&
        Number.isSafeInteger(run.attempt) &&
        run.attempt > 0 &&
        shaPattern.test(run.sha || "") &&
        finished >= now - DEPLOY_LOOKBACK &&
        finished <= now
      );
    })
    .sort((a, b) => a.runId - b.runId || a.attempt - b.attempt)
    .map(run => ({
      kind: "update_deployed",
      key: run.runId + ":" + run.attempt,
      sha: run.sha,
      version: run.sha === release.releaseSha ? release.coreVersion : "",
      baselineSha: run.host?.baselineSha,
      time: run.updatedAt,
      link: "https://github.com/" + run.repository + "/actions/runs/" + run.runId + "/attempts/" + run.attempt
    }));
}

function alertRecipient() {
  const { enabled, recipient } = alerts.settings();
  if (!enabled || !recipient) return "";
  const smtp = email.smtpSettings();
  return smtp.host && smtp.from ? recipient : "";
}

async function queue(notice, assert) {
  const id = "system-update:" + REPO_ID + ":" + notice.kind + ":" + notice.key;
  if (await Receipt.exists({ _id: id })) return;
  const recipient = alertRecipient();
  if (!recipient) return;
  const version =
    typeof notice.version === "string" && /^[0-9A-Za-z.+-]{1,64}$/.test(notice.version) ? notice.version : "";
  const english = config.get("site_language", "vi") === "en";
  const label = english ? "Version" : "Phiên bản";
  let summary = notice.changeSummary;
  if (!summary && notice.kind === "update_deployed" && shaPattern.test(notice.baselineSha || "")) {
    try {
      summary = await updates.run("update-notes " + notice.baselineSha + " " + notice.sha);
    } catch (error) {
      logger.debug("system_updates.email_notes_unavailable", { error, sha: notice.sha });
    }
  }
  const matched = summary?.baselineSha === notice.baselineSha && summary?.targetSha === notice.sha;
  const items =
    matched && Array.isArray(summary.items)
      ? summary.items.filter(item => typeof item === "string" && item.trim()).slice(0, 12)
      : [];
  const summaryLabel = english ? "Changes since the previous version" : "Thay đổi so với bản trước";
  const range =
    matched && summary.fromVersion && summary.toVersion ? summary.fromVersion + " → " + summary.toVersion : "";
  const notes = items.length
    ? items.map(item => "• " + item.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 601)).join("\n")
    : english
      ? "Change details are unavailable. Open Update Management for more information."
      : "Chưa có thông tin thay đổi. Mở Quản lý cập nhật để xem thêm.";
  const time = Date.parse(notice.time);
  assert();
  await templates.send(
    notice.kind,
    recipient,
    {
      message: [
        version && label + ": " + version,
        "Git SHA: " + notice.sha,
        shaPattern.test(notice.baselineSha || "") &&
          (english ? "Previous Git SHA: " : "Git SHA bản trước: ") + notice.baselineSha,
        "",
        summaryLabel + (range ? " (" + range + ")" : "") + ":",
        notes,
        matched && summary.truncated
          ? english
            ? "Open Update Management to review more changes."
            : "Mở Quản lý cập nhật để xem thêm thay đổi."
          : ""
      ]
        .filter(value => value !== false && value !== undefined)
        .join("\n"),
      time: new Date(Number.isFinite(time) ? time : Date.now()).toISOString(),
      link: notice.link
    },
    { queued: true, requestKey: id }
  );
  await Receipt.updateOne({ _id: id }, { $setOnInsert: { queuedAt: new Date() } }, { upsert: true });
}

async function observe({ assert }) {
  const [candidate, production] = await Promise.allSettled([
    updates.run("update-email-status"),
    updates.readProduction()
  ]);
  const available = candidate.status === "fulfilled" && availableNotice(candidate.value);
  const deployed =
    production.status === "fulfilled" ? deployedNotices(production.value, identity.current(), Date.now()) : [];
  if (candidate.status === "rejected")
    logger.debug("system_updates.email_candidate_unavailable", { error: candidate.reason });
  for (const notice of [...(available ? [available] : []), ...deployed]) {
    try {
      await queue(notice, assert);
    } catch (error) {
      logger.warn("system_updates.email_queue_failed", { error, kind: notice.kind, sha: notice.sha });
    }
  }
}

function check() {
  if (pending) return pending;
  if (process.env.NODE_ENV !== "production" || !alertRecipient()) return Promise.resolve();

  pending = (async () => {
    if (!(await updates.available())) return;
    await operationLock.run("system-update-email", observe, { key: "system-update-email" });
  })()
    .catch(error => {
      if (error.code !== "operation_lock_busy") logger.warn("system_updates.email_observation_failed", { error });
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

function start() {
  if (timer) return;
  timer = setInterval(check, INTERVAL);
  timer.unref();
  void check();
}

function stop() {
  clearInterval(timer);
  timer = null;
  return pending;
}

module.exports = { check, start, stop };
