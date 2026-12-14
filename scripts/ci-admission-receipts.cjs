"use strict";
// Local, read-only admission work queue. Stored results are observations,
// NEVER authority to merge or a replacement for live admission evidence.
const { DatabaseSync } = require("node:sqlite");
const { randomUUID, createHash } = require("node:crypto");
const events = require("./ci-admission-event.cjs");
const shadow = require("./ci-admission-shadow.cjs");
const { identityMatches, repositoryMatches } = require("./ci-observer-context.cjs");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
const MAX_RECEIPTS = 4096,
  MAX_PRS = 128,
  LEASE = 300,
  REFRESH = 900;
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const id = n => Number.isSafeInteger(n) && n > 0;
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const labels = pr => (pr.labels || []).map(x => x.name).sort();
function policy(pr) {
  return hash([pr.number, pr.head.sha, pr.base.sha, pr.head.ref, labels(pr), pr.state, pr.draft]);
}
class Store {
  constructor(path, context = null) {
    this.db = new DatabaseSync(path);
    this.repositoryId = context?.repositoryId ?? REPO_ID;
    this.observer = context !== null;
    try {
      this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
      this.tx(() => {
        const version = this.db.prepare("PRAGMA user_version").get().user_version;
        const target = this.observer ? 2 : 1;
        if (version !== target && version !== 0) throw Error("unknown receipt schema");
        this.db.exec(`CREATE TABLE IF NOT EXISTS receipt (
          key TEXT PRIMARY KEY, signature TEXT NOT NULL, pr INTEGER NOT NULL,
          run INTEGER NOT NULL, attempt INTEGER NOT NULL, received INTEGER NOT NULL
        ); CREATE TABLE IF NOT EXISTS work (
          pr INTEGER PRIMARY KEY, generation INTEGER NOT NULL, policy TEXT NOT NULL,
          catalog TEXT, state TEXT NOT NULL, due INTEGER NOT NULL, claim TEXT,
          lease_until INTEGER, failures INTEGER NOT NULL DEFAULT 0,
          observed INTEGER, observation TEXT
        ); CREATE TABLE IF NOT EXISTS revision (id INTEGER PRIMARY KEY CHECK(id=1), value INTEGER NOT NULL);
          INSERT OR IGNORE INTO revision VALUES(1,0); PRAGMA user_version=${target};`);
        if (this.observer) {
          if (version === 0) {
            this.db.exec(`CREATE TABLE observer_scope (
              id INTEGER PRIMARY KEY CHECK(id=1), repository_id INTEGER NOT NULL,
              generation INTEGER NOT NULL, policy_digest TEXT, source_revision INTEGER
            ); CREATE TABLE observer_history (
              generation INTEGER NOT NULL, pr INTEGER NOT NULL, observed INTEGER NOT NULL, observation TEXT NOT NULL
            );`);
            this.db
              .prepare("INSERT INTO observer_scope(id,repository_id,generation) VALUES(1,?,0)")
              .run(this.repositoryId);
          }
          if (
            this.db.prepare("SELECT repository_id FROM observer_scope WHERE id=1").get()?.repository_id !==
            this.repositoryId
          )
            throw Error("observer state repository mismatch");
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  tx(fn) {
    if (this.inTransaction) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.inTransaction = true;
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.inTransaction = false;
    }
  }
  activate(context, now) {
    if (
      !this.observer ||
      context.repositoryId !== this.repositoryId ||
      !digest.test(context.policyDigest) ||
      !id(context.sourceRevision)
    )
      throw Error("invalid observer policy scope");
    return this.tx(() => {
      const scope = this.db.prepare("SELECT * FROM observer_scope WHERE id=1").get();
      if (scope.policy_digest === context.policyDigest && scope.source_revision === context.sourceRevision)
        return scope.generation;
      this.db
        .prepare(
          `INSERT INTO observer_history SELECT ?,pr,observed,observation FROM work
        WHERE observed IS NOT NULL AND observation IS NOT NULL`
        )
        .run(scope.generation);
      this.db
        .prepare(
          `UPDATE work SET generation=generation+1,state='pending',due=?,claim=NULL,lease_until=NULL,
        catalog=NULL,failures=0,observed=NULL,observation=NULL WHERE state!='retired'`
        )
        .run(now);
      this.db
        .prepare("UPDATE observer_scope SET generation=generation+1,policy_digest=?,source_revision=? WHERE id=1")
        .run(context.policyDigest, context.sourceRevision);
      this.bump();
      return scope.generation + 1;
    });
  }
  close() {
    this.db.close();
  }
  revision() {
    return this.db.prepare("SELECT value FROM revision WHERE id=1").get().value;
  }
  bump() {
    this.db.exec("UPDATE revision SET value=value+1 WHERE id=1");
  }
  status() {
    return {
      receipts: this.db.prepare("SELECT count(*) AS n FROM receipt").get().n,
      work: this.db
        .prepare("SELECT pr,generation,state,due,lease_until,failures,observed,observation FROM work ORDER BY pr")
        .all()
    };
  }
  dirty(pr, p, catalog, now) {
    const old = this.db.prepare("SELECT * FROM work WHERE pr=?").get(pr);
    if (!old && this.db.prepare("SELECT count(*) AS n FROM work").get().n >= MAX_PRS)
      throw Error("PR work capacity reached");
    // Invalidate in-flight observations via generation; don't inherit Ready.
    this.db
      .prepare(
        `INSERT INTO work(pr,generation,policy,catalog,state,due)
      VALUES(?,1,?,?,'pending',?)
      ON CONFLICT(pr) DO UPDATE SET generation=work.generation+1,
      policy=excluded.policy,catalog=excluded.catalog,state='pending',due=excluded.due,
      claim=NULL,lease_until=NULL,failures=0,observed=NULL,observation=NULL`
      )
      .run(pr, p, catalog, now);
  }
  receive(event, pr, now) {
    if (
      !event ||
      event.repo_id !== this.repositoryId ||
      !id(event.pr) ||
      !id(event.run) ||
      !id(event.attempt) ||
      event.key !== [this.repositoryId, event.run, event.attempt, event.pr].join(":") ||
      event.pr !== pr.number ||
      event.sha !== pr.head.sha ||
      event.base !== pr.base.sha ||
      event.branch !== pr.head.ref
    )
      throw Error("event snapshot mismatch");
    return this.tx(() => {
      const { public_source, ...receipt } = event;
      const signature = hash(this.observer ? receipt : event);
      const old = this.db.prepare("SELECT signature FROM receipt WHERE key=?").get(event.key);
      if (old) {
        if (old.signature !== signature) throw Error("conflicting receipt");
        return "duplicate";
      }
      if (this.db.prepare("SELECT count(*) AS n FROM receipt").get().n >= MAX_RECEIPTS)
        throw Error("receipt capacity reached");
      this.db
        .prepare("INSERT INTO receipt VALUES(?,?,?,?,?,?)")
        .run(event.key, signature, event.pr, event.run, event.attempt, now);
      this.dirty(pr.number, policy(pr), null, now);
      this.bump();
      return "accepted";
    });
  }
  reconcile(snapshots, now, expectedRevision = this.revision()) {
    return this.tx(() => {
      if (this.revision() !== expectedRevision) throw Error("receipt changed during reconciliation");
      const seen = new Set();
      let changed = 0,
        retired = 0;
      for (const s of snapshots) {
        if (!id(s.pr) || seen.has(s.pr) || !digest.test(s.policy) || !digest.test(s.catalog))
          throw Error("invalid reconciliation snapshot");
        seen.add(s.pr);
        const old = this.db.prepare("SELECT * FROM work WHERE pr=?").get(s.pr);
        if (
          !old ||
          old.state === "retired" ||
          old.policy !== s.policy ||
          old.catalog !== s.catalog ||
          (old.state === "observed" && old.observed + REFRESH <= now)
        ) {
          this.dirty(s.pr, s.policy, s.catalog, now);
          changed++;
        }
      }
      for (const old of this.db.prepare("SELECT pr,state FROM work").all()) {
        if (!seen.has(old.pr) && old.state !== "retired") {
          this.db
            .prepare(
              "UPDATE work SET generation=generation+1,state='retired',claim=NULL,lease_until=NULL,observation=NULL,observed=NULL WHERE pr=?"
            )
            .run(old.pr);
          retired++;
        }
      }
      if (changed || retired) this.bump();
      return { changed, retired };
    });
  }
  claim(now) {
    return this.tx(() => {
      const row = this.db
        .prepare(
          `SELECT * FROM work WHERE
        (state='pending' AND due<=?) OR (state='running' AND lease_until<=?)
        ORDER BY due,pr LIMIT 1`
        )
        .get(now, now);
      if (!row) return null;
      const claim = randomUUID();
      this.db
        .prepare("UPDATE work SET state='running',claim=?,lease_until=? WHERE pr=?")
        .run(claim, now + LEASE, row.pr);
      return { ...row, claim, lease_until: now + LEASE };
    });
  }
  finish(task, report, now) {
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM work WHERE pr=?").get(task.pr);
      if (
        !row ||
        row.state !== "running" ||
        row.generation !== task.generation ||
        row.claim !== task.claim ||
        row.lease_until <= now
      )
        return false;
      if (!report) {
        const failures = Math.min(row.failures + 1, 10),
          delay = Math.min(900, 15 * 2 ** failures);
        this.db
          .prepare(
            "UPDATE work SET state='pending',due=?,failures=?,claim=NULL,lease_until=NULL,observation=NULL,observed=NULL WHERE pr=?"
          )
          .run(now + delay, failures, task.pr);
      } else {
        if (
          typeof report.ready !== "boolean" ||
          !Array.isArray(report.reasons) ||
          report.reasons.length > 32 ||
          report.ready !== (report.reasons.length === 0) ||
          (report.sha != null && !sha.test(report.sha)) ||
          (report.evidence_fingerprint != null && !digest.test(report.evidence_fingerprint)) ||
          report.reasons.some(r => typeof r !== "string" || !/^[a-z_]{1,80}$/.test(r)) ||
          (report.ready && (!sha.test(report.sha || "") || !digest.test(report.evidence_fingerprint || "")))
        )
          throw Error("invalid observation");
        const observation = {
          ready: report.ready,
          reasons: report.reasons,
          sha: report.sha || null,
          evidence_fingerprint: report.evidence_fingerprint || null
        };
        this.db
          .prepare(
            "UPDATE work SET state='observed',observed=?,observation=?,claim=NULL,lease_until=NULL,failures=0 WHERE pr=?"
          )
          .run(now, JSON.stringify(observation), task.pr);
      }
      return true;
    });
  }
}
function verifiedReceipt(api, store, payload, now, context = null) {
  if (context) {
    if (!repositoryMatches(context, payload?.repository) || payload.repository?.owner?.id !== context.ownerId)
      return "wrong_repository";
    if (!id(payload.installation?.id) || String(payload.installation.id) !== context.installationId)
      return "wrong_installation";
  }
  const e = events.classify(payload, { context });
  if (!e) return "ignored";
  const identity = api(""),
    pr = api("pulls/" + e.pr),
    run = api("actions/runs/" + e.run);
  if (!shadow.eligible(identity.full_name, identity, pr, context) || !events.current(e, run, pr, context))
    return "stale";
  return store.receive(e, pr, now);
}
function listRuns(api, route) {
  const pages = api(route, true);
  if (!Array.isArray(pages) || !pages.length || pages.some(p => !Array.isArray(p.workflow_runs)))
    throw Error("invalid catalog");
  const rows = pages.flatMap(p => p.workflow_runs);
  if (pages[0].total_count !== rows.length || rows.length > 1000) throw Error("incomplete catalog");
  events.catalogFingerprint(rows);
  return rows;
}
function reconciliation(api, store, repo, now, context = null) {
  const revision = store.revision();
  const identity = api("");
  if (
    context
      ? !identityMatches(context, identity)
      : identity.id !== REPO_ID ||
        !REPO_ID || (identity.private !== true && !require("./ci-public-source.cjs").approvedPublicSource(identity, repo)) ||
        identity.full_name !== repo ||
        identity.default_branch !== "main"
  )
    throw Error("repository mismatch");
  const list = () => {
    const pages = api("pulls?state=open&base=main&per_page=100", true);
    if (!Array.isArray(pages) || !pages.length || pages.some(p => !Array.isArray(p)))
      throw Error("invalid open PR catalog");
    const all = pages.flat();
    if (all.some(p => !p.head || !p.base || !p.user || !Array.isArray(p.labels))) throw Error("malformed PR catalog");
    if (all.length > MAX_PRS || all.some(p => !id(p.number)) || new Set(all.map(p => p.number)).size !== all.length)
      throw Error("open PR catalog incomplete");
    return all.filter(p => shadow.eligible(repo, identity, p, context));
  };
  const prs = list();
  if (prs.length > 16) throw Error("reconciliation batch capacity reached");
  const snapshots = [];
  for (const pr of prs) {
    const exact = listRuns(api, "actions/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100");
    const lab = listRuns(
      api,
      "actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&branch=" +
        encodeURIComponent(pr.head.ref) +
        "&per_page=100"
    ).filter(r => r.display_title === "Lab CI " + pr.head.sha && r.head_branch === pr.head.ref);
    const full = labels(pr).includes("full-ci-required")
      ? listRuns(api, "actions/workflows/full-ci.yml/runs?event=workflow_dispatch&per_page=100").filter(
          r => r.head_branch === "main" && r.display_title === "Full CI " + pr.head.sha
        )
      : [];
    snapshots.push({
      pr: pr.number,
      policy: policy(pr),
      catalog: hash([events.catalogFingerprint(exact), events.catalogFingerprint(lab), events.catalogFingerprint(full)])
    });
  }
  // Do not retire or replace work using a partial or changing PR list.
  const signature = ps => hash(ps.map(p => [p.number, policy(p)]).sort((a, b) => a[0] - b[0]));
  if (signature(prs) !== signature(list())) throw Error("PR catalog changed during reconciliation");
  return store.reconcile(snapshots, now, revision);
}
function tick(store, evaluate, clock, failClosed = false) {
  const task = store.claim(clock());
  if (!task) return { state: "empty" };
  let report = null;
  try {
    report = evaluate(task);
  } catch (error) {
    if (failClosed) throw error;
    /* unavailable evidence is retried */
  }
  return { pr: task.pr, state: store.finish(task, report, clock()) ? (report ? "observed" : "retry") : "superseded" };
}
module.exports = { Store, policy, verifiedReceipt, reconciliation, tick, MAX_RECEIPTS, MAX_PRS, LEASE, REFRESH };
