"use strict";
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { z } = require("zod");
const AppError = require("../appError");
const { encrypt, decrypt } = require("../secretCrypto");
const id = () => randomBytes(18).toString("base64url");
const hash = (...data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const equal = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.length > 0 &&
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const ref = z.string().regex(/^[\w-]{24}$/);
const event = z.string().regex(/^[\w.-]{1,80}$/);
const alias = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{M}\d ()._-]+$/u);
const text = z
  .string()
  .min(1)
  .max(2000)
  .refine(
    value =>
      Boolean(value.trim()) &&
      value === value.normalize("NFC") &&
      !/[\p{Cc}\p{Cs}\p{Cf}]/u.test(value.replace(/\n|\u200d/g, ""))
  );
const sensitive =
  /(?:\botp\b|mã (?:xác thực|xác minh|đăng nhập)|mật khẩu|password|bearer\s|qit_|private key|(?:token|secret|api[-_ ]?key)\s*[:=]|\d{4,}:[\w-]{8,}|@(?:all|everyone)\b|@tất\s*cả|\/link\s|\/bind\s|(?:ghp_|gho_|github_pat_|sk-[a-z]|eyJ[\w-]{10,}\.)[\w-]+|(?:mã|ma)\s+(?:otp|xac thuc|bao mat|bảo mật)|(?:token|secret|api[-_ ]?key|session|cookie)\s*[:=]|(?:otp|passcode)\s*\d+)/iu;
const links = /(?::\/\/|www\.|(?:^|[\s/(])(?:[\w-]+\.)+[a-z]{2,}\b)/iu;
const message = text.refine(
  v => ![sensitive, links].some(test => test.test(v.normalize("NFKC").replace(/\u200d/g, "")))
);
function validation(channel) {
  function check(ok, key = "unavailable", status = 409) {
    if (!ok) throw new AppError(status, channel + "." + key);
  }
  function parse(schema, input) {
    const r = schema.safeParse(input);
    check(r.success, "invalid", 400);
    return r.data;
  }
  return { check, parse };
}
const { check, parse } = validation("zalo");
const wrap = value => encrypt(JSON.stringify(value));
const unwrap = value => JSON.parse(decrypt(value));
const day = 86400000;
const commands = ["status", "vps", "ci", "tasks", "deploy", "backup", "security", "stats", "errors", "help"];
const topics = ["ci", "deploy", "backup", "cron", "security", "capacity", "incident", "desk", "addon"];
const personal = ["login", "account", "commerce", "wallet", "system", "addons"];
const brand = () => {
  const name = String(globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5");
  return alias.safeParse(name).success ? name.trim() : "ISMD5";
};
module.exports = {
  brand,
  validation,
  z,
  id,
  hash,
  equal,
  ref,
  event,
  alias,
  text,
  message,
  sensitive,
  check,
  parse,
  wrap,
  unwrap,
  day,
  commands,
  topics,
  personal
};
