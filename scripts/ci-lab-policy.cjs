"use strict";
// Advisory LDR planner: no provisioning, upload, deletion or readiness changes.
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
const PROFILES = Object.freeze({
  admission: {
    label: "ismd5-admission-isolated",
    cpu: 2,
    ram: 2048,
    disk: 20,
    docker: false,
    inputs: ["ubuntu", "runner", "node", "gh"]
  },
  ui: {
    label: "ismd5-ui-isolated",
    cpu: 2,
    ram: 3072,
    disk: 30,
    docker: false,
    inputs: ["ubuntu", "runner", "node", "browser", "mongo", "redis"]
  },
  "full-ci": {
    label: "ismd5-full-ci-isolated",
    cpu: 4,
    ram: 6144,
    disk: 50,
    docker: true,
    inputs: ["ubuntu", "runner", "node", "browser", "docker", "mongo", "redis"]
  },
  shared: {
    label: null,
    cpu: 2,
    ram: 4096,
    disk: 30,
    docker: true,
    inputs: ["ubuntu", "runner", "node", "browser", "docker", "mongo", "redis"]
  },
  builder: {
    label: null,
    cpu: 4,
    ram: 4096,
    disk: 40,
    docker: true,
    inputs: ["ubuntu", "runner", "node", "docker"]
  }
});
const HOSTS = {
  ubuntu: "cloud-images.ubuntu.com",
  runner: "github.com",
  node: "nodejs.org",
  gh: "github.com",
  browser: "storage.googleapis.com",
  docker: "download.docker.com"
};

function check(ok, why) {
  if (!ok) throw Error(why);
}

function isSha(s) {
  return typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
}

function isHash(s) {
  return typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
}

function isId(s) {
  return typeof s === "string" && /^[A-Za-z0-9-]{1,80}$/.test(s);
}

function isTime(s) {
  return (
    typeof s === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s) && Number.isFinite(Date.parse(s))
  );
}

function validInput(x) {
  if (!x || !isHash(x.sha256) || typeof x.version !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/.test(x.version))
    return false;
  if (x.id === "mongo" || x.id === "redis") return x.source === `oci://docker.io/library/${x.id}@sha256:${x.sha256}`;
  if (!Object.prototype.hasOwnProperty.call(HOSTS, x.id) || typeof x.source !== "string") return false;
  const prefix = "https://" + HOSTS[x.id] + "/";
  return (
    x.source.startsWith(prefix) &&
    /^[A-Za-z0-9._/+~-]+$/.test(x.source.slice(prefix.length)) &&
    !x.source
      .slice(prefix.length)
      .split("/")
      .some(p => !p || p === "." || p === "..")
  );
}

function rolePlan(role, lock, host, sha) {
  check(Object.prototype.hasOwnProperty.call(PROFILES, role) && isSha(sha), "invalid role or expected SHA");
  const p = PROFILES[role],
    errors = [],
    rows = lock?.inputs;
  const validLock =
    lock?.schema === 1 &&
    !!REPO_ID && lock.repositoryId === REPO_ID &&
    lock.sourceSha === sha &&
    Array.isArray(rows) &&
    rows.length <= 32 &&
    rows.every(validInput) &&
    new Set(rows.map(x => x.id)).size === rows.length;
  if (!validLock) errors.push("dependency_lock_missing_or_invalid");
  const missing = p.inputs.filter(id => !validLock || !rows.some(x => x.id === id));
  if (missing.length) errors.push("role_dependencies_not_pinned");
  if (host?.os !== "ubuntu-24.04" || host?.arch !== "x86_64") errors.push("unsupported_platform");
  if (host?.kvm !== true) errors.push("kvm_unverified");
  if (host?.ntp !== true || host?.tls !== true) errors.push("time_or_network_unverified");
  if (!Number.isInteger(host?.vcpu) || host.vcpu < p.cpu) errors.push("insufficient_cpu");
  if (!Number.isInteger(host?.availableRamMiB) || host.availableRamMiB < p.ram + 2048)
    errors.push("insufficient_available_ram");
  if (!Number.isInteger(host?.freeDiskGiB) || host.freeDiskGiB < p.disk) errors.push("insufficient_disk");
  if (host?.activeManagedGuests !== 0) errors.push("guest_slot_unavailable_or_unknown");
  if (host?.existingResourcesReviewed !== true) errors.push("existing_resource_conflicts_unreviewed");
  return {
    status: errors.length ? "blocked" : "plan-only",
    role,
    label: p.label,
    missing,
    errors,
    candidateCapacity: { vcpu: p.cpu, guestRamMiB: p.ram, reserveMiB: 2048, diskGiB: p.disk },
    isolation: {
      freshIdentity: true,
      ephemeralNewRole: role !== "shared" && role !== "builder",
      guestDocker: p.docker,
      hostDockerSocket: false,
      hostMounts: false,
      fixtureBind: "127.0.0.1",
      egressReviewRequired: true
    },
    readinessAuthorized: false,
    executionAuthorized: false
  };
}

