"use strict";

const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { safeText } = require("../services/tasks/redaction");

function run(label, command, args) {
  const secrets = Object.entries(process.env)
    .filter(([key, value]) => /TOKEN|SECRET|PASSWORD|AUTHORIZATION|KEY|CREDENTIAL/i.test(key) && value.length >= 8)
    .map(([, value]) => value);
  const tap = [];
  const errors = [];
  let failedTests = 0;
  let spawnError = "";
  const redact = line => {
    for (const value of secrets) line = line.split(value).join("[REDACTED]");
    return safeText(line, 350);
  };
  const child = spawn(command, args, { stdio: ["inherit", "pipe", "pipe"] });
  for (const [stream, destination] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr]
  ]) {
    let failure = null;
    let multilineError = false;
    stream.pipe(destination, { end: false });
    createInterface({ input: stream, crlfDelay: Infinity }).on("line", line => {
      if (/^not ok \d+/.test(line)) {
        failedTests++;
        failure = tap.length < 3 ? [redact(line)] : null;
        multilineError = false;
        if (failure) tap.push(failure);
      } else if (/^(?:ok \d+|# Subtest:|\s+\.\.\.)/.test(line)) {
        failure = null;
      } else if (failure && failure.length < 5 && (multilineError || /^\s+(?:location|error|code):/.test(line))) {
        failure.push(redact(line));
        multilineError = /^\s+error:\s*[|>][-+]?\s*$/.test(line);
      } else if (
        /^\s+"(?:code|message)":/.test(line) ||
        /\b(?:error|failed|invalid|missing|fatal|not found|cannot|terminated|crashed|killed)\b/i.test(line)
      ) {
        errors.push(redact(line));
        if (errors.length > 4) errors.shift();
      }
    });
  }
  child.on("error", error => {
    spawnError = error.code || "spawn_failed";
  });
  child.on("close", (code, signal) => {
    if (code === 0) return;
    const output = (tap.length ? tap.flat() : errors).join("\n");
    const omitted = failedTests - tap.length;
    const summary = safeText(
      [
        `${label} (${spawnError || signal || `exit ${code}`})`,
        omitted > 0 && `${omitted} additional failed tests in the full job log.`
      ]
        .filter(Boolean)
        .join("\n"),
      250
    );
    const detail = [safeText(output, 900 - summary.length - 1), summary].filter(Boolean).join("\n");
    const escaped = detail.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    process.stdout.write(`\n::error title=CI checks failed::${escaped}\n`);
    process.exitCode = code || 1;
  });
}

const [label, command, ...args] = process.argv.slice(2);
if (!label || !command) throw Error("Expected a CI step label and command");
run(label, command, args);
