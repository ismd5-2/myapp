"use strict";
const https = require("node:https");
const { randomBytes } = require("node:crypto");
const { validation, unwrap, wrap, hash, id } = require("../../zaloBot/common");
const { check } = validation("telegram");
const transport = require("../../egress/transport");
const { schema } = require("./catalog");
const { Record, scope, sessionKey, fresh } = require("./records");
const max = 50 * 1024 * 1024;
const chunk = 1024 * 1024;
function decode(s) {
  check(typeof s === "string" && s.length <= 1400000 && /^[A-Za-z0-9+/]+={0,2}$/.test(s), "invalid", 400);
  const b = Buffer.from(s, "base64");
  check(b.length > 0 && b.length <= chunk && b.toString("base64") === s, "invalid", 400);
  return b;
}
async function upload(req, bot, { part, ref, body, name }) {
  const actor = sessionKey(req),
    key = ref || id(),
    bytes = decode(body);
  const base = { ...scope(bot, "part"), actor, revision: key };
  if (part === 0) {
    check(!ref && /^[\w.-]{1,100}$/.test(name), "invalid", 400);
    check((await Record.countDocuments({ ...scope(bot, "part"), expires: fresh() })) < 120, "rateLimited", 429);
  } else check(ref && (await Record.exists({ ...base, part: part - 1, name, size: chunk, expires: fresh() })), "stale");
  await Record.create({
    ...base,
    _id: hash(bot._id, actor, key, part),
    part,
    name,
    size: bytes.length,
    payload: wrap(body),
    expires: new Date(Date.now() + 900000)
  });
  return { ref: key };
}
async function attachments(req, bot, refs, files, load = false) {
  check(Object.keys(files).length === refs.length && refs.length <= 20, "invalid", 400);
  const parts = [];
  let total = 0;
  for (const key of refs) {
    const ref = files[key];
    check(typeof ref === "string", "invalid", 400);
    const base = { ...scope(bot, "part"), actor: sessionKey(req), revision: ref, expires: fresh() };
    const rows = await Record.find(base).sort({ part: 1 }).limit(51).lean();
    check(rows.length && rows.every((r, i) => r.part === i && r.name === rows[0].name), "stale");
    const size = rows.reduce((n, r) => n + r.size, 0);
    total += size;
    check(total <= max, "invalid", 400);
    const part = { key, ref, name: rows[0].name, size, ids: rows.map(r => r._id) };
    if (load) {
      const buffers = [];
      for (const r of rows) {
        const record = await Record.findOne({ ...base, _id: r._id })
          .select("+payload")
          .lean();
        check(record, "stale");
        buffers.push(decode(unwrap(record.payload)));
      }
      part.buffers = buffers;
    }
    parts.push(part);
  }
  return parts;
}
function packet(params, files) {
  if (!files.length) return { body: Buffer.from(JSON.stringify(params)), type: "application/json" };
  const b = "qit" + randomBytes(20).toString("hex"),
    buffers = [];
  const add = s => buffers.push(Buffer.from(s));
  for (const [key, val] of Object.entries(params)) {
    const value = typeof val === "object" ? JSON.stringify(val) : String(val);
    add("--" + b + '\r\nContent-Disposition: form-data; name="' + key + '"\r\n\r\n' + value + "\r\n");
  }
  for (const f of files) {
    add(
      "--" +
        b +
        '\r\nContent-Disposition: form-data; name="' +
        f.key +
        '"; filename="' +
        f.name +
        '"\r\nContent-Type: application/octet-stream\r\n\r\n'
    );
    buffers.push(...f.buffers);
    add("\r\n");
  }
  add("--" + b + "--\r\n");
  return { type: "multipart/form-data; boundary=" + b, body: Buffer.concat(buffers) };
}
// The URL is never supplied by a browser, logged or returned as a diagnostic.
async function request(bot, method, params, guard, parts = []) {
  check(Object.hasOwn(schema.methods, method), "invalid", 400);
  const token = unwrap(bot.token);
  check(/^[1-9][0-9]{0,15}:[\w-]{6,256}$/.test(token), "badToken");
  const signal = AbortSignal.timeout(
    parts.length ? 90000 : method === "getUpdates" ? 27000 : method === "answerPreCheckoutQuery" ? 3500 : 15000
  );
  const { body, type } = packet(params, parts);
  let started = false;
  try {
    const agent = await transport.agent("telegram", true, signal);
    if (!(await guard())) return { error: "revoked" };
    signal.throwIfAborted();
    started = true;
    const res = await transport.fetchJSON(
      new URL("https://api.telegram.org/bot" + token + "/" + method),
      {
        method: "POST",
        signal,
        headers: { "content-type": type, "content-length": body.length },
        body
      },
      agent
    );
    const json = await res.json();
    if (res.ok && json.ok === true && json.result != null) return { result: json.result };
    if (json.ok === false && Number.isInteger(json.error_code)) {
      return {
        error: String(json.error_code),
        reason: String(json.description || "")
          .replaceAll(token, "•••")
          .replace(/[\w-]{4,}:[\w-]{6,}/g, "•••")
          .slice(0, 240),
        retryAfter: Number.isSafeInteger(json.parameters?.retry_after) ? json.parameters.retry_after : undefined
      };
    }
  } catch {
    if (!started) return { error: "network" };
  }
  return { error: "unknown" };
}
async function download(bot, fileId, guard) {
  const { result } = await request(bot, "getFile", { file_id: fileId }, guard);
  const path = result?.file_path,
    limit = 20 * 1024 * 1024;
  check(
    result?.file_id === fileId &&
      typeof path === "string" &&
      /^[\w./-]+$/.test(path) &&
      !path.includes("..") &&
      !path.startsWith("/") &&
      !(result.file_size > limit),
    "invalid",
    400
  );
  const signal = AbortSignal.timeout(45000);
  const agent = await transport.agent("telegram", true, signal);
  check(await guard(), "stale");
  try {
    return await new Promise((resolve, reject) => {
      const r = https.get(
        new URL("https://api.telegram.org/file/bot" + unwrap(bot.token) + "/" + path),
        { agent, signal },
        res => {
          if (res.statusCode !== 200) {
            res.destroy();
            return reject(new Error());
          }
          let size = 0;
          const chunks = [];
          res.on("data", b => {
            size += b.length;
            if (size > limit) res.destroy(new Error());
            else chunks.push(b);
          });
          res.once("error", reject);
          res.once("end", () => resolve(Buffer.concat(chunks)));
        }
      );
      r.once("error", reject);
    });
  } catch {
    check(false, "network", 502);
  }
}
module.exports = { upload, attachments, packet, request, download };
