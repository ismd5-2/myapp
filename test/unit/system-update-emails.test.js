const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Receipt = require("../../models/UpdateEmailReceipt");
const alerts = require("../../services/systemAlerts");
const config = require("../../services/config");
const email = require("../../services/email");
const outbox = require("../../services/emailOutbox");
const updates = require("../../services/systemUpdates");
const lock = require("../../services/operationLock");
const notices = require("../../services/systemUpdateEmails");
const REPO_ID = 711;

const sha = "a".repeat(40);
const repository = "fixture/app";

function setup(t) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });

  const now = new Date(Date.now() - 60_000).toISOString();
  const source = { repository, repositoryId: REPO_ID, generation: "a".repeat(64) };
  const candidate = {
    source,
    checkedAt: now,
    updateAvailable: true,
    release: { ...source, state: "UPDATE_AVAILABLE", remoteSha: sha },
    current: { sha: "b".repeat(40) },
    latest: { sha, version: "1.82.0" },
    changeSummary: {
      baselineSha: "b".repeat(40),
      targetSha: sha,
      fromVersion: "1.81.1",
      toVersion: "1.82.0",
      source: "changelog",
      items: ["Fix mobile layout", "<img src=x onerror=alert(1)>"]
    }
  };
  const run = {
    repository,
    repositoryId: REPO_ID,
    runId: 1000,
    attempt: 2,
    sha,
    status: "completed",
    conclusion: "success",
    outcome: "deployed",
    updatedAt: now
  };
  const settings = { enabled: true, recipient: "admin@example.com" };
  const read = t.mock.method(updates, "run", async command => {
    assert.equal(command, "update-email-status");
    return candidate;
  });
  const production = t.mock.method(updates, "readProduction", async () => ({
    ...source,
    runs: [
      { ...run, runId: 1001, outcome: "up_to_date" },
      { ...run, runId: 1002, conclusion: "failure" },
      { ...run, runId: 1003, status: "in_progress" },
      { ...run, runId: 1004, outcome: "success_unverified" },
      { ...run, runId: 1005, outcome: "no_app_changes" },
      { ...run, runId: 1006, updatedAt: "2020-01-01T00:00:00.000Z" },
      { ...run, runId: 1007, repositoryId: 999 },
      run
    ]
  }));
  t.mock.method(alerts, "settings", () => settings);
  t.mock.method(email, "smtpSettings", () => ({ host: "smtp.example.com", from: "no-reply@example.com" }));
  t.mock.method(updates, "available", async () => true);
  t.mock.method(lock, "run", async (_kind, task) => task({ assert() {} }));
  const receipts = new Set();
  t.mock.method(Receipt, "exists", async ({ _id }) => receipts.has(_id));
  const save = t.mock.method(Receipt, "updateOne", async ({ _id }) => receipts.add(_id));
  const queue = t.mock.method(outbox, "enqueue", async () => ({ queued: true }));
  const get = config.get;
  t.mock.method(
    config,
    "get",
    (key, fallback) => ({ site_language: "en", site_url: "https://app.example.com" })[key] ?? get(key, fallback)
  );
  return { candidate, run, settings, read, production, receipts, save, queue };
}

test("incident email queues one notice for a new SHA and one for a verified successful deploy", async t => {
  const { queue, receipts } = setup(t);
  await Promise.all([notices.check(), notices.check()]);
  await notices.check();

  assert.equal(queue.mock.callCount(), 2);
  assert.equal(receipts.size, 2);
  const [[available, availableOptions], [deployed, deployedOptions]] = queue.mock.calls.map(call => call.arguments);
  assert.equal(available.to, "admin@example.com");
  assert.match(available.subject, /New update available/);
  assert.match(available.text, /Version: 1\.82\.0/);
  assert.ok(available.text.includes(sha));
  assert.match(available.text, /Changes since the previous version/);
  assert.match(available.text, /Fix mobile layout/);
  assert.match(available.html, /<li[^>]*>Fix mobile layout<\/li>/);
  assert.match(available.html, /&lt;img/);
  assert.doesNotMatch(available.html, /<img src=x/);
  assert.ok(available.html.includes("https://app.example.com/admin?tab=updates"));
  assert.equal(availableOptions.requestKey, "system-update:" + REPO_ID + ":update_available:" + sha);
  assert.equal(deployed.to, available.to);
  assert.match(deployed.subject, /Update deployed successfully/);
  assert.ok(deployed.text.includes(sha));
  assert.match(deployed.text, /GitHub Actions run: #1000 · 2/);
  assert.ok(deployed.html.includes("/actions/runs/1000/attempts/2"));
  assert.equal(deployedOptions.requestKey, "system-update:" + REPO_ID + ":update_deployed:1000:2");
});

test("candidate errors and stale production status do not suppress the other notice", async t => {
  const { read, production, queue, run } = setup(t);
  read.mock.mockImplementationOnce(async () => {
    throw Error("host unavailable");
  });
  await notices.check();
  assert.deepEqual(
    queue.mock.calls.map(call => call.arguments[1].kind),
    ["update_deployed"]
  );

  production.mock.mockImplementationOnce(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: [run],
    error: {}
  }));
  await notices.check();
  assert.deepEqual(
    queue.mock.calls.map(call => call.arguments[1].kind),
    ["update_deployed", "update_available"]
  );
});

