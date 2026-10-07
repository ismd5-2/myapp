#!/usr/bin/env node
const mongoose = require("mongoose");
const config = require("../services/config");
const smoke = require("../services/releaseSmoke");

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

async function main() {
  const command = process.argv[2] || "status";
  await mongoose.connect(process.env.MONGO_URI);
  await config.load();

  if (command === "status") {
    process.stdout.write(JSON.stringify(await smoke.snapshot(), null, 2) + "\n");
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
  .catch(error => {
    process.stderr.write("Release smoke failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
