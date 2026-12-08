const { createHash } = require("node:crypto");
const cache = require("./cache");

const namespace = "security-url-blocklist-revision";
const TTL_MS = 3600000;
const publishScript = `
local old = redis.call('GET', KEYS[1])
if old then
  local current = cjson.decode(old)
  if current.revision > tonumber(ARGV[1]) then return 0 end
  if current.revision == tonumber(ARGV[1]) and old == ARGV[2] then
    redis.call('PEXPIRE', KEYS[1], ARGV[3])
    return 0
  end
  if current.revision == tonumber(ARGV[1]) then return -1 end
end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
redis.call('PUBLISH', KEYS[2], ARGV[4])
return 1
`;

function sortKeys(_key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, value[key]])
  );
}

function digest(snapshot) {
  const content = {
    rules: snapshot._id === 0 ? [] : snapshot.rules,
    holds: snapshot.holds || [],
    automation: snapshot.automation || [],
    whitelist: snapshot.whitelist || [],
    capacity: snapshot.capacity || null
  };
  return createHash("sha256").update(JSON.stringify(content, sortKeys)).digest("hex");
}

async function publish(snapshot, hash = digest(snapshot)) {
  const pointer = { revision: snapshot._id, cacheKey: snapshot.cacheKey || "", digest: hash };
  const result = await cache.runSharedScript(
    namespace,
    publishScript,
    ["head"],
    [pointer.revision, JSON.stringify(pointer), TTL_MS],
    { notify: true }
  );
  if (result === -1) throw new Error("url_blocklist_revision_identity_conflict");
}

async function read() {
  const raw = await cache.runSharedScript(namespace, "return redis.call('GET', KEYS[1])", ["head"], []);
  if (raw === null) return null;
  const pointer = JSON.parse(raw);
  if (
    !Number.isSafeInteger(pointer?.revision) ||
    pointer.revision < 0 ||
    (pointer.revision > 0 && !/^[0-9a-f-]{36}$/i.test(pointer.cacheKey)) ||
    !/^[0-9a-f]{64}$/.test(pointer.digest)
  )
    throw new Error("url_blocklist_revision_invalid");
  return pointer;
}

module.exports = { digest, namespace, publish, read };