function validPoint(p, now, repositoryId = REPO_ID) {
  if (
    !p ||
    p.schema !== 1 ||
    !repositoryId || p.repositoryId !== repositoryId ||
    !isId(p.backupId) ||
    !isSha(p.sourceSha) ||
    !isHash(p.cipherSha256) ||
    !Number.isSafeInteger(p.bytes) ||
    p.bytes <= 0 ||
    p.cipher !== "age-x25519" ||
    p.storageClass !== "lab-only-offsite" ||
    !isTime(p.createdUtc) ||
    !isTime(p.uploadVerifiedUtc) ||
    !isTime(p.restoreVerifiedUtc)
  )
    return false;
  const c = Date.parse(p.createdUtc),
    u = Date.parse(p.uploadVerifiedUtc),
    r = Date.parse(p.restoreVerifiedUtc);
  return (
    c <= u &&
    u <= r &&
    r <= now &&
    p.uploadSha256 === p.cipherSha256 &&
    p.downloadSha256 === p.cipherSha256 &&
    p.manifestVerified === true &&
    p.fixtureVerified === true &&
    p.completeMarker === true
  );
}

function week(ms) {
  const d = new Date(ms);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function catalogPlan(points, now, repositoryId = REPO_ID) {
  check(Array.isArray(points) && points.length <= 10000 && Number.isFinite(now), "invalid catalog input");
  const counts = new Map();
  for (const p of points) if (isId(p?.backupId)) counts.set(p.backupId, (counts.get(p.backupId) || 0) + 1);
  const valid = points
    .filter(p => validPoint(p, now, repositoryId) && counts.get(p.backupId) === 1)
    .sort((a, b) => Date.parse(b.createdUtc) - Date.parse(a.createdUtc) || a.backupId.localeCompare(b.backupId));
  const retain = new Set();
  if (valid.length) retain.add(valid[0].backupId);
  for (const [limit, key] of [
    [7, t => new Date(t).toISOString().slice(0, 10)],
    [4, week],
    [3, t => new Date(t).toISOString().slice(0, 7)]
  ]) {
    const seen = new Set();
    for (const p of valid) {
      const k = key(Date.parse(p.createdUtc));
      if (seen.has(k)) continue;
      if (seen.size >= limit) break;
      seen.add(k);
      retain.add(p.backupId);
    }
  }
  const latest = valid[0],
    ageHours = latest ? (now - Date.parse(latest.createdUtc)) / 3600000 : null,
    unverifiedCount = points.length - valid.length;
  return {
    status: !latest
      ? "no-verified-point"
      : ageHours > 24 || unverifiedCount
        ? "degraded"
        : "recorded-point-within-target",
    evidenceTrust: "caller-supplied; authenticity not established",
    latestBackupId: latest?.backupId || null,
    ageHours,
    verifiedRecordCount: valid.length,
    unverifiedCount,
    retentionProposal: {
      daily: 7,
      weekly: 4,
      monthly: 3,
      protectedIds: [...retain],
      reviewCandidates: valid.filter(p => !retain.has(p.backupId)).map(p => p.backupId)
    },
    destructiveRetentionAuthorized: false,
    readinessAuthorized: false
  };
}

function runTests() {
  let count = 0;
  function test(name, ok) {
    check(ok, "selftest failed: " + name);
    count++;
  }
  const sha = "a".repeat(40),
    hash = "b".repeat(64);
  const row = id => ({
    id,
    version: "1.0",
    sha256: hash,
    source:
      id === "mongo" || id === "redis"
        ? `oci://docker.io/library/${id}@sha256:${hash}`
        : `https://${HOSTS[id]}/artifact`
  });
  const lock = {
    schema: 1,
    repositoryId: REPO_ID,
    sourceSha: sha,
    inputs: [...PROFILES["full-ci"].inputs.map(row), row("gh")]
  };
  const h = {
    os: "ubuntu-24.04",
    arch: "x86_64",
    kvm: true,
    ntp: true,
    tls: true,
    vcpu: 6,
    availableRamMiB: 9000,
    freeDiskGiB: 100,
    activeManagedGuests: 0,
    existingResourcesReviewed: true
  };
  const plan = (role, host = h, l = lock) => rolePlan(role, l, host, sha);
  for (const role of Object.keys(PROFILES)) test(role, plan(role).status === "plan-only");
  test("admission no docker", !plan("admission").isolation.guestDocker);
  test("guest-only docker", plan("full-ci").isolation.guestDocker && !plan("full-ci").isolation.hostDockerSocket);
  test("no readiness", !plan("admission").readinessAuthorized);
  test("low ram", plan("full-ci", { ...h, availableRamMiB: 5000 }).status === "blocked");
  test("unknown slot", plan("ui", { ...h, activeManagedGuests: undefined }).status === "blocked");
  test("wrong repo", plan("admission", h, { ...lock, repositoryId: 1 }).status === "blocked");
  test("wrong sha", plan("admission", h, { ...lock, sourceSha: "c".repeat(40) }).status === "blocked");
  test("duplicate", plan("admission", h, { ...lock, inputs: [...lock.inputs, row("node")] }).status === "blocked");
  test("missing", plan("ui", h, { ...lock, inputs: lock.inputs.filter(x => x.id !== "browser") }).status === "blocked");
  test("untrusted url", !validInput({ ...row("node"), source: "https://example.com/node" }));
  test("credential url", !validInput({ ...row("node"), source: "https://user:pass@nodejs.org/a" }));
  test(
    "wrong digest",
    !validInput({ ...row("mongo"), source: "oci://docker.io/library/mongo@sha256:" + "c".repeat(64) })
  );
  const now = Date.parse("2026-11-27T12:00:00Z");
  const point = (id, day = 0) => {
    const t = new Date(now - day * 86400000 - 3600000).toISOString();
    return {
      schema: 1,
      repositoryId: REPO_ID,
      backupId: id,
      sourceSha: sha,
      cipherSha256: hash,
      bytes: 100,
      cipher: "age-x25519",
      storageClass: "lab-only-offsite",
      createdUtc: t,
      uploadVerifiedUtc: t,
      restoreVerifiedUtc: t,
      uploadSha256: hash,
      downloadSha256: hash,
      manifestVerified: true,
      fixtureVerified: true,
      completeMarker: true
    };
  };
  test("empty", catalogPlan([], now).status === "no-verified-point");
  test("fresh", catalogPlan([point("fresh")], now).status === "recorded-point-within-target");
  test("stale", catalogPlan([point("old", 3)], now).status === "degraded");
  test("missing marker", catalogPlan([{ ...point("fresh"), completeMarker: false }], now).verifiedRecordCount === 0);
  test(
    "bad download",
    catalogPlan([{ ...point("fresh"), downloadSha256: "c".repeat(64) }], now).verifiedRecordCount === 0
  );
  test("duplicate id", catalogPlan([point("fresh"), point("fresh", 2)], now).verifiedRecordCount === 0);
  test(
    "future",
    catalogPlan([{ ...point("fresh"), restoreVerifiedUtc: "2027-01-01T00:00:00Z" }], now).verifiedRecordCount === 0
  );
  test("local", catalogPlan([{ ...point("fresh"), storageClass: "local-only" }], now).verifiedRecordCount === 0);
  const p = catalogPlan(
    Array.from({ length: 100 }, (_, i) => point("backup-" + i, i)),
    now
  );
  test("protect latest", p.retentionProposal.protectedIds.includes("backup-0"));
  test("review only", p.retentionProposal.reviewCandidates.length > 0 && !p.destructiveRetentionAuthorized);
  test("no readiness", !p.readinessAuthorized);
  return { passed: count, status: "policy-selftest-pass" };
}

module.exports = { rolePlan, catalogPlan, runTests };
if (require.main === module) {
  try {
    const fs = require("node:fs");
    const cmd = process.argv[2];
    if (cmd === "selftest") console.log(JSON.stringify(runTests()));
    else {
      const file = process.argv[3];
      check(file && fs.statSync(file).size <= 4 * 1024 * 1024, "input file missing or too large");
      const input = JSON.parse(fs.readFileSync(file, "utf8"));
      check(cmd === "role-plan" || cmd === "catalog-plan", "unknown command");
      const result =
        cmd === "role-plan"
          ? rolePlan(input.role, input.lock, input.host, input.expectedSha)
          : catalogPlan(input.points, Date.now());
      console.log(JSON.stringify(result, null, 2));
      if (["blocked", "no-verified-point", "degraded"].includes(result.status)) process.exitCode = 2;
    }
  } catch {
    console.error("LDR policy input rejected");
    process.exitCode = 2;
  }
}
