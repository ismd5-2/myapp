"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const services = new Set(["app", "vps-manager", "mongodb", "redis"]);
const help = "Usage: node scripts/local-ops.js status | ready [EXPECTED_SHA] | logs SERVICE [LINES]";
const project = path.resolve(process.env.QUANGIT_COMPOSE_DIR || process.cwd());
const composeFile = process.env.QUANGIT_COMPOSE_FILE;
const selection = composeFile ? ["--file", path.resolve(project, composeFile)] : [];

function compose(args) {
  const result = spawnSync("docker", ["compose", "--project-directory", project, ...selection, ...args], {
    cwd: project,
    stdio: "inherit",
    timeout: 30_000
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

const readiness = `
(async () => {
  const response = await fetch("http://127.0.0.1:3000/api/system/ready", { signal: AbortSignal.timeout(5000) });
  const body = await response.json();
  const data = body.data ?? body;
  const expectedSha = process.argv[1] || "";
  const releaseSha = data?.release?.releaseSha || null;
  const matches = !expectedSha || releaseSha === expectedSha;
  const ready = response.ok && data?.ready === true;
  console.log(JSON.stringify({ ready, releaseSha, matches }));
  if (!ready || !matches) process.exitCode = 1;
})().catch(() => {
  console.error("Readiness endpoint unavailable");
  process.exitCode = 1;
});
`;

function main([command, ...args]) {
  if (command === "status" && args.length === 0) {
    compose(["ps", "--all"]);
    return;
  }
  if (command === "ready" && (args.length === 0 || (args.length === 1 && /^[a-f0-9]{40}$/.test(args[0])))) {
    compose(["exec", "-T", "app", "node", "-e", readiness, args[0] || ""]);
    return;
  }
  const lines = args[1] === undefined ? 80 : Number(args[1]);
  if (
    command === "logs" &&
    args.length <= 2 &&
    services.has(args[0]) &&
    Number.isInteger(lines) &&
    lines >= 1 &&
    lines <= 250
  ) {
    compose(["logs", "--no-color", "--tail", String(lines), args[0]]);
    return;
  }
  throw new Error(help);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
