const { createHash } = require("node:crypto");
const { domainToASCII } = require("node:url");
const { isIP } = require("node:net");
const AppError = require("./appError");

const types = ["A", "AAAA", "CNAME", "MX", "TXT", "CAA"];
const addresses = ["A", "AAAA", "CNAME"];
const idPattern = /^[a-f0-9]{32}$/;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function fail(key = "invalid", status = 400) {
  return new AppError(status, "cloudflare_manager." + key);
}

function hostname(input, { record = false } = {}) {
  const source = String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
  if (!source || /[\u0000-\u0020/@:\\%?#]/.test(source)) throw fail();
  const name = domainToASCII(source);
  const label = record ? /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/ : /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (
    !name ||
    name.length > 253 ||
    !name.split(".").every((value, i) => label.test(value) || (record && i === 0 && value === "*"))
  )
    throw fail();
  return name;
}

function inside(name, zone) {
  return name === zone || name.endsWith("." + zone);
}

function recordName(input, zone) {
  const name = input === "@" ? zone : hostname(input, { record: true });
  const full = name.includes(".") ? name : name + "." + zone;
  if (!inside(full, zone) || full.length > 253) throw fail("wrong_zone");
  return full;
}

function ttl(value, proxied) {
  if (proxied || value === undefined || value === "" || Number(value) === 1) return 1;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86400) throw fail();
  return seconds;
}

function normalize(input, zone) {
  const type = String(input?.type || "").toUpperCase();
  if (!types.includes(type)) throw fail();
  const name = recordName(input.name, zone);
  const proxied = addresses.includes(type) && input.proxied === true;
  const source = String(input.content ?? "");
  const record = { name, type, ttl: ttl(input.ttl, proxied) };
  if (addresses.includes(type)) record.proxied = proxied;
  if (type === "A" || type === "AAAA") {
    if (isIP(source) !== (type === "A" ? 4 : 6)) throw fail();
    record.content = type === "AAAA" ? new URL("http://[" + source + "]").hostname.slice(1, -1) : source;
  } else if (type === "CNAME" || type === "MX") {
    record.content = hostname(source);
    if (record.content === name) throw fail();
    if (type === "MX") {
      const priority = Number(input.priority);
      if (!Number.isInteger(priority) || priority < 0 || priority > 65535) throw fail();
      record.priority = priority;
    }
  } else if (type === "TXT") {
    if (!source.length || Buffer.byteLength(source) > 4096 || /[\u0000-\u001f\u007f]/.test(source)) throw fail();
    record.content = source;
  } else {
    const flags = Number(input.data?.flags);
    const tag = String(input.data?.tag ?? "").toLowerCase();
    const value = String(input.data?.value ?? "");
    if (
      !Number.isInteger(flags) ||
      flags < 0 ||
      flags > 255 ||
      !/^[a-z0-9]{1,15}$/.test(tag) ||
      !value ||
      value.length > 1024 ||
      /[\u0000-\u001f\u007f]/.test(value)
    )
      throw fail();
    record.data = { flags, tag, value };
  }
  return record;
}

function recordView(record) {
  if (!record) return null;
  const fields = [
    "id",
    "type",
    "name",
    "content",
    "ttl",
    "priority",
    "proxied",
    "proxiable",
    "data",
    "comment",
    "tags",
    "settings",
    "private_routing",
    "modified_on",
    "comment_modified_on",
    "tags_modified_on",
    "meta"
  ];
  return Object.fromEntries(fields.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
}

function patch(before, desired) {
  const data = { ...desired };
  if (before && before.type !== data.type) throw fail("fixed_type");
  if (!addresses.includes(data.type)) delete data.proxied;
  return data;
}

function comparable(record, expected) {
  if (!record || !expected) return record === expected;
  return Object.entries(expected).every(([key, value]) => {
    if (key === "data" || key === "settings")
      return Object.entries(value || {}).every(([field, part]) => record[key]?.[field] === part);
    if (key === "content" && ["CNAME", "MX"].includes(expected.type))
      return String(record[key]).replace(/\.$/, "").toLowerCase() === value;
    if (key === "content" && expected.type === "TXT") {
      const actual = String(record.content);
      const unquote = text => (text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text);
      return actual === value || unquote(actual) === unquote(value);
    }
    if (key === "tags") return value.every(tag => record.tags?.includes(tag));
    if (key === "ttl" && expected.proxied) return record.ttl === 1;
    return record[key] === value;
  });
}

function validateConflicts(current, desired, ignoredIds = []) {
  const siblings = current.filter(other => other.name === desired.name && !ignoredIds.includes(other.id));
  if (
    siblings.some(
      other =>
        other.type === "NS" ||
        (other.type === "CNAME" && addresses.includes(desired.type)) ||
        (desired.type === "CNAME" && addresses.includes(other.type)) ||
        (desired.type !== "CNAME" && comparable(other, desired))
    )
  )
    throw fail("record_conflict", 409);
}

function matchesAnswer(record, answer) {
  const { type, content, priority, data } = record;
  if (type === "MX")
    return (
      answer.exchange.replace(/\.$/, "").toLowerCase() === content.replace(/\.$/, "").toLowerCase() &&
      answer.priority === priority
    );
  if (type === "CAA") return answer.critical === data?.flags && answer[data?.tag] === data?.value;
  if (type === "TXT") return comparable({ content: answer.join(""), type }, { content, type });
  if (type === "AAAA")
    return new URL("http://[" + answer + "]").hostname === new URL("http://[" + content + "]").hostname;
  return answer.replace(/\.$/, "").toLowerCase() === content.replace(/\.$/, "").toLowerCase();
}

function verifyAnswers(before, after, answers) {
  const expected = after.filter(record => !record.proxied);
  if (expected.some(record => !answers.some(answer => matchesAnswer(record, answer)))) return "dns_pending";
  const unchanged = answer => expected.some(record => matchesAnswer(record, answer));
  if (
    before.some(
      record => !record.proxied && answers.some(answer => matchesAnswer(record, answer) && !unchanged(answer))
    )
  )
    return "dns_pending";
  if (after.some(record => record.proxied)) return answers.length ? "proxy_configured" : "dns_pending";
  if (before.some(record => record.proxied) && answers.length) return "unverified";
  return "dns_observed";
}

function parseUrls(input, zone, delegated = []) {
  if (!Array.isArray(input) || !input.length || input.length > 100) throw fail();
  const result = new Set();
  for (const value of input) {
    if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\\#]/.test(value)) throw fail();
    const match = value.match(/^(https?):\/\/([^/?]+)(.*)$/i);
    if (!match) throw fail();
    const name = hostname(match[2]);
    if (!inside(name, zone) || delegated.some(child => inside(name, child))) throw fail("wrong_zone");
    // Keep path octets and query ordering as submitted for cache-key matching.
    const tail = match[3] && !match[3].startsWith("?") ? match[3] : "/" + (match[3] || "");
    result.add(match[1].toLowerCase() + "://" + name + tail);
  }
  return [...result];
}

module.exports = {
  types,
  addresses,
  digest,
  fail,
  idPattern,
  inside,
  hostname,
  recordName,
  normalize,
  recordView,
  patch,
  comparable,
  validateConflicts,
  verifyAnswers,
  parseUrls
};
