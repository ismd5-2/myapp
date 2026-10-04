const fs = require("fs/promises");
const path = require("path");
const envFile = process.argv.find(arg => arg.startsWith("--env="))?.slice(6) || path.resolve(__dirname, "../.env");
try {
  process.loadEnvFile(envFile);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
require("../services/preflight")
  .run()
  .then(async report => {
    const output = JSON.stringify(report, null, 2) + "\n";
    const destination = process.argv.find(arg => arg.startsWith("--output="))?.slice(9);
    if (destination) await fs.writeFile(destination, output, { mode: 0o600 });
    if (process.argv.includes("--json")) process.stdout.write(output);
    else {
      for (const item of report.checks)
        process.stdout.write(`${item.status.toUpperCase()} ${item.name}: ${item.detail}\n`);
    }
    process.exitCode =
      report.status === "fail" || (process.argv.includes("--strict") && report.status === "warn") ? 1 : 0;
  })
  .catch(() => {
    process.stderr.write("Preflight could not complete. Check runtime and database configuration.\n");
    process.exitCode = 1;
  });
