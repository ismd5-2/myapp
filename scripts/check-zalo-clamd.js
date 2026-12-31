"use strict";
// Run as the application user in each HTTP and delivery container. Only send
// synthetic bytes to the configured local scanner. Never log its raw replies.
const { scan } = require("../services/zaloBot/assets");
const { maxBytes } = require("../services/mcp/attachmentLimits");

async function checkScanner() {
  await scan(null);
  await scan(Buffer.alloc(maxBytes, 65));
  console.log("PASS: Zalo clamd PING and INSTREAM " + maxBytes + " bytes");
}

checkScanner().catch(err => {
  console.error(err.diagnosticCode === "scanner_not_configured" ? "scanner_not_configured" : "scanner_check_failed");
  process.exitCode = 1;
});
