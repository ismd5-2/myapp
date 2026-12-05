const readiness = require("../services/internalReadiness");

async function main() {
  const sha = process.argv[2];
  if (sha === undefined) console.log(JSON.stringify(await readiness.request()));
  else await readiness.assertReady(sha);
}

main().catch(() => {
  console.error("private_readiness_failed");
  process.exitCode = 1;
});
