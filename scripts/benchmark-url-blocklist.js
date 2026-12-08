/* Measure CPU/memory and per-request matcher timing on synthetic paths. */
const { performance } = require("node:perf_hooks");
const path = require("node:path");

const revised = require("../services/urlBlocklistMatcher");
const baseline = process.argv[2] ? require(path.resolve(process.argv[2])) : null;
const samples = 100000;
const hosts = ["a.example.test", "b.example.test"];
const methods = ["GET", "POST", "HEAD"];

function workload(size, mixed) {
  const rules = Array.from({ length: size }, (_, index) => {
    const type = mixed ? ["exact", "prefix", "wildcard"][index % 3] : "exact";
    return {
      id: "rule-" + index,
      host: hosts[index % hosts.length],
      method: methods[index % methods.length],
      path: "/fixture-" + index + (type === "wildcard" ? "/*/view" : ""),
      layers: ["system"],
      enabled: true,
      ...(type === "exact" ? {} : { matchType: type }),
      ...(mixed && index % 13 === 0 ? { expiresAt: "2026-01-01T00:00:00.000Z" } : {})
    };
  });
  const requests = Array.from({ length: samples }, (_, index) => {
    const rule = rules[index % size];
    let target = rule.path.replace("*", "sample");
    if (rule.matchType === "prefix") target += "/view/item";
    if (index % 5 === 0) target = "/control-" + index;
    return [rule.host, rule.method, target + "?ignored=synthetic"];
  });
  return { rules, requests };
}

function run(engine, { rules, requests }, mode) {
  global.gc?.();
  const before = process.memoryUsage();
  let start = performance.now();
  const table = engine.compile(rules);
  const compileMs = performance.now() - start;
  global.gc?.();
  const after = process.memoryUsage();
  for (const [host, method, target] of requests.slice(0, 10000)) engine.matches(host, method, target, table);
  const cpu = process.cpuUsage();
  let matched = 0;
  const latencies = new Float64Array(requests.length);
  start = performance.now();
  for (const [index, [host, method, target]] of requests.entries()) {
    const before = performance.now();
    if (engine.matches(host, method, target, table)) matched++;
    latencies[index] = performance.now() - before;
  }
  const totalMs = performance.now() - start;
  const usage = process.cpuUsage(cpu);
  latencies.sort();
  const percentile = value => Number(latencies[Math.ceil(latencies.length * value) - 1].toFixed(6));
  return {
    mode,
    rules: rules.length,
    requests: requests.length,
    matched,
    compileMs,
    heapDeltaBytes: after.heapUsed - before.heapUsed,
    rssDeltaBytes: after.rss - before.rss,
    cpuMs: (usage.user + usage.system) / 1000,
    throughput: Math.round((requests.length * 1000) / totalMs),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99)
  };
}

for (const size of [250, 1000, 5000]) {
  const exact = workload(size, false);
  if (baseline) console.log(JSON.stringify(run(baseline, exact, "baseline-exact")));
  console.log(JSON.stringify(run(revised, exact, "v2-exact")));
  console.log(JSON.stringify(run(revised, workload(size, true), "v2-mixed")));
}
