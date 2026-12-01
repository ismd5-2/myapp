#!/usr/bin/env node
"use strict";
const journals = require("../services/tasks/journal");
const journal = process.argv.includes("--supplemental") ? journals.supplemental : journals;
(async () => {
  const health = await journal.status();
  if (!health.ready) {
    process.stdout.write(
      JSON.stringify(
        {
          verified: false,
          health,
          limitation:
            "External mount location and restore isolation must be independently verified by the operator; this process cannot establish that trust boundary."
        },
        null,
        2
      ) + "\n"
    );
    process.exitCode = 2;
    return;
  }
  try {
    const result = await journal.read({ after: 0, limit: 1000 });
    process.stdout.write(
      JSON.stringify(
        {
          verified: true,
          health,
          verifiedRecords: result.items.length,
          nextOffset: result.nextOffset,
          bytes: result.bytes
        },
        null,
        2
      ) + "\n"
    );
  } catch (error) {
    process.stdout.write(
      JSON.stringify(
        {
          verified: false,
          health,
          error: String(error?.code || error?.message || "journal_verify_failed").slice(0, 120)
        },
        null,
        2
      ) + "\n"
    );
    process.exitCode = 1;
  }
})().catch(error => {
  process.stderr.write(String(error?.code || "journal_verify_failed") + "\n");
  process.exitCode = 1;
});
