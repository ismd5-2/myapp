"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const updater = require("../../services/systemUpdates");
const observe = require("../../services/dockerObserve");
const id = "a".repeat(64);
const admin = { user: { role: "admin" } };
const root = path.resolve(__dirname, "../..");
const run = source =>
  execFileSync(
    "python3",
    [
      "-I",
      "-c",
      [
        "import runpy,sqlite3,json,tempfile,subprocess,sys,os",
        "from pathlib import Path",
        "m=runpy.run_path('scripts/docker-monitor.py')",
        "db=sqlite3.connect(':memory:')",
        "m['initialize'](db)",
        "key='a'*64",
        "now=1800000000",
        source
      ].join("\n")
    ],
    { cwd: root, encoding: "utf8", timeout: 15000 }
  );

test("Docker history rejects unauthorized users, variable targets and unknown periods before reading", async () => {
  assert.equal(updater.allowed("docker-history " + id + " 24h"), true);
  assert.equal(updater.allowed("docker-history " + id + " 60m"), false);
  assert.equal(updater.allowed("docker-history " + id + " 1h --all"), false);
  await assert.rejects(observe.history({ user: { role: "user" } }, id, "1h"), e => e.statusCode === 403);
  await assert.rejects(observe.history(admin, id.slice(0, 12), "1h"), e => e.statusCode === 400);
  for (const period of ["12h", ["1h"], "1h\n", undefined]) {
    await assert.rejects(observe.history(admin, id, period), e => e.statusCode === 400);
  }
});

test("Docker history converts SI and IEC values and bounds the batch to 256 IDs", () => {
  run(`
assert m["amount"]("3MiB")==3145728 and m["amount"]("2.5 kB")==2500
assert m["pair"]("0B / --")==[0,None]
ids=[f"{i:064x}" for i in range(300)]
def fake(args, *rest):
    if args[0]=="ps":
        return ids
    assert args[0]=="stats" and args[-256:]==ids[:256]
    return [ids[0]+"|250.1%|1GiB / 2GiB|1kB / 2kB|0B / 1KiB",
            ids[1]+"|0%|0B / 0B|0B / 0B|0B / 0B"]
m["stats"].__globals__["docker"]=fake
rows,limited=m["stats"]()
assert limited and rows==[(ids[0],[250.1,1073741824],[1000,2000,0,1024])]
`);
});

test("Docker rates use elapsed time, leave missing values empty and handle resets, rollover and retention", () => {
  run(`
def put(t, cpu, value, target=key):
    m["sample"](db, now+t, [(target,[cpu,1200],[value]*4)])
def history(period="1h", stamp=90, target=key):
    return m["history"](db,target,period,now+stamp)["samples"]
put(0,20,100)
put(30,40,310)
put(30,80,910)
put(60,12,22)
put(90,99,402,"b"*64)
rows=history()
assert len(rows)==3 and [x[1][2] for x in rows]==[None,7,None]
assert history("24h")[0][1][0]==24 and history("7d")[0][2][0]==40
assert history("1h",90,"b"*64)[0][1][2] is None
put(180,26,612)
assert history("1h",180)[-1][1][2] is None
put(608400,2,611)
assert db.execute("select count(*) from samples").fetchone()[0]==3
assert db.execute("pragma max_page_count").fetchone()[0]*db.execute("pragma page_size").fetchone()[0]<=192*1024*1024
`);
});

test("Docker events are replay-safe, scoped by container and bounded even when samples fail", () => {
  run(`
def line(action, target=key, code="", delta=1, name="api"):
    return json.dumps([now*10**9-delta,target,action,code,"stack",name])
items=[line("die",code="137"),line("oom"),line("oom"),line("stop","b"*64),
       line("exec_start: private"),line("start", name="invalid/secret"),line("die", delta=70*10**9)]
m["save_events"](db,now-60,now,items)
m["save_events"](db,now-60,now,items)
out=m["history"](db,key,"1h",now)
assert len(out["events"])==3 and "private" not in str(out) and "secret" not in str(out)
assert next(e for e in out["events"] if e[1]=="die")[2]==137
m["save_events"](db,now-60,now,[line("start",delta=i+5) for i in range(256)])
out=m["history"](db,key,"1h",now)
assert out["eventsLimited"] and out["eventGap"] and len(out["events"])==100
with tempfile.TemporaryDirectory() as tmp:
    scope=m["collect"].__globals__
    scope["event_rows"]=lambda *_: [line("oom")]
    def failed_stats():
        raise subprocess.TimeoutExpired("stats",1)
    scope["stats"]=failed_stats
    try:
        m["collect"](Path(tmp),now)
    except subprocess.TimeoutExpired:
        pass
    with sqlite3.connect(tmp+"/metrics.db") as disk:
        assert len(m["history"](disk,key,"1h",now)["events"])==1
`);
});

test("Docker history validates the agent contract and does not expose raw fields", async t => {
  const raw = JSON.parse(
    run(`
m["sample"](db,now,[(key,[11.5,100],[40]*4)])
m["save_events"](db,now-2,now,[json.dumps([now*10**9,key,"start","","stack","api"])])
print(json.dumps(m["history"](db,key,"1h",now)))
`)
  );
  let response = { ...raw, extra: "private" };
  t.mock.method(updater, "run", async command => {
    assert.equal(command, "docker-history " + id + " 1h");
    return response;
  });
  const view = await observe.history(admin, id, "1h");
  assert.equal(view.stale, false);
  assert.equal(view.eventsStale, false);
  assert.equal(view.events[0].service, "api");
  assert.equal(view.samples[0].avg[0], 11.5);
  assert.equal(view.extra, undefined);
  response = { ...raw, now: raw.now + 100 };
  assert.equal((await observe.history(admin, id, "1h")).stale, true);
  for (const change of [
    { period: "7d" },
    { containerId: "b".repeat(64) },
    { events: [[raw.now * 1000, "unknown", null, "", ""]] },
    { events: Array(101).fill(raw.events[0]) },
    { samples: [raw.samples[0], raw.samples[0]] },
    { samples: [[raw.now, [-1], [], 1]] },
    { samples: Array(122).fill(raw.samples[0]) }
  ]) {
    response = { ...raw, ...change };
    await assert.rejects(observe.history(admin, id, "1h"), e => e.statusCode === 503);
  }
});

test("Docker incident poll reads at most 500 events over five minutes, including the boundary", () => {
  run(`
def event(k):
    return json.dumps([(now-k)*10**9,key,"oom","","stack","app"])
m["save_events"](db,now-600,now,[event(301),event(300),event(2)])
batch=m["signals"](db,now)
assert len(batch["events"])==2 and batch["events"][0][1]==key
assert not batch["limited"] and not batch["gap"]
for k in range(3):
    m["save_events"](db,now-60,now,[json.dumps([now*10**9-300*k-i,key,"start","","stack","app"]) for i in range(200)])
batch=m["signals"](db,now)
assert len(batch["events"])==500 and batch["limited"]
`);
});
