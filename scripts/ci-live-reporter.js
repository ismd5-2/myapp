/** Forward a bounded, filtered test tail using short-lived GitHub OIDC, never SSH/root credentials. */
const fs = require("node:fs/promises");
const { spawn } = require("node:child_process");
const { clean, AUDIENCE } = require("../services/systemCiLive");
const { execFileSync } = require("node:child_process");
const phase = process.argv[2];
const commands = {
  checks: `set -o pipefail
(
  npm run release:check &&
  npm run test:integration &&
  chrome="$(command -v google-chrome || command -v chromium)" &&
  PASSKEY_BROWSER_BIN="$chrome" CHROME_PATH="$chrome" CHROMIUM_PATH="$chrome" npm run test:passkey-browser
) 2>&1 | tee check.log`,
  release: "set -o pipefail; npm run release:check 2>&1 | tee check.log",
  integration: "set -o pipefail; npm run test:integration 2>&1 | tee check.log",
  "browser-suite": "set -o pipefail; npm run test:passkey-browser 2>&1 | tee check.log",
  browser:
    'set -o pipefail; PUBLIC_SMOKE_ORIGIN="${PUBLIC_SMOKE_ORIGIN:?Production origin required}" PUBLIC_SMOKE_SHA="$(git rev-parse HEAD)" PASSKEY_BROWSER_BIN="$(command -v google-chrome || command -v chromium)" npm run release:browser-smoke 2>&1 | tee public-browser-smoke.log'
};
function filter(text, env = process.env) {
  const secrets = Object.entries(env)
    .filter(([k, v]) => /TOKEN|SECRET|PASSWORD|API_KEY/.test(k) && v?.length >= 8)
    .map(([, v]) => v);
  return clean(
    text
      .split("\n")
      .filter(line =>
        /^(?:# (?:Subtest:|tests |suites |pass |fail |skipped |duration_ms)|(?:not )?ok \d|\d+\.\.\d+|TAP version|\s+(?:duration_ms:|error:|failureType:)|PASS|FAIL|Checking|All |Release |Static )/.test(
          line
        )
      )
      .map(line => {
        for (const value of secrets) line = line.split(value).join("[REDACTED]");
        return line;
      })
      .join("\n")
  ).slice(-12000);
}
function liveEndpoint(origin, audience) {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.origin === origin &&
      audience === url.origin + "/api/system/ci-progress"
    );
  } catch {
    return false;
  }
}
async function main() {
  if (!commands[phase]) throw Error("invalid_phase");
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const progressPhase = phase === "browser" ? "browser" : "checks";
  const file = progressPhase === "checks" ? "check.log" : "public-browser-smoke.log";
  let token = "",
    expiry = 0,
    last = "",
    busy = false,
    warned = false;
  async function send(force = false) {
    if (busy || process.env.CI_LIVE_PRODUCTION !== "true") return;
    busy = true;
    try {
      if (!liveEndpoint(process.env.PUBLIC_SMOKE_ORIGIN, AUDIENCE)) throw Error("live_origin_unavailable");
      let raw = "";
      const handle = await fs.open(file, "r").catch(() => null);
      if (handle) {
        try {
          const size = (await handle.stat()).size;
          const buffer = Buffer.alloc(Math.min(size, 80000));
          const start = Math.max(0, size - buffer.length);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
          raw = buffer.subarray(0, bytesRead).toString();
          if (start) raw = raw.slice(raw.indexOf("\n") + 1);
        } finally {
          await handle.close();
        }
      }
      const text = filter(raw);
      if (!force && text === last) return;
      if (Date.now() >= expiry) {
        const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
        if (url.protocol !== "https:" || !url.hostname.endsWith(".actions.githubusercontent.com"))
          throw Error("oidc_url");
        url.searchParams.set("audience", AUDIENCE);
        const response = await fetch(url, {
          headers: { Authorization: "Bearer " + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
          redirect: "error",
          signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) throw Error("oidc_request");
        token = (await response.json()).value;
        if (typeof token !== "string" || token.length > 16384) throw Error("oidc_request");
        expiry = Date.now() + 120000;
      }
      const response = await fetch(AUDIENCE, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ sha, phase: progressPhase, sequence: Date.now(), text }),
        redirect: "error",
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw Error("progress_request");
      last = text;
    } catch {
      if (!warned) {
        console.log("::warning::Admin live test output unavailable; GitHub checks remain authoritative.");
        warned = true;
      }
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => send(), 3000);
  const childEnv = { ...process.env };
  delete childEnv.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete childEnv.ACTIONS_ID_TOKEN_REQUEST_URL;
  const child = spawn("bash", ["-c", commands[phase]], { stdio: "inherit", env: childEnv });
  const code = await new Promise(resolve => {
    child.on("error", () => resolve(1));
    child.on("exit", value => resolve(value ?? 1));
  });
  clearInterval(timer);
  while (busy) await new Promise(resolve => setTimeout(resolve, 50));
  await send(true);
  process.exitCode = code;
}
if (require.main === module)
  main().catch(() => {
    console.error("CI reporter failed");
    process.exitCode = 1;
  });
module.exports = { filter, liveEndpoint };
