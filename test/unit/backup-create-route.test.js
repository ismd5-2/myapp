"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const AppError = require("../../services/appError");

const source = fs.readFileSync(path.join(__dirname, "../../routers/adminBackups.js"), "utf8");
const start = source.indexOf('router.post("/backups", async (req, res) => {');
const end = source.indexOf('router.post("/backups/prune",', start);
assert.ok(start > 0 && end > start);
const backupId = "2026-01-01T00-00-00-000Z-123456";

function route(services) {
  let handler;
  new Function("router", "services", "AppError", source.slice(start, end))(
    {
      post(_path, fn) {
        handler = fn;
      }
    },
    services,
    AppError
  );
  return handler;
}

test("manual backup reports its ID if final task progress, task success or audit fails after publication", async () => {
  for (const failure of ["progress", "task-success", "audit"]) {
    const original = new Error("synthetic_" + failure);
    const req = { user: { _id: "owner" } };
    const handler = route({
      systemTasks: {
        async run(_info, work) {
          const value = await work({
            async update(progress) {
              if (failure === "progress" && progress.stage === "finalizing") throw original;
            }
          });
          if (failure === "task-success") throw original;
          return value;
        }
      },
      backup: {
        async create(options) {
          assert.equal(options.request, req);
          return { id: backupId };
        }
      },
      audit: {
        async record() {
          if (failure === "audit") throw original;
        }
      }
    });
    await assert.rejects(handler(req, {}), error => {
      assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
      assert.equal(error.publishedBackupId, backupId);
      assert.equal(error.vars.id, backupId);
      assert.equal(error.cause, original);
      return true;
    });
  }
});

test("manual backup preserves a known publication error and does not invent an ID before capture", async () => {
  const prior = new AppError(409, "admin.backup_publish_unconfirmed", { id: backupId });
  prior.publishedBackupId = backupId;
  for (const failure of [new Error("not_published"), prior]) {
    const handler = route({
      systemTasks: {
        async run(_info, work) {
          return work({ async update() {} });
        }
      },
      backup: {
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
    await assert.rejects(handler({ user: { _id: "owner" } }, {}), error => error === failure);
  }
});
