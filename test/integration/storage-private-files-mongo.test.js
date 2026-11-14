const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const shares = require("../../services/addons/publicShares");
const manager = require("../../services/addons/manager");
const AppError = require("../../services/appError");
const validation = require("../../services/validation");
const Share = require("../../models/AddonPublicShare");
test(
  "R7 actual private file routes enforce owner, serialized quota, folder bounds, password and expiry",
  { skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || ""), timeout: 30000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_r7_private_files" });
    await mongoose.connection.dropDatabase();
    const owner = new mongoose.Types.ObjectId(),
      other = new mongoose.Types.ObjectId();
    const host = {
      mongoose,
      model: (name, schema, collection) => mongoose.model("R7" + name, schema, collection),
      express,
      models: {},
      limits: { get: (_key, fallback) => fallback },
      middleware: {
        auth: (req, res, next) => {
          req.user = { _id: req.get("x-test-owner") || String(owner) };
          next();
        },
        rateLimit: () => (req, res, next) => next()
      },
      services: {
        AppError,
        validation,
        publicShares: shares,
        audit: { record: async () => {} },
        backgroundWrites: require("../../services/backgroundWrites"),
        manager: {
          withLock: manager.withLock,
          withDataLock: manager.withDataLock,
          assertLease: manager.assertLease,
          get: async () => ({ enabled: true, manifest: { name: "File Manager" } }),
          allowed: () => true
        }
      },
      view: { page: () => (req, res) => res.send("share") }
    };
    host.models.ManagedFile = require("../../examples/addons/file-manager/models/ManagedFile")(host);
    host.models.ManagedUpload = require("../../examples/addons/file-manager/models/ManagedUpload")(host);
    host.service = require("../../examples/addons/file-manager/services/files")(host);
    host.uploads = require("../../examples/addons/file-manager/services/uploads")(host);
    const routes = require("../../examples/addons/file-manager/routers")(host),
      File = host.models.ManagedFile;
    await Promise.all([
      File.init(),
      Share.init(),
      host.models.ManagedUpload.init(),
      require("../../models/AddonLock").init(),
      require("../../models/OperationLock").init()
    ]);
    const app = express();
    app.use(express.json(), (req, res, next) => {
      res.apiSuccess = (data, status = 200) => res.status(status).json({ data });
      next();
    });
    app.use("/files", routes.api);
    app.use("/share/files", routes.publicPages);
    app.use((error, req, res, next) =>
      res.status(error.statusCode || 500).json({ key: error.i18nKey || error.message })
    );
    const server = app.listen(0, "127.0.0.1");
    try {
      if (!server.listening) await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      async function request(url, method = "GET", body, as = owner) {
        const response = await fetch(base + url, {
          method,
          headers: { "content-type": "application/json", "x-test-owner": String(as) },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
        return {
          status: response.status,
          data: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text()
        };
      }
      async function upload(name, body, as = owner) {
        const response = await fetch(base + "/files/upload", {
          method: "POST",
          headers: { "content-type": "application/octet-stream", "x-file-name": name, "x-test-owner": String(as) },
          body
        });
        return { status: response.status, data: await response.json() };
      }
      const uploaded = await upload("private.bin", Buffer.from("private-owner-bytes"));
      assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
      const id = uploaded.data.data._id;
      assert.equal("data" in uploaded.data.data, false);
      assert.equal((await request("/files/" + id + "/download", "GET", undefined, other)).status, 404);
      assert.equal((await request("/files/" + id, "PATCH", { name: "stolen.bin" }, other)).status, 404);
      assert.equal((await request("/files/" + id + "/share", "POST", { slug: "stolen" }, other)).status, 404);
      assert.equal((await request("/files/" + id + "/download")).data, "private-owner-bytes");
      const expiresAt = new Date(Date.now() + 3600000).toISOString();
      let response = await request("/files/" + id + "/share", "POST", {
        slug: "r7-private",
        passwordMode: "set",
        password: "owner-password",
        expiresAt
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.expiresAt, expiresAt);
      assert.equal((await request("/share/files/r7-private/download/" + id)).status, 401);
      assert.equal((await request("/share/files/r7-private/unlock", "POST", { password: "wrong" })).status, 401);
      assert.equal(
        (await request("/share/files/r7-private/download/" + id, "POST", { password: "owner-password" })).data,
        "private-owner-bytes"
      );
      const unrelated = await upload("other.bin", Buffer.from("other-owner"), other);
      assert.equal(
        (
          await request("/share/files/r7-private/download/" + unrelated.data.data._id, "POST", {
            password: "owner-password"
          })
        ).status,
        404
      );
      await Share.updateOne({ _id: "file-manager:r7-private" }, { $set: { expiresAt: new Date(0) } });
      assert.equal(
        (await request("/share/files/r7-private/unlock", "POST", { password: "owner-password" })).status,
        404
      );
      assert.equal(
        await shares.verifyPassword(await Share.findById("file-manager:r7-private").lean(), "owner-password"),
        false
      );
      assert.equal((await request("/files/" + id + "/download")).status, 200);
      assert.equal(
        (await request("/files/" + id + "/share", "POST", { slug: "r7-private", expiresAt: "bad-date" })).status,
        400
      );
      assert.equal(
        (await request("/files/" + id + "/share", "POST", { slug: "r7-private", expiresAt: new Date(0).toISOString() }))
          .status,
        400
      );
      response = await request("/files/" + id + "/share", "POST", {
        slug: "r7-private",
        passwordMode: "keep",
        expiresAt: null
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.protected, true);
      assert.equal(
        (await request("/share/files/r7-private/download/" + id, "POST", { password: "owner-password" })).status,
        200
      );
      const folder = await request("/files/folders", "POST", { name: "shared-folder" });
      const nested = await manager.withDataLock("file-manager", owner, () =>
        host.service.create(owner, { name: "nested.bin", folder: "shared-folder" }, Buffer.from("nested"))
      );
      await request("/files/" + folder.data.data._id + "/share", "POST", { slug: "r7-folder" });
      assert.equal((await request("/share/files/r7-folder/download/" + nested._id)).status, 200);
      assert.equal((await request("/share/files/r7-folder/download/" + id)).status, 404);
      // Metadata seeds the quota boundary without allocating 100 MiB of memory.
      await File.deleteMany({ owner });
      await File.create({ owner, name: "quota-seed", bytes: host.service.MAX_TOTAL - 3, data: Buffer.from("seed") });
      const racing = await Promise.all([upload("race-a", Buffer.from("aa")), upload("race-b", Buffer.from("bb"))]);
      assert.equal(racing.filter(r => r.status === 201).length, 1);
      assert.equal(racing.filter(r => r.status === 409).length, 1);
      assert.equal((await upload("over-quota", Buffer.from("xx"))).status, 413);
      assert.equal((await host.service.list(owner)).quota.bytes, host.service.MAX_TOTAL - 1);
      assert.equal((await upload("oversized", Buffer.alloc(host.service.MAX_FILE + 1))).status, 413);
      assert.equal((await request("/files", "GET", undefined, other)).data.data.items.length, 1);
      const countOwner = new mongoose.Types.ObjectId();
      await File.insertMany(
        Array.from({ length: 200 }, (_, i) => ({ owner: countOwner, name: "entry-" + i, kind: "folder" }))
      );
      assert.equal((await request("/files/folders", "POST", { name: "over-count" }, countOwner)).status, 409);
      const items = await File.find({}).select("+data").lean();
      assert.ok(items.some(item => item.data));
    } finally {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
