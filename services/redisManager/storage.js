"use strict";
const { createClient } = require("redis");
const inspector = require("../redisInspector");
const AppError = require("../appError");
const { invalid, hash, validateValue, types } = require("./policy");

// The primary uses the inspector's existing timeout and reconnect policy. Extra
// endpoints are provisioned by the operator and scoped to this one request.
async function using(target, work) {
  let client;
  try {
    if (target.id === "main") return await work(inspector.command);
    client = createClient({
      url: target.url,
      disableOfflineQueue: true,
      commandsQueueMaxLength: 128,
      socket: { connectTimeout: 2000, reconnectStrategy: false }
    });
    client.on("error", () => {});
    async function limit(task) {
      let timer;
      try {
        return await Promise.race([
          task,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new AppError(504, "errors.timeout")), 2500);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    await limit(client.connect());
    return await work(args => limit(client.sendCommand(args.map(String))));
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (/NOPERM|NOAUTH|WRONGPASS/.test(error.message)) invalid("errors.forbidden", 403);
    invalid("redis_manager.unavailable", 503);
  } finally {
    if (client?.isOpen) client.destroy();
  }
}

// Check size before serializing. No writable partial documents and no client
// supplied Redis commands. Revision and absolute expiry belong to the same read.
const check = String.raw`
local k=KEYS[1]
local kind=redis.call('TYPE',k).ok
if kind=='none' then return {'none'} end
local size=redis.call('MEMORY','USAGE',k,'SAMPLES',5)
if not size or size>524288 then return {'limit'} end
local count={string='STRLEN',list='LLEN',hash='HLEN',set='SCARD',zset='ZCARD'}
if not count[kind] then return {kind} end
local n=redis.call(count[kind],k)
if (kind=='string' and n>65536) or (kind~='string' and n>200) then return {'limit'} end
local expiry=redis.call('PEXPIRETIME',k)
local revision=redis.sha1hex(redis.call('DUMP',k))
`;
const readScript =
  check +
  String.raw`
local rows
if kind=='string' then rows=redis.call('GET',k)
elseif kind=='hash' then
 rows=redis.call('HGETALL',k)
 if #rows > 0 then
   local fields={}
   for i=1,#rows,2 do fields[#fields+1]=rows[i] end
   local times=redis.pcall('HPEXPIRETIME',k,'FIELDS',#fields,unpack(fields))
   if times.err then
     if not string.find(string.lower(times.err),'unknown redis command') then return redis.error_reply(times.err) end
   else
     for _,t in ipairs(times) do
       if t~=-1 then return {'fieldTTL'} end
     end
   end
 end
elseif kind=='list' then rows=redis.call('LRANGE',k,0,-1)
elseif kind=='set' then rows=redis.call('SMEMBERS',k)
elseif kind=='zset' then rows=redis.call('ZRANGE',k,0,-1,'WITHSCORES')
end
return {kind,revision,expiry,rows}
`;
const mutateScript =
  check +
  String.raw`
if revision~=ARGV[1] or tostring(expiry)~=ARGV[2] then return {'conflict'} end
local op=ARGV[3]
local policy=ARGV[4]
local now=redis.call('TIME')
if tonumber(policy) and tonumber(policy)<=tonumber(now[1])*1000+math.floor(tonumber(now[2])/1000) then return {'conflict'} end
if op=='delete' then redis.call('DEL',k)
elseif op=='rename' or op=='copy' then
 if redis.call('EXISTS',KEYS[2])==1 then return {'conflict'} end
 if op=='rename' then redis.call('RENAMENX',k,KEYS[2])
 else redis.call('COPY',k,KEYS[2]) end
elseif op=='ttl' then
 if policy=='persist' then redis.call('PERSIST',k)
 else redis.call('PEXPIREAT',k,policy) end
end
return {'ok'}
`;
// Build replacement keys off to the side, then rename. A failed preparation
// must never clear the original, even when the server rejects an argument.
const replaceScript = String.raw`
local k=KEYS[1]
local tmp=KEYS[2]
local kind=redis.call('TYPE',k).ok
local exp=-1
if ARGV[1]=='none' then
 if kind~='none' then return {'conflict'} end
else
 if kind=='none' or kind~=ARGV[1] or redis.call('MEMORY','USAGE',k,'SAMPLES',5)>524288 then return {'conflict'} end
 exp=redis.call('PEXPIRETIME',k)
 if tostring(exp)~=ARGV[3] or redis.sha1hex(redis.call('DUMP',k))~=ARGV[2] then return {'conflict'} end
end
if redis.call('EXISTS',tmp)==1 then return {'conflict'} end
local expires=ARGV[4]
if expires=='keep' then expires=exp elseif expires=='persist' then expires=-1 end
local time=redis.call('TIME')
if tonumber(expires)~=-1 and tonumber(expires)<=tonumber(time[1])*1000+math.floor(tonumber(time[2])/1000) then return {'conflict'} end
local function prepare()
 redis.call(ARGV[5],tmp,unpack(ARGV,6))
 if tonumber(expires)>0 then redis.call('PEXPIREAT',tmp,expires) end
 redis.call('RENAME',tmp,k)
end
local ok,err=pcall(prepare)
if not ok then redis.call('DEL',tmp) return redis.error_reply(err) end
return {'ok'}
`;

async function snapshot(run, key) {
  const [type, revision, expiry, raw] = await run(["EVAL", readScript, 1, key]);
  if (type === "none") return { type, stamp: "none" };
  if (type === "stream") return { type, readOnly: true };
  if (!types.includes(type)) invalid(type === "fieldTTL" ? "redis_manager.field_ttl" : "redis_manager.too_large", 413);
  if ((Array.isArray(raw) ? raw : [raw]).some(v => typeof v !== "string" || v.includes("\ufffd")))
    invalid("redis_manager.binary", 422);
  let value = raw;
  if (type === "hash" || type === "zset") {
    value = [];
    for (let i = 0; i < raw.length; i += 2) value.push([raw[i], type === "zset" ? Number(raw[i + 1]) : raw[i + 1]]);
  }
  validateValue(type, value);
  return { type, value, revision, expiry, stamp: hash(JSON.stringify([key, type, revision, expiry])) };
}
function encode({ type, value }) {
  validateValue(type, value);
  if (type === "string") return ["SET", value];
  if (type === "hash") return ["HSET", ...value.flat()];
  if (type === "list") return ["RPUSH", ...value];
  if (type === "set") return ["SADD", ...value];
  return ["ZADD", ...value.flatMap(([member, score]) => [String(score), member])];
}
async function mutate(run, item) {
  const { before, key, action, to, after } = item;
  const policy = item.ttl;
  const expiry = typeof policy === "object" ? (policy.at ?? Date.now() + policy.ms) : policy;
  if (typeof expiry === "number" && expiry <= Date.now()) invalid("redis_manager.conflict", 409);
  let result;
  if (after) {
    const temp = "__redis-manager:lock:" + require("node:crypto").randomUUID();
    result = await run([
      "EVAL",
      replaceScript,
      2,
      key,
      temp,
      before.type,
      before.revision || "",
      before.expiry ?? -1,
      expiry,
      ...encode(after)
    ]);
  } else {
    result = await run([
      "EVAL",
      mutateScript,
      to ? 2 : 1,
      key,
      ...(to ? [to] : []),
      before.revision,
      before.expiry,
      action,
      expiry
    ]);
  }
  if (result[0] !== "ok") invalid("redis_manager.conflict", 409);
}
module.exports = { using, snapshot, mutate };
