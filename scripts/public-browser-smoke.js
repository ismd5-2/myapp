#!/usr/bin/env node
const browserSmoke = require("../services/publicBrowserSmoke");
const app = require("../package.json");
const { requestJson } = require("../services/authHttp");

async function main() {
  const origin = process.env.PUBLIC_SMOKE_ORIGIN;
  if (!origin) throw new Error("PUBLIC_SMOKE_ORIGIN is required");
  const sha = process.env.PUBLIC_SMOKE_SHA;
  if (!/^[a-f0-9]{40}$/.test(String(sha || ""))) throw new Error("PUBLIC_SMOKE_SHA is required");
  async function checkIdentity() {
    const { data } = await requestJson(new URL("/api/system/ready", origin), { cache: "no-store" });
    if (
      !data.ready ||
      data.release?.releaseSha !== sha ||
      data.release?.coreVersion !== app.version ||
      data.release?.environment !== "production"
    )
      throw new Error("public_smoke_release_mismatch");
  }
  await checkIdentity();
  const startedAt = Date.now();
  const result = await browserSmoke.run({
    origin,
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH
  });
  await checkIdentity();
  process.stdout.write(
    JSON.stringify(
      {
        status: "pass",
        releaseSha: sha,
        coreVersion: app.version,
        durationMs: Date.now() - startedAt,
        origin: result.origin,
        expected: result.expected,
        checks: result.checks
      },
      null,
      2
    ) + "\n"
  );
}

main().catch(error => {
  process.stderr.write(
    JSON.stringify(
      {
        status: "fail",
        code: String(error?.code || ""),
        message: String(error?.message || error)
      },
      null,
      2
    ) + "\n"
  );
  process.exitCode = 1;
});
