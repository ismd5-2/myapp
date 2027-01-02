"use strict";
const cp = require("node:child_process");
const path = require("node:path");
const { createHmac, randomBytes } = require("node:crypto");
const { z } = require("zod");
const { id, ref, hash, equal } = require("../zaloBot/common");
const { numeric } = require("./config");
const AppError = require("../appError");

const issues = ["auth", "identity", "session", "network", "limited", "provider", "cookies", "rejected"];
const reply = z.union([
  z.strictObject({ issue: z.enum(issues) }),
  z.strictObject({ prompt: z.literal(true) }),
  z.strictObject({ valid: z.literal(true) }),
  z.strictObject({ account: z.string().refine(numeric), cookie: z.string().min(1).max(8192) })
]);
const pending = new Map();
const unavailable = () => new AppError(503, "mcp.fbIssue_worker");
const expired = () => new AppError(409, "mcp.fbChallengeExpired");
const invalid = () => new AppError(400, "mcp.fbLoginInvalid");
const username = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .regex(/^[^\s\p{Cc}]+$/u);
const password = z.string().min(1).max(1024);
const answer = z.discriminatedUnion("method", [
  z.strictObject({ challenge: ref, method: z.literal("cancel") }),
  z.strictObject({ challenge: ref, method: z.literal("otp"), code: z.string().regex(/^\d{6,8}$/) }),
  z.strictObject({ challenge: ref, method: z.literal("totp"), code: z.string().regex(/^[A-Z2-7]{16,128}$/) })
]);

function open() {
  const child = cp.spawn(
    "python3",
    ["-I", "-B", "-u", path.resolve(__dirname, "../../integrations/facebook/signin.py")],
    {
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
      stdio: ["ignore", "ignore", "ignore", "pipe"],
      cwd: "/"
    }
  );
  const socket = child.stdio[3];
  const key = randomBytes(32).toString("hex");
  let sequence = 0,
    timer,
    onClose;
  function close() {
    clearTimeout(timer);
    socket?.destroy();
    if (!child.killed && child.exitCode === null) child.kill("SIGKILL");
    onClose?.();
  }
  child.on("error", close);
  child.on("exit", () => {
    // Allow the final buffered frame to drain before closing.
    onClose?.();
  });
  socket?.on("error", close);
  function expire(ms, callback) {
    onClose = callback;
    clearTimeout(timer);
    timer = setTimeout(close, ms);
    timer.unref();
  }
  async function exchange(fields, signal) {
    if (!socket || socket.destroyed || signal?.aborted) throw unavailable();
    expire(55000);
    signal?.addEventListener("abort", close, { once: true });
    try {
      socket.write(JSON.stringify(sequence ? fields : { ...fields, key }) + "\n");
      let buffer = "";
      for await (const bytes of socket.iterator({ destroyOnReturn: false })) {
        buffer += bytes.toString("ascii");
        if (buffer.length > 16384) break;
        if (!buffer.includes("\n")) continue;
        if (buffer[64] !== " " || buffer.indexOf("\n") !== buffer.length - 1) break;
        const raw = buffer.slice(65, -1);
        const signature = createHmac("sha256", key)
          .update(++sequence + "." + raw)
          .digest("hex");
        if (!equal(signature, buffer.slice(0, 64))) break;
        return reply.parse(JSON.parse(raw));
      }
    } catch {
      // Never forward I/O errors, schema values or provider text.
    } finally {
      signal?.removeEventListener("abort", close);
    }
    throw unavailable();
  }
  return { exchange, expire, close };
}

async function check(account, cookie, signal) {
  const child = open();
  try {
    const result = await child.exchange({ account, cookie }, signal);
    if (result.valid) return null;
    return result.issue && !["cookies", "rejected"].includes(result.issue) ? result.issue : "worker";
  } finally {
    child.close();
  }
}

function failure(issue) {
  if (issue === "cookies") return new AppError(400, "mcp.fbE2eeCookies");
  if (issue === "rejected") return new AppError(400, "mcp.fbLoginRejected");
  return new AppError(400, "mcp.fbIssue_" + issue);
}

// Only a random, single-use prompt id leaves the server. The Python child waits
// for the second factor in memory, for this administrator and device only.
async function login({ owner, session, device, action, revision, slot, account, e2ee, values, options, signal }) {
  const binding = hash(owner, String(session), String(device), action, revision, slot);
  const old = pending.get(owner);
  let child, input, settings;
  if (values?.challenge !== undefined) {
    const parsed = answer.safeParse(values);
    if (!parsed.success) throw invalid();
    if (!old || old.binding !== binding || old.challenge !== values.challenge || Date.now() >= old.until)
      throw expired();
    pending.delete(owner);
    child = old.child;
    if (values.method === "cancel") {
      child.close();
      return { cancelled: true };
    }
    input = { code: parsed.data.code };
    settings = old.settings;
  } else {
    const parsed = z.strictObject({ ...options, username, password }).safeParse(values);
    if (!parsed.success) throw invalid();
    if (old) throw new AppError(409, "mcp.fbLoginBusy");
    const { username: user, password: pass, ...rest } = parsed.data;
    input = { username: user, password: pass, account, e2ee: e2ee ?? !!rest.e2ee };
    settings = rest;
    child = open();
  }
  const record = { child, binding, settings };
  pending.set(owner, record);
  const discard = () => {
    if (pending.get(owner) === record) pending.delete(owner);
  };
  let waiting = false;
  try {
    const result = await child.exchange(input, signal);
    if (result.prompt && input.username) {
      record.challenge = id();
      record.until = Date.now() + 90000;
      child.expire(90000, discard);
      waiting = true;
      return { challenge: record.challenge };
    }
    if (result.issue) throw failure(result.issue);
    if (!result.account || !result.cookie) throw unavailable();
    if (account && account !== result.account) throw failure("identity");
    return { values: { ...settings, account: result.account, session: result.cookie } };
  } finally {
    if (!waiting) {
      discard();
      child.close();
    }
  }
}

module.exports = { login, check, failure };
