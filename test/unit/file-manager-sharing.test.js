const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("File Manager sharing UI and public client parse and expose compact Metronic controls", () => {
  const managerUi = read("examples/addons/file-manager/assets/file-manager.js");
  const publicUi = read("examples/addons/file-manager/assets/public-files-share.js");

  assert.doesNotThrow(() => new Function(managerUi));
  assert.doesNotThrow(() => new Function(publicUi));

  assert.match(managerUi, /\/share\/files\//);
  assert.match(managerUi, /data-share-slug/);
  assert.match(managerUi, /data-share-protected/);
  assert.match(managerUi, /data-share-password/);
  assert.match(managerUi, /btn btn-sm/);
  assert.match(managerUi, /Modal/);

  assert.match(publicUi, /data-public-files-share/);
  assert.match(publicUi, /\/download\//);
  assert.match(publicUi, /currentPassword/);
  assert.match(publicUi, /response\.blob/);
});

test("File Manager public routes keep private and public downloads separated", () => {
  const router = read("examples/addons/file-manager/routers/index.js");
  const index = read("routers/index.js");

  assert.match(router, /router\.use\(auth/);
  assert.match(router, /publicPages\.use\(rateLimit/);
  assert.match(router, /publicShares\.verifyPassword/);
  assert.match(router, /files\.sharedFile/);
  assert.match(router, /Content-Security-Policy/);
  assert.match(router, /application\/octet-stream/);
  assert.match(index, /addons\/native/);
  const manifest = JSON.parse(read("examples/addons/file-manager/addon.json"));
  assert.ok(manifest.native.routes.some(route => route.public && route.prefix === "/share/files"));
});

test("File Manager sample declares sharing and orphan cleanup without broad storage access", () => {
  const manifest = JSON.parse(read("examples/addons/file-manager/addon.json"));
  assert.equal(manifest.version, "1.5.1");
  assert.deepEqual(manifest.permissions, ["public:share", "cron:manage"]);
});

test("orphan cleanup checks both leases and rechecks expiry before deleting a blob", async () => {
  const rows = Array.from({ length: 103 }, (_, i) => ({ _id: i, blob: i, owner: i }));
  const deleted = [],
    chunks = [],
    files = [];
  let valid = true,
    lostAt = -1;
  const task = {
    assertLease() {
      if (!valid) throw new Error("expired timer");
    }
  };
  const api = require("../../examples/addons/file-manager/services/uploads")({
    services: {
      manager: {
        async withDataLock(_, owner, fn) {
          if (owner === 0) throw Object.assign(new Error(), { statusCode: 409, i18nKey: "addons.busy" });
          await fn({
            assert() {
              if (owner === lostAt) throw new Error("lost owner");
            }
          });
        }
      }
    },
    models: {
      ManagedUpload: {
        find() {
          return { limit: n => ({ lean: () => rows.slice(0, n) }) };
        },
        exists: q => q._id !== 1 && q.expiresAt.$lte instanceof Date,
        deleteOne(q) {
          deleted.push(q._id);
          rows.splice(
            rows.findIndex(r => r._id === q._id),
            1
          );
        }
      },
      ManagedFile: { exists: q => q.blob === 2 }
    },
    mongoose: {
      connection: {
        db: {
          collection: () => ({
            deleteMany(q) {
              chunks.push(q.files_id);
              if (q.files_id === 4 && chunks.length === 2) valid = false;
            },
            deleteOne(q) {
              files.push(q._id);
            }
          })
        }
      }
    }
  });
  await assert.rejects(api.cleanup(task), /expired timer/);
  assert.deepEqual(deleted, [2, 3]);
  assert.deepEqual(files, [3]);
  assert.deepEqual(chunks, [3, 4]);
  valid = true;
  lostAt = 4;
  await assert.rejects(api.cleanup(task), /lost owner/);
  lostAt = -1;
  await api.cleanup(task);
  await api.cleanup(task);
  assert.deepEqual(
    rows.map(r => r._id),
    [0, 1]
  );
  assert.equal(files.length, 100);
  assert.equal(new Set(files).size, 100);
});

test("GridFS downloads release the response listeners and stop reading when the client disconnects", async () => {
  const { PassThrough, Writable } = require("node:stream");
  const { once } = require("node:events");
  for (const mode of ["complete", "disconnect", "source error"]) {
    const source = new PassThrough();
    const received = [];
    const response = new Writable({
      write(chunk, _, done) {
        received.push(chunk);
        done();
      }
    });
    response.set = response.attachment = response.type = () => response;
    const api = require("../../examples/addons/file-manager/services/uploads")({
      services: {},
      models: {},
      mongoose: {
        connection: {},
        mongo: {
          GridFSBucket: class {
            openDownloadStream() {
              return source;
            }
          }
        }
      }
    });
    const download = api.send({ blob: "blob", name: "sample", bytes: 4 }, response);
    if (mode === "complete") {
      source.end("data");
      await download;
      assert.equal(Buffer.concat(received).toString(), "data");
    } else if (mode === "disconnect") {
      const closed = once(source, "close");
      source.write("da");
      response.destroy();
      await download;
      await closed;
    } else {
      source.destroy(new Error("read failed"));
      await assert.rejects(download, /read failed/);
      const closed = once(response, "close");
      response.destroy();
      await closed;
    }
    assert.ok(source.destroyed);
    for (const name of ["close", "finish", "error", "drain"])
      assert.equal(response.listenerCount(name), 0, mode + " " + name);
  }
});
