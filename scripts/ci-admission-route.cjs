"use strict";
const fs = require("node:fs");
const SHA = /^[a-f0-9]{40}$/;
const ID = /^[1-9][0-9]{0,15}$/;
const LABEL = "ismd5-admission-isolated";
// A lease is an operator reservation, not proof that the runner is still online.
// The default is hosted. A stale global boolean can never select an isolated job.
function selectBackend(env, now = Math.floor(Date.now() / 1000), role = "admission") {
  if (!["admission", "ui"].includes(role)) return "hosted";
  const label = role === "ui" ? "ismd5-ui-isolated" : LABEL;
  if (env.ISOLATED !== "true" || env.DR_READY !== "true") return "hosted";
  if (
    !SHA.test(env.EXPECTED_HEAD || "") ||
    !SHA.test(env.EXPECTED_BASE || "") ||
    !ID.test(env.PR_NUMBER || "") ||
    !ID.test(env.GITHUB_RUN_ID || "") ||
    !ID.test(env.GITHUB_RUN_ATTEMPT || "")
  )
    return "hosted";
  try {
    const lease = JSON.parse(env.ADMISSION_LEASE || "");
    if (
      !lease ||
      lease.schema !== 1 ||
      !Number.isSafeInteger(lease.repository_id) || lease.repository_id !== require("./ci-repository.cjs").repositoryContext().repositoryId ||
      lease.label !== label ||
      lease.pr !== env.PR_NUMBER ||
      lease.sha !== env.EXPECTED_HEAD ||
      lease.base_sha !== env.EXPECTED_BASE ||
      lease.run_id !== env.GITHUB_RUN_ID ||
      lease.attempt !== env.GITHUB_RUN_ATTEMPT ||
      !Number.isSafeInteger(lease.runner_id) ||
      lease.runner_id < 1 ||
      !Number.isSafeInteger(lease.issued_at) ||
      !Number.isSafeInteger(lease.expires_at) ||
      lease.issued_at > now ||
      lease.expires_at <= now ||
      lease.expires_at - lease.issued_at > 1800
    )
      return "hosted";
    return "isolated";
  } catch {
    return "hosted";
  }
}
if (require.main === module) {
  const backend = selectBackend(process.env, undefined, process.argv[2] || "admission");
  const runnerId = backend === "isolated" ? JSON.parse(process.env.ADMISSION_LEASE).runner_id : "";
  fs.appendFileSync(process.env.GITHUB_OUTPUT, "backend=" + backend + "\nrunner_id=" + runnerId + "\n");
  console.log("Admission backend: " + backend);
}
module.exports = { selectBackend };
