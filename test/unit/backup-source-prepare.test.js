"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const AppError = require("../../services/appError");

const source = require("node:fs").readFileSync(path.join(__dirname, "../../routers/adminBackups.js"), "utf8");
const start = source.indexOf('router.post("/backups/source-deploy",');
const end = source.indexOf('router.post(\n    "/backups/disaster-recovery/drill",', start);
assert.ok(start > 0 && end > start);

function route({ resolver, normalizer, backup, audit }) {
  let handler;
  const modules = {
    "../services/backupSourceResolver": {
      withReferenceLease: async (_root, work) => work({ assert() {} }),
      ...resolver
    },
    "../services/backupGitHubSource": normalizer,
    "../services/releaseIdentity": { current: () => ({ releaseSha: "b".repeat(40) }) },
    "../services/backup": backup,
    "../package.json": require("../../package.json"),
    "node:fs/promises": fs,
    "node:path": path
  };
  const fakeRequire = name => {
    assert.ok(Object.hasOwn(modules, name), "unexpected dependency or self-approval: " + name);
    return modules[name];
  };
  new Function("router", "recentAuth", "services", "AppError", "require", source.slice(start, end))(
    {
      post(_path, _auth, fn) {
        handler = fn;
      }
    },
    () => {},
    { audit },
    AppError,
    fakeRequire
  );
  return handler;
}

test("source reference endpoints retain the broad backup write grant without granting restore", () => {
  assert.match(source, /router\.post\("\/backups\/source-uploads", recentAuth,/);
  const permissions = require("../../services/permissionEngine");
  for (const action of ["source-resolve", "source-deploy"]) {
    const request = { method: "POST", originalUrl: "/API/ADMIN/BACKUPS/" + action.toUpperCase() + "/?v=1" };
    assert.equal(permissions.forRequest(request), "backups.write");
  }
  const creator = { role: "user", permissions: { admin: ["backups.create"] } };
  const restorer = { role: "user", permissions: { admin: ["backups.restore"] } };
  const writer = { role: "user", permissions: { admin: ["backups.write"] } };
  assert.equal(permissions.can(creator, "backups.write"), false);
  assert.equal(permissions.can(restorer, "backups.write"), false);
  assert.equal(permissions.can(writer, "backups.write"), true);
});

test("source preparation never enqueues or invents an operator approval and cleans staging", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "source-prepare-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stage = path.join(root, ".source-fixture");
  const archive = path.join(stage, "source.tar.gz");
  const createCalls = [],
    auditCalls = [];
  let fail = false;
  const handler = route({
    resolver: {
      async resolve(options) {
        assert.equal(options.stagingRoot, root);
        assert.equal(options.expectedSha256, "a".repeat(64));
        await fs.mkdir(stage);
        await fs.writeFile(archive, "synthetic");
        return { archive, reference: "owner/repo", ref: "main", sha256: "a".repeat(64) };
      }
    },
    normalizer: {
      async normalize(options) {
        assert.equal(options.archive, archive);
        assert.equal(options.sha256, "a".repeat(64));
        assert.equal(options.expectedGitCommit, "b".repeat(40));
        return { archive, sha256: "c".repeat(64), applicationVersion: require("../../package.json").version };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async create(options, leaseOptions) {
        assert.equal(typeof leaseOptions.assert, "function");
        leaseOptions.assert();
        createCalls.push(options);
        if (fail) throw new Error("synthetic_failure");
        return { id: "2026-01-01T00-00-00-000Z-123456" };
      }
    },
    audit: {
      async record(_req, entry) {
        auditCalls.push(entry);
      }
    }
  });
  const req = {
    body: { sourceReference: "owner/repo@main", scope: "database", expectedSha256: "a".repeat(64) },
    user: { _id: "owner" }
  };
  let response;
  await handler(req, {
    apiSuccess(value, code) {
      response = { value, code };
    }
  });
  assert.equal(response.code, 201);
  assert.equal(response.value.state, "prepared");
  assert.equal(response.value.next, "verify_and_preview");
  assert.equal(response.value.scope, "database");
  assert.equal(createCalls[0].sourceArchive, archive);
  assert.equal(createCalls[0].sourceArchiveSha256, "c".repeat(64));
  assert.equal(response.value.source.releaseSha, "b".repeat(40));
  assert.equal(response.value.source.sha256, "a".repeat(64));
  assert.equal(response.value.source.normalizedSha256, "c".repeat(64));
  assert.equal(createCalls[0].request, req, "write drain must exclude the preparing HTTP request itself");
  assert.equal(auditCalls[0].action, "backup.source_prepare");
  await assert.rejects(fs.stat(stage), { code: "ENOENT" });
  fail = true;
  await assert.rejects(handler(req, {}), /synthetic_failure/);
  await assert.rejects(fs.stat(stage), { code: "ENOENT" });
});

test("unsupported or differently-versioned source is rejected before backup creation and staging is removed", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "source-unsupported-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let created = false;
  let version = "different";
  const stage = path.join(root, ".source-fixture");
  const handler = route({
    resolver: {
      async resolve() {
        await fs.mkdir(stage);
        return { archive: path.join(stage, "source.tar.gz"), sha256: "a".repeat(64) };
      }
    },
    normalizer: {
      async normalize() {
        if (version === null) throw new Error("Recovery source package version missing");
        return { applicationVersion: version };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async create() {
        created = true;
      }
    },
    audit: {
      async record() {
        throw new Error("unexpected audit success");
      }
    }
  });
  for (version of ["different", null]) {
    await assert.rejects(
      handler({ body: { sourceReference: "owner/repo@main" } }, {}),
      error => error.statusCode === 409 && error.i18nKey === "admin.backup_source_archive_unsupported"
    );
    assert.equal(created, false);
    await assert.rejects(fs.stat(stage), { code: "ENOENT" });
  }
});

test("a source-reference lease lost after capture reports the published ID rather than claiming no backup exists", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "source-publish-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stage = path.join(root, ".source-fixture"),
    id = "2026-01-01T00-00-00-000Z-123456";
  const handler = route({
    resolver: {
      async withReferenceLease(_root, work) {
        await work({ assert() {} });
        throw new AppError(409, "admin.backup_busy");
      },
      async resolve() {
        await fs.mkdir(stage);
        return { archive: path.join(stage, "download"), sha256: "a".repeat(64) };
      }
    },
    normalizer: {
      async normalize() {
        return {
          archive: path.join(stage, "normalized"),
          sha256: "b".repeat(64),
          applicationVersion: require("../../package.json").version
        };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async create() {
        return { id };
      }
    },
    audit: { async record() {} }
  });
  await assert.rejects(handler({ body: { sourceReference: "owner/repo@main" }, user: { _id: "owner" } }, {}), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    assert.equal(error.publishedBackupId, id);
    assert.equal(error.cause.i18nKey, "admin.backup_busy");
    return true;
  });
  await assert.rejects(fs.stat(stage), { code: "ENOENT" });
});

