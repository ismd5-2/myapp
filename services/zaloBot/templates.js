"use strict";
const { brand } = require("./common");
const Task = require("../../models/SystemTask");
const access = require("../tasks/access");
const permissions = require("../adminPermissions");
const { check, hash } = require("./common");
const names = ["ci_result_v1", "deploy_result_v1"];
const terminal = new Set([
  "success",
  "failed",
  "rolled_back",
  "timed_out",
  "cancelled",
  "partial_success",
  "interrupted"
]);
const labels = {
  success: "thành công",
  failed: "thất bại",
  rolled_back: "đã quay lui",
  timed_out: "quá thời gian",
  cancelled: "đã hủy",
  partial_success: "thành công một phần",
  interrupted: "gián đoạn"
};
function classify(row) {
  if (row.sourceNamespace === "github-actions")
    return row.metadata?.workflow === ".github/workflows/deploy.yml" ? "deploy" : "ci";
  if (/^update\.deploy\./.test(row.kind)) return "deploy";
  if (row.category === "backup") return "backup";
  if (row.kind?.startsWith("cron.")) return "cron";
  return null;
}
function project(user, row, lang) {
  const topic = row && classify(row);
  check(
    topic &&
      terminal.has(row.status) &&
      row.isTerminal &&
      !row.stale &&
      !row.archivedAt &&
      !row.erasedAt &&
      !row.deletedAt &&
      !row._trash &&
      access.canReadTask(user, row)
  );
  const meta = row.metadata || {};
  const run = Number.isSafeInteger(meta.runId) ? meta.runId : null;
  const attempt = meta.runAttempt || row.attempt || 1;
  const title = { ci: "CI", deploy: "Deploy Production", backup: lang === "vi" ? "Sao lưu" : "Backup", cron: "Cron" }[
    topic
  ];
  const code = run ? " #" + run + " · " + attempt : "";
  const text = brand() + " · " + title + code + " · " + (lang === "vi" ? labels[row.status] : row.status);
  return {
    topic,
    text,
    shared: hash(topic, meta.repositoryId, run || String(row._id), attempt, row.status),
    taskId: String(row._id)
  };
}
async function render(user, bot, template, runId) {
  const repository = await require("../githubRepository").current();
  check(repository?.repositoryId && permissions.can(user, "updates.read"));
  const row = await Task.findOne({
    sourceNamespace: "github-actions",
    kind: "github.workflow.run",
    "metadata.repositoryId": repository.repositoryId,
    "metadata.runId": Number(runId)
  })
    .sort({ "metadata.runAttempt": -1 })
    .maxTimeMS(700)
    .lean();
  const value = project(user, row, bot.language);
  check(value.topic === (template === names[1] ? "deploy" : "ci"));
  return value;
}
module.exports = { names, render, project, classify };
