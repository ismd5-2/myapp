#!/usr/bin/env node
const mongoose = require("mongoose");
const config = require("../services/config");
const smoke = require("../services/releaseSmoke");
const identity = require("../services/releaseIdentity");
const cache = require("../services/cache");
const realtimeCluster = require("../services/realtimeCluster");
const { requestJson } = require("../services/authHttp");

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

async function main() {
  const command = process.argv[2] || "status";
  if (command === "identity") {
    process.stdout.write(JSON.stringify(identity.current()) + "\n");
    return;
  }
  await mongoose.connect(process.env.MONGO_URI);
  await config.load();

  if (command === "status") {
    process.stdout.write(JSON.stringify(await smoke.snapshot(), null, 2) + "\n");
    return;
  }

  if (command === "deploy-check") {
    identity.assertExpected(arg("--sha"));
    const { data } = await requestJson("http://127.0.0.1:3000/api/system/ready");
    if (!data.ready || data.release?.releaseSha !== identity.current().releaseSha)
      throw new Error("release_readiness_mismatch");
    const result = await smoke.runRequired();
    process.stdout.write(
      JSON.stringify({ ...result, state: result.status === "pass" ? "awaiting_browser" : "failed" }) + "\n"
    );
    if (result.status !== "pass") {
      await smoke.gate();
      process.exitCode = 1;
    }
    return;
  }
  if (command === "gate") {
    identity.assertExpected(arg("--sha"));
    const result = await smoke.gate();
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    if (!result.ready) process.exitCode = 1;
    return;
  }
  if (command === "record-verified-run") {
    identity.assertExpected(arg("--sha"));
    const runId = arg("--run-id");
    const attempt = arg("--attempt");
    const status = arg("--status");
    if (!/^[1-9][0-9]*$/.test(runId) || !/^[1-9][0-9]*$/.test(attempt) || !["pass", "fail"].includes(status))
      throw new Error("invalid_workflow_evidence");
    const evidenceCompletedAt = arg("--completed-at");
    if (!evidenceCompletedAt) throw new Error("workflow_completion_time_required");
    const details = {
      workflowRunId: runId,
      attempt: Number(attempt),
      verified: true,
      scope: "release regression; OAuth browser doubles are not live user login"
    };
    await smoke.recordBrowserCi({ status, releaseSha: arg("--sha"), details, evidenceCompletedAt });
    await smoke.recordBrowserPublic({ status, releaseSha: arg("--sha"), details, evidenceCompletedAt });
    const result = await smoke.gate();
    process.stdout.write(JSON.stringify({ release: result.release, ready: result.ready, state: result.state }) + "\n");
    if (!result.ready) process.exitCode = 1;
    return;
  }

  if (command === "providers") {
    const result = await smoke.runRequired();
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    if (result.status !== "pass") process.exitCode = 1;
    return;
  }

  if (command === "record-browser-public" || command === "record-browser-ci") {
    const status = arg("--status");
    const releaseSha = arg("--sha");
    const runId = arg("--run-id");
    const details =
      command === "record-browser-public"
        ? {
            matrix: ["production", "desktop", "mobile", "vi", "en", "captcha"],
            workflowRunId: runId || null
          }
        : {
            matrix: ["desktop", "mobile", "auth", "admin", "theme", "i18n"],
            workflowRunId: runId || null
          };
    const item =
      command === "record-browser-public"
        ? await smoke.recordBrowserPublic({ status, releaseSha, details })
        : await smoke.recordBrowserCi({ status, releaseSha, details });
    process.stdout.write(
      JSON.stringify(
        {
          provider: item.provider,
          status: item.status,
          coreVersion: item.coreVersion,
          releaseSha: item.releaseSha,
          completedAt: item.completedAt
        },
        null,
        2
      ) + "\n"
    );
    return;
  }

  throw new Error("Unknown command");
}

main()
  .catch(async error => {
    if (mongoose.connection.readyState === 1) {
      await require("../services/incidents")
        .capture({
          level: "error",
          message: "Release verification failed",
          path: "/release/" + (identity.current().releaseSha || "unknown"),
          error: smoke.safeError(error)
        })
        .catch(() => {});
    }
    process.stderr.write("Release smoke failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    // Failed gates publish incidents through Redis even without a Socket.IO server.
    await Promise.allSettled([cache.stop(), realtimeCluster.stop()]);
    await mongoose.disconnect().catch(() => {});
  });
