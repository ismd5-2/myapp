"use strict";

const { createBuffer } = require("./quarantineEvents");

const INTERVAL_MS = 250;
const OPTIONS = { deadlineMs: 200 };
const RECORD = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local queued = 0
for i = 2, #KEYS do
  local pos = 2 + (i - 2) * 5
  local expiry = tonumber(ARGV[pos + 1])
  if expiry > now then
    local producer = ARGV[pos + 2]
    local version = tonumber(ARGV[pos + 3])
    local previous = tonumber(redis.call('HGET', KEYS[i], producer) or '0')
    if version > previous and (previous > 0 or redis.call('HLEN', KEYS[i]) < 129) then
      redis.call('HSET', KEYS[i], producer, version)
      redis.call('HINCRBY', KEYS[i], 'count', tonumber(ARGV[pos + 4]))
      redis.call('PEXPIREAT', KEYS[i], expiry)
    end
    local count = tonumber(redis.call('HGET', KEYS[i], 'count') or '0')
    if count >= tonumber(ARGV[1]) then
      redis.call('ZADD', KEYS[1], expiry, ARGV[pos])
      redis.call('PEXPIRE', KEYS[1], 86400000)
      queued = 1
    end
  end
end
return queued
`;
const LIST = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
return redis.call('ZRANGE', KEYS[1], 0, 7)
`;
const CHECK = `
local count = tonumber(redis.call('HGET', KEYS[2], 'count') or '0')
if count < tonumber(ARGV[2]) then
  redis.call('ZREM', KEYS[1], ARGV[1])
  return 0
end
return count
`;
const ACK = "return redis.call('ZREM', KEYS[1], ARGV[1])";

function createEscalationQueue(run, threshold) {
  let ready = false;
  const shared = (script, keys, args = []) => run("quarantine-escalation", script, ["ready", ...keys], args, OPTIONS);
  const buffer = createBuffer({
    maxGroups: 256,
    async write(batch) {
      const args = batch.flatMap(item => [
        JSON.stringify([item.ip, item.group, item.scope]),
        item.expiresAt,
        item.producer,
        item.sequence,
        item.count
      ]);
      if (
        await shared(
          RECORD,
          batch.map(item => item.group),
          [threshold(), ...args]
        )
      )
        ready = true;
    }
  });
  return {
    hit: buffer.hit,
    async flush() {
      await buffer.flush();
      const result = ready;
      ready = false;
      return result;
    },
    list: () => shared(LIST, []),
    async check(member, group) {
      return shared(CHECK, [group], [member, threshold()]);
    },
    ack: member => shared(ACK, [], [member]),
    status: buffer.status
  };
}

module.exports = { INTERVAL_MS, createEscalationQueue };
