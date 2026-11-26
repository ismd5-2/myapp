"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const AppError = require("../../services/appError");

const source = require("node:fs").readFileSync(path.join(__dirname, "../../routers/admin.js"), "utf8");
const start = source.indexOf('router.post("/backups/source-deploy",');
const end = source.indexOf('router.post(\n  "/backups/disaster-recovery/drill",', start);
assert.ok(start > 0 && end > start);

function route({ resolver, backup, audit }) {
  let handler;
  const modules = {
    "../services/backupSourceResolver": resolver,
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
        await fs.mkdir(stage);
        await fs.writeFile(archive, "synthetic");
        return { archive, reference: "owner/repo", ref: "main", sha256: "a".repeat(64) };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async verifyArchive(file, options) {
        assert.equal(file, archive);
        assert.equal(options.kind, "source");
        assert.equal(options.extract, true);
        return { applicationVersion: require("../../package.json").version };
      },
      async create(options) {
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
  const req = { body: { sourceReference: "owner/repo@main", scope: "database" }, user: { _id: "owner" } };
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
        return { archive: path.join(stage, "source.tar.gz") };
      }
    },
    backup: {
      BACKUP_ROOT: root,
      async verifyArchive() {
        if (version === null) throw new Error("Recovery source package version missing");
        return { applicationVersion: version };
      },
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
