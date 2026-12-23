"use strict";

// Probe only the HTTP listener owned by this application. No URLs, credentials
// or file ids can be supplied by a caller of the administration API.
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { SESSION_COOKIE, LEGACY_SESSION_COOKIE } = require("../middleware/token");
const FILES = "/api/addons/file-manager/files";
const ID = /^[a-f0-9]{24}$/;
const RUN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
class Failure extends Error {}
function check(ok, code = "INVALID_RESPONSE") {
  if (!ok) throw new Failure(code);
}
function mode() {
  return process.env.NODE_ENV === "test" && process.env.JOURNEY_TEST_PASSWORD ? "test" : "read";
}

async function account() {
  const db = require("mongoose").connection;
  check(
    process.env.NODE_ENV === "test" &&
      db.name === "app_journey_test" &&
      ["127.0.0.1", "localhost"].includes(db.host) &&
      /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/app_journey_test$/.test(process.env.MONGO_URI || ""),
    "TEST_DATABASE"
  );
  const fixture = await require("../models/User")
    .findOne({
      username: "journey_probe",
      email: "journey_probe@example.invalid",
      role: "user"
    })
    .select("_id")
    .lean();
  check(fixture, "TEST_ACCOUNT");
  return String(fixture._id);
}

async function body(response, max) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body || []) {
    length += chunk.byteLength;
    check(length <= max, "RESPONSE_LIMIT");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function client(port, signal) {
  const jar = new Map();
  async function request(path, { method = "GET", data, headers = {}, kind = "json", cleanup = false } = {}) {
    check(Number.isInteger(port) && port > 0 && port <= 65535, "LISTENER");
    const timeout = AbortSignal.timeout(cleanup ? 2000 : 5000);
    const res = await fetch("http://127.0.0.1:" + port + path, {
      redirect: "manual",
      method,
      signal: signal && !cleanup ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        "user-agent": "JourneyMonitorBot/1.0",
        ...(jar.size ? { cookie: Array.from(jar, ([key, value]) => key + "=" + value).join("; ") } : {}),
        ...(jar.has("csrf_token") ? { "x-csrf-token": jar.get("csrf_token") } : {}),
        ...headers
      },
      body: data
    });
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(";")[0],
        i = pair.indexOf("="),
        key = pair.slice(0, i);
      if ([SESSION_COOKIE, LEGACY_SESSION_COOKIE, "csrf_token"].includes(key)) jar.set(key, pair.slice(i + 1));
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Failure("HTTP_" + res.status);
    }
    const bytes = await body(res, kind === "html" ? 2 * 1024 * 1024 : kind === "file" ? 8192 : 256 * 1024);
    if (kind === "file") return bytes;
    if (kind === "html") {
      check(res.headers.get("content-type")?.includes("text/html") && /<html[\s>]/i.test(bytes.toString()));
      return;
    }
    let json;
    try {
      json = JSON.parse(bytes.toString());
    } catch {
      throw new Failure("INVALID_RESPONSE");
    }
    check(json && json.success !== false);
    return json;
  }
  return { request, authenticated: () => Boolean(jar.get(SESSION_COOKIE) || jar.get(LEGACY_SESSION_COOKIE)) };
}

const fileName = run => "journey-" + run + ".txt";
const payload = run => Buffer.from("journey " + run + "\n", "utf8");
function belongs(item, owner, run) {
  return (
    item?.owner === owner &&
    item.kind === "file" &&
    item.folder === "" &&
    item.name === fileName(run) &&
    ID.test(item._id) &&
    item.uploadKey === run &&
    item.bytes === payload(run).length
  );
}
async function remove(request, owner, run, id) {
  check(RUN.test(run), "CLEANUP_UNSAFE");
  const { data } = await request(FILES + "?q=" + fileName(run), { cleanup: true });
  check(Array.isArray(data?.items), "CLEANUP_UNSAFE");
  const found = data.items.filter(item => item.name === fileName(run));
  if (!found.length) {
    check(data.total === 0, "CLEANUP_UNSAFE");
    return false;
  }
  check(found.length === 1 && belongs(found[0], owner, run) && (!id || found[0]._id === id), "CLEANUP_UNSAFE");
  const removed = await request(FILES + "/" + found[0]._id, { method: "DELETE", cleanup: true });
  check(removed.data?.deleted === true, "CLEANUP_FAILED");
  return true;
}

async function probe({ port, signal, pending, mark }) {
  const scope = mode();
  const { request, authenticated } = client(port, signal);
  const steps = [];
  const id = randomUUID();
  let owner,
    uploaded,
    attempted = false;
  async function step(name, execute) {
    const before = performance.now();
    let code = null;
    try {
      await execute();
    } catch (error) {
      code =
        error instanceof Failure
          ? error.message
          : error?.name === "TimeoutError"
            ? "TIMEOUT"
            : error?.name === "AbortError"
              ? "STOPPED"
              : error instanceof TypeError
                ? "NETWORK"
                : "INTERNAL";
    }
    steps.push({ name, ms: Math.round(performance.now() - before), code });
    return !code;
  }
  function sameUser(result) {
    const user = result?.data?.user;
    check(authenticated() && String(user?._id || user?.id) === owner && user?.role === "user", "TEST_IDENTITY");
  }
  async function run() {
    if (scope === "test") {
      if (
        !(await step("login", async () => {
          owner = await account();
          await request("/api/system/csrf-token");
          sameUser(
            await request("/api/auth/login", {
              method: "POST",
              headers: { "content-type": "application/json" },
              data: JSON.stringify({
                identifier: "journey_probe",
                password: process.env.JOURNEY_TEST_PASSWORD
              })
            })
          );
        }))
      )
        return;
      if (
        pending &&
        !(await step("retryCleanup", async () => {
          await remove(request, owner, pending);
          await mark(null);
        }))
      )
        return;
    }
    if (!(await step("page", () => request(scope === "test" ? "/profile" : "/auth/login", { kind: "html" })))) return;
    if (scope === "read") {
      await step("api", async () => {
        const health = await request("/api/system/health");
        check(health.status === "ok", "UNHEALTHY");
      });
      return;
    }
    if (!(await step("api", async () => sameUser(await request("/api/auth/me"))))) return;
    if (
      !(await step("upload", async () => {
        await mark(id);
        attempted = true;
        const { data } = await request(FILES + "/upload", {
          method: "POST",
          headers: {
            "content-type": "application/octet-stream",
            "x-file-name": fileName(id),
            "x-upload-id": id
          },
          data: payload(id)
        });
        check(belongs(data, owner, id), "UPLOAD_METADATA");
        uploaded = data._id;
      }))
    )
      return;
    let file;
    if (
      !(await step("download", async () => {
        file = await request(FILES + "/" + uploaded + "/download", { kind: "file" });
      }))
    )
      return;
    await step("verify", () => check(file.equals(payload(id)), "CONTENT_MISMATCH"));
  }
  try {
    await run();
  } finally {
    if (attempted)
      await step("cleanup", async () => {
        // A disconnect can precede the server commit. Keep the marker if
        // neither the upload response nor a matching file has arrived.
        const removed = await remove(request, owner, id, uploaded);
        check(removed || uploaded, "CLEANUP_PENDING");
        await mark(null);
      });
    if (scope === "test" && authenticated())
      await step("logout", () => request("/api/auth/logout", { method: "POST", cleanup: true }));
  }
  return { id, steps, failed: steps.find(x => x.code)?.name || null };
}
module.exports = { probe, mode };
