#!/usr/bin/env node
const browserSmoke = require("../services/publicBrowserSmoke");

async function main() {
  const origin = process.env.PUBLIC_SMOKE_ORIGIN;
  if (!origin) throw new Error("PUBLIC_SMOKE_ORIGIN is required");
  const startedAt = Date.now();
  const result = await browserSmoke.run({
    origin,
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH
  });
  process.stdout.write(
    JSON.stringify(
      {
        status: "pass",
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
