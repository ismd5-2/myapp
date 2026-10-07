#!/usr/bin/env node
"use strict";

const profiles = {
  guest: { description: "Guest traffic vào trang chủ", method: "GET", path: "/" },
  login: {
    description: "Login burst bằng tài khoản test",
    method: "POST",
    path: "/api/auth/login",
    required: ["LOAD_TEST_LOGIN_EMAIL", "LOAD_TEST_LOGIN_PASSWORD"],
    body: () => ({ email: process.env.LOAD_TEST_LOGIN_EMAIL, password: process.env.LOAD_TEST_LOGIN_PASSWORD })
  },
  webhook: {
    description: "Webhook burst qua endpoint test của admin",
    method: "POST",
    path: () => "/api/admin/core/webhooks/" + process.env.LOAD_TEST_WEBHOOK_ID + "/test",
    required: ["LOAD_TEST_ADMIN_TOKEN", "LOAD_TEST_WEBHOOK_ID"],
    auth: true,
    body: () => ({})
  },
  share: {
    description: "Addon/public-share traffic",
    method: "GET",
    path: () => process.env.LOAD_TEST_SHARE_PATH,
    required: ["LOAD_TEST_SHARE_PATH"]
  }
};

function arg(name, fallback) {
  const prefix = "--" + name + "=";
  const item = process.argv.find(value => value.startsWith(prefix));
  return item ? item.slice(prefix.length) : fallback;
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}
function printProfiles() {
  console.log("P4 load-test profiles:");
  for (const [name, profile] of Object.entries(profiles))
    console.log("  " + name.padEnd(8) + " " + profile.description);
  console.log("\nDry-run mặc định. Thêm --run để thực thi.");
  console.log("Ví dụ: npm run load:test -- guest --run --seconds=15 --concurrency=10");
}

async function main() {
  const name = process.argv[2];
  if (!name || !profiles[name]) {
    printProfiles();
    if (name) process.exitCode = 2;
    return;
  }
  const profile = profiles[name];
  const rawBase = String(process.env.LOAD_TEST_URL || "http://127.0.0.1:3000");
  const base = rawBase.endsWith("/") ? rawBase.slice(0, -1) : rawBase;
  const seconds = Math.max(1, Math.min(300, Number(arg("seconds", 15)) || 15));
  const concurrency = Math.max(1, Math.min(200, Number(arg("concurrency", 10)) || 10));
  const required = profile.required || [];
  const missing = required.filter(key => !process.env[key]);
  const path = typeof profile.path === "function" ? profile.path() : profile.path;

  console.log(
    JSON.stringify(
      {
        profile: name,
        description: profile.description,
        target: base + path,
        method: profile.method,
        seconds,
        concurrency,
        dryRun: !process.argv.includes("--run")
      },
      null,
      2
    )
  );
  if (!process.argv.includes("--run")) return;
  if (missing.length) throw new Error("Missing environment variables: " + missing.join(", "));
  const targetHost = new URL(base).hostname.toLowerCase();
  if (["quangit.pro", "www.quangit.pro"].includes(targetHost) && process.env.LOAD_TEST_ALLOW_PRODUCTION !== "1")
    throw new Error(
      "Production load test blocked. Set LOAD_TEST_ALLOW_PRODUCTION=1 only during an approved test window."
    );

  const endAt = Date.now() + seconds * 1000;
  const durations = [];
  let total = 0;
  let errors = 0;
  let bytes = 0;

  async function worker() {
    while (Date.now() < endAt) {
      const started = performance.now();
      try {
        const headers = { accept: "application/json,text/html;q=0.9,*/*;q=0.8" };
        const options = { method: profile.method, headers, redirect: "manual" };
        if (profile.auth) headers.authorization = "Bearer " + process.env.LOAD_TEST_ADMIN_TOKEN;
        if (profile.body) {
          headers["content-type"] = "application/json";
          options.body = JSON.stringify(profile.body());
        }
        const response = await fetch(base + path, options);
        const body = await response.arrayBuffer();
        bytes += body.byteLength;
        if (response.status >= 500 || response.status === 429) errors += 1;
      } catch {
        errors += 1;
      } finally {
        durations.push(performance.now() - started);
        total += 1;
      }
    }
  }

  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsedSeconds = (performance.now() - started) / 1000;
  durations.sort((a, b) => a - b);
  const result = {
    profile: name,
    total,
    errors,
    errorRatePct: total ? Math.round((errors / total) * 10000) / 100 : 0,
    requestsPerSecond: Math.round((total / elapsedSeconds) * 100) / 100,
    responseBytes: bytes,
    latencyMs: {
      p50: percentile(durations, 50),
      p95: percentile(durations, 95),
      p99: percentile(durations, 99),
      max: durations.length ? Math.round(durations.at(-1) * 10) / 10 : null
    }
  };
  console.log(JSON.stringify(result, null, 2));
  if (errors) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});