test("disabled alerts and a current SHA produce no email and a failed queue remains retryable", async t => {
  const { candidate, settings, read, production, queue, save } = setup(t);
  settings.enabled = false;
  await notices.check();
  assert.equal(read.mock.callCount(), 0);

  settings.enabled = true;
  candidate.current.sha = candidate.latest.sha;
  production.mock.mockImplementation(async () => ({ ...candidate.source, runs: [] }));
  await notices.check();
  assert.equal(queue.mock.callCount(), 0);

  candidate.current.sha = "b".repeat(40);
  queue.mock.mockImplementationOnce(async () => {
    throw Error("outbox unavailable");
  });
  await notices.check();
  assert.equal(save.mock.callCount(), 0);
  await notices.check();
  assert.equal(save.mock.callCount(), 1);
  assert.equal(queue.mock.calls[0].arguments[1].requestKey, queue.mock.calls[1].arguments[1].requestKey);
});

test("a coordinator sync failure preserves the production runtime receipt", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/deploy.yml"), "utf8");
  assert.match(workflow, /up_to_date\|deployed\|post_verification_pending\)[\s\S]*?sync_recovery/);
  assert.match(workflow, /\.recoveryCoordinator = \{state:/);
  assert.match(workflow, /75\) reason=recovery_coordinator_lock_timeout/);
  assert.doesNotMatch(workflow, /progress deployment_failed recovery_coordinator/);
});

test("no-op and unknown scope do not queue an Admin update email", async t => {
  const { candidate, production, queue } = setup(t);
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: []
  }));
  for (const state of ["NO_APP_CHANGES", "UNKNOWN", "DRIFT"]) {
    candidate.release.state = state;
    await notices.check();
  }
  assert.equal(queue.mock.callCount(), 0);
});

test("deployed emails fetch their verified baseline range and reject notes for a different SHA", async t => {
  const { candidate, run, read, production, queue } = setup(t);
  candidate.updateAvailable = false;
  const baseline = "c".repeat(40);
  run.host = { baselineSha: baseline };
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: [run]
  }));
  read.mock.mockImplementation(async command => {
    if (command === "update-email-status") return candidate;
    assert.equal(command, "update-notes " + baseline + " " + sha);
    return {
      baselineSha: baseline,
      targetSha: sha,
      fromVersion: "1.80.0",
      toVersion: "1.82.0",
      items: ["Deployed changes"]
    };
  });
  await notices.check();
  assert.match(queue.mock.calls[0].arguments[0].text, /Deployed changes/);
  assert.doesNotMatch(queue.mock.calls[0].arguments[0].text, /Fix mobile layout/);
});

test("a mismatched candidate summary is reported unavailable and still queues the notification", async t => {
  const { candidate, production, queue } = setup(t);
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: []
  }));
  candidate.changeSummary.targetSha = "d".repeat(40);
  await notices.check();
  assert.equal(queue.mock.callCount(), 1);
  assert.match(queue.mock.calls[0].arguments[0].text, /Change details are unavailable/);
  assert.doesNotMatch(queue.mock.calls[0].arguments[0].text, /Fix mobile layout/);
});

test("Vietnamese update email includes the same change summary", async t => {
  const { production, queue } = setup(t);
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: []
  }));
  const get = config.get;
  t.mock.method(config, "get", (key, fallback) => (key === "site_language" ? "vi" : get(key, fallback)));
  await notices.check();
  assert.match(queue.mock.calls[0].arguments[0].text, /Thay đổi so với bản trước/);
  assert.match(queue.mock.calls[0].arguments[0].text, /Fix mobile layout/);
  assert.match(queue.mock.calls[0].arguments[0].text, /1\.81\.1 → 1\.82\.0/);
});

test("available email compares against the deployed runtime when the host checkout has moved", async t => {
  const { candidate, production, queue } = setup(t);
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: []
  }));
  candidate.release.runtime = { deployedSha: candidate.current.sha };
  candidate.current.sha = sha;
  await notices.check();
  assert.equal(queue.mock.callCount(), 1);
  assert.match(queue.mock.calls[0].arguments[0].text, /Fix mobile layout/);
  assert.match(queue.mock.calls[0].arguments[0].text, /Previous Git SHA: b{40}/);
});

test("failed deployment-note reads still send a truthful deployment email", async t => {
  const { candidate, run, read, production, queue } = setup(t);
  candidate.updateAvailable = false;
  run.host = { baselineSha: "c".repeat(40) };
  production.mock.mockImplementation(async () => ({
    repository,
    repositoryId: REPO_ID,
    generation: "a".repeat(64),
    runs: [run]
  }));
  read.mock.mockImplementation(async command => {
    if (command === "update-email-status") return candidate;
    throw Error("notes unavailable");
  });
  await notices.check();
  assert.equal(queue.mock.callCount(), 1);
  assert.match(queue.mock.calls[0].arguments[0].subject, /Update deployed successfully/);
  assert.match(queue.mock.calls[0].arguments[0].text, /Change details are unavailable/);
  assert.doesNotMatch(queue.mock.calls[0].arguments[0].text, /Fix mobile layout/);
});

test("a repository switch isolates notice receipts and ignores stale deployment rows", async t => {
  const { candidate, production, queue, run } = setup(t);
  await notices.check();
  const other = { repository: "fixture/two", repositoryId: 712, generation: "b".repeat(64) };
  production.mock.mockImplementation(async () => ({ ...other, runs: [run, { ...run, ...other }] }));
  await notices.check();
  assert.equal(queue.mock.callCount(), 3);
  assert.equal(queue.mock.calls.at(-1).arguments[1].requestKey, "system-update:712:update_deployed:1000:2");
  candidate.source = other;
  candidate.release = { ...candidate.release, ...other };
  await notices.check();
  assert.equal(queue.mock.callCount(), 4);
  assert.equal(queue.mock.calls.at(-1).arguments[1].requestKey, "system-update:712:update_available:" + sha);
  production.mock.mockImplementation(async () => ({
    ...other,
    generation: "c".repeat(64),
    runs: [{ ...run, ...other }]
  }));
  await notices.check();
  assert.equal(queue.mock.callCount(), 4);
});