test("an outer lease release failure cannot hide an ID reported by the capture lease", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "source-release-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stage = path.join(root, ".source-fixture"),
    id = "2026-01-01T00-00-00-000Z-123456";
  const failure = new AppError(409, "admin.backup_publish_unconfirmed", { id });
  failure.publishedBackupId = id;
  const releaseFailure = new Error("synthetic_source_lease_release_failure");
  const handler = route({
    resolver: {
      async withReferenceLease(_root, work) {
        try {
          return await work({ assert() {} });
        } finally {
          throw releaseFailure;
        }
      },
      async resolve() {
        await fs.mkdir(stage);
        return { archive: path.join(stage, "download"), sha256: "a".repeat(64) };
      }
    },
    normalizer: {
      async normalize() {
        return {
          archive: path.join(stage, "normalized"),
          sha256: "b".repeat(64),
          applicationVersion: require("../../package.json").version
        };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async create() {
        throw failure;
      }
    },
    audit: {
      async record() {
        assert.fail("no successful audit expected");
      }
    }
  });
  await assert.rejects(handler({ body: { sourceReference: "owner/repo@main" }, user: { _id: "owner" } }, {}), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    assert.equal(error.publishedBackupId, id);
    assert.equal(error.cause, releaseFailure);
    return true;
  });
  await assert.rejects(fs.stat(stage), { code: "ENOENT" });
});
