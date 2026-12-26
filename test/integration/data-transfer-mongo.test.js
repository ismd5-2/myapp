const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Role = require("../../models/PermissionRole");
const Feature = require("../../models/FeatureFlag");
const Layout = require("../../models/SiteLayout");
const Plan = require("../../models/DataTransferPlan");
const Task = require("../../models/SystemTask");
const Audit = require("../../models/AuditLog");
const services = require("../../services");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "data transfer validates safe JSON, previews without writes, scopes ownership, CAS, single use, draft layout and audit/tasks",
  {
    timeout: 90000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") && "requires disposable app_ci"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_data_transfer" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const sockets = [];
    const bundle = resources => ({ format: "core-data", version: 1, resources });
    const flag = (key, name = "Imported") => ({
      key,
      name,
      description: "",
      enabled: true,
      rollout: 55,
      roles: [],
      users: []
    });
    const path = "/api/admin/core/data-transfer";
    try {
      await new Promise(resolve => server.once("listening", resolve));
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      await Promise.all([Config.init(), Role.init(), Feature.init(), Plan.init()]);
      services.realtime.init(server);
      const [owner, other, reader, limited] = await User.create(
        ["owner", "other", "reader", "limited"].map(name => ({
          name,
          username: "transfer_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: ["owner", "other"].includes(name) ? "admin" : "user",
          permissions: {
            admin: name === "reader" ? ["transfer.read", "features.read"] : name === "limited" ? ["transfer.write"] : []
          },
          settings: { loginAlerts: false }
        }))
      );
      const clients = [];
      for (const user of [owner, other, reader, limited]) {
        const session = await services.auth.createSession(user, { get: () => "Transfer test", ip: "127.0.0.1" });
        const client = await httpClient("http://127.0.0.1:" + server.address().port, session.token);
        client.live = await socketClient("http://127.0.0.1:" + server.address().port, session.token, services.realtime);
        sockets.push(client.live);
        clients.push(client);
      }
      const [admin, outsider, read, noResource] = clients;
      await Config.create([
        { key: "site_keywords", value: "original", type: "string", public: true },
        { key: "smtp_password", value: "do-not-export-secret", type: "string" },
        { key: "opaque_provider", value: { secret: "nested-private" }, type: "object" }
      ]);
      await Role.create({ key: "system-role", name: "Built in", builtIn: true, grants: ["system.read"] });
      const removed = await services.featureFlags.save(flag("deleted-flag"));
      await services.trash.discard("core.features", { _id: removed._id }, { user: owner });
      const exported = await admin.request(path + "/export", "POST", {
        resources: ["configs", "roles", "features", "site", "layout"]
      });
      assert.equal(exported.status, 200);
      assert.equal(exported.payload.data.format, "core-data");
      assert.equal(JSON.stringify(exported).includes("do-not-export-secret"), false);
      assert.equal(JSON.stringify(exported).includes("nested-private"), false);
      assert.equal(exported.payload.data.resources.features.length, 0);
      assert.equal(exported.payload.data.resources.roles.length, 0);
      assert.equal(exported.payload.data.resources.configs.length, 1);
      assert.deepEqual(
        (await read.request(path)).payload.data.resources.map(row => row.key),
        ["features"]
      );
      assert.equal((await read.request(path + "/export", "POST", { resources: ["features"] })).status, 200);
      assert.equal((await read.request(path + "/export", "POST", { resources: ["configs"] })).status, 403);
      assert.equal(
        (await read.request(path + "/preview", "POST", bundle({ features: [flag("read-denied")] }))).status,
        403
      );
      assert.equal(
        (await noResource.request(path + "/preview", "POST", bundle({ features: [flag("scope-denied")] }))).status,
        403
      );
      for (const resources of [
        { configs: [{ key: "smtp_password", value: "plaintext" }] },
        { features: [{ ...flag("secret-field"), token: "plaintext" }] },
        { roles: [{ key: "system-role", name: "Override", grants: [] }] },
        { features: [flag("deleted-flag")] },
        { features: [flag("duplicate"), flag("DUPLICATE")] },
        { roles: [{ key: "bad-role", name: "Role", grants: ["unknown.write"] }] },
        { layout: [{ key: "site", header: { enabled: true, html: "<script>bad</script>", mode: "full" } }] }
      ]) {
        const result = await admin.request(path + "/preview", "POST", bundle(resources));
        assert.equal(result.status, 200);
        assert.equal(result.payload.data.valid, false);
        assert.equal(result.payload.data.id, undefined);
      }
      assert.equal(await Plan.countDocuments(), 0);
      assert.equal(
        (await admin.request(path + "/preview", "POST", { ...bundle({ features: [flag("version")] }), version: 2 }))
          .status,
        400
      );
      const largeBundle = bundle({ features: Array.from({ length: 501 }, (_, i) => flag("large-" + i)) });
      const large = await admin.request(path + "/preview", "POST", largeBundle);
      assert.equal(large.status, 200);
      assert.equal(large.payload.data.valid, true);
      await Plan.deleteOne({ _id: large.payload.data.id });
      await User.updateOne(
        { _id: limited._id },
        { $set: { "permissions.admin": ["transfer.write", "features.write"] } }
      );
      services.user.remove(String(limited._id));
      assert.equal((await noResource.request(path + "/preview", "POST", largeBundle)).status, 400);
      const source = bundle({
        configs: [{ key: "site_keywords", value: "imported keywords" }],
        site: [
          {
            ...exported.payload.data.resources.site[0],
            appName: "Imported Website",
            announcementEnabled: true,
            announcementTitle: "Imported news"
          }
        ],
        roles: [{ key: "imported-role", name: "Imported role", description: "", grants: ["features.read"] }],
        features: [flag("imported-flag")],
        layout: [
          {
            key: "site",
            header: {
              enabled: true,
              html: '<p onclick="alert(1)">Imported header<script>bad</script></p>',
              mode: "safe"
            },
            footer: { enabled: false, html: "<p>Footer</p>", mode: "safe" },
            homepage: { enabled: true, html: "<h1>Homepage</h1>", mode: "safe" }
          }
        ]
      });
      const originalLayout = await require("../../services/siteLayout").get();
      const preview = (await admin.request(path + "/preview", "POST", source)).payload.data;
      assert.equal(preview.valid, true);
      // 1 config + 10 site fields + mirrored title + role/feature/layout.
      assert.equal(preview.summary.total, 15);
      assert.equal(await Feature.countDocuments({ key: "imported-flag" }), 0);
      assert.equal((await Config.findOne({ key: "site_keywords" }).lean()).value, "original");
      assert.equal(preview.items.find(row => row.resource === "layout").after.header.html.includes("onclick"), false);
      assert.equal((await outsider.request(path + "/" + preview.id + "/apply", "POST", {})).status, 409);
      const applied = await admin.request(path + "/" + preview.id + "/apply", "POST", {});
      assert.equal(applied.status, 200);
      assert.equal(applied.payload.data.applied, 15);
      assert.equal((await Config.findOne({ key: "site_time_zone" }).lean()).value, source.resources.site[0].timeZone);
      assert.equal(
        (await Config.findOne({ key: "site_date_time_format" }).lean()).value,
        source.resources.site[0].dateTimeFormat
      );
      assert.equal(
        (await Config.findOne({ key: "site_announcement_format" }).lean()).value,
        source.resources.site[0].announcementFormat
      );
      assert.equal((await admin.request(path + "/" + preview.id + "/apply", "POST", {})).status, 409);
      const state = (await services.siteLayout?.get?.()) || (await require("../../services/siteLayout").get());
      assert.match(state.draft.header.html, /Imported header/);
      assert.equal(state.published.header.html, originalLayout.published.header.html);
      assert.equal(
        services.featureFlags.enabled("imported-flag", { userId: owner._id }),
        parseInt(
          require("node:crypto")
            .createHash("sha256")
            .update("imported-flag:" + owner._id)
            .digest("hex")
            .slice(0, 8),
          16
        ) %
          100 <
          55
      );
      assert.equal(
        services.permissionEngine.can({ role: "user", permissions: { roles: ["imported-role"] } }, "features.read"),
        true
      );
      await until(() => admin.live.events.some(([name]) => name === "account:data-transfer"));
      assert.equal(
        outsider.live.events.some(([name]) => name === "account:data-transfer"),
        false
      );
      assert.equal((await outsider.request(path + "/history")).payload.data.total, 0);
      const filtered = await admin.request(path + "/history?q=success&page=1&limit=1");
      assert.ok(filtered.payload.data.total >= 1);
      assert.equal(filtered.payload.data.items[0].state, "success");
      assert.equal((await admin.request(path + "/history?q=not-a-transfer-state")).payload.data.total, 0);
      assert.equal((await outsider.request(path + "/history?q=success")).payload.data.total, 0);
      assert.equal((await Plan.findById(preview.id).select("+entries").lean()).entries, undefined);
      assert.equal(services.siteSettings.get().appName, "Imported Website");
      assert.equal(services.siteSettings.get().announcement.title, "Imported news");
      const unchangedBundle = await services.dataTransfer.exportBundle({ user: owner }, ["features"]);
      const unchanged = await services.dataTransfer.preview({ user: owner }, unchangedBundle);
      assert.equal(unchanged.summary.unchanged, 1);
      assert.equal((await services.dataTransfer.apply({ user: owner }, unchanged.id)).applied, 0);
      const existingId = (await Feature.findOne({ key: "imported-flag" }).lean())._id;
      const editing = await services.dataTransfer.preview(
        { user: owner },
        bundle({ features: [flag("imported-flag", "Updated flag")] })
      );
      assert.equal((await services.dataTransfer.apply({ user: owner }, editing.id)).applied, 1);
      assert.equal(String((await Feature.findOne({ key: "imported-flag" }).lean())._id), String(existingId));
      await User.updateOne(
        { _id: limited._id },
        { $set: { "permissions.admin": ["transfer.write", "features.write"] } }
      );
      services.user.remove(limited._id);
      const granted = (
        await noResource.request(path + "/preview", "POST", bundle({ features: [flag("permission-rechecked")] }))
      ).payload.data;
      assert.equal(granted.valid, true);
      await User.updateOne({ _id: limited._id }, { $set: { "permissions.admin": ["transfer.write"] } });
      services.user.remove(limited._id);
      assert.equal((await noResource.request(path + "/" + granted.id + "/apply", "POST", {})).status, 403);
      assert.equal(await Feature.countDocuments({ key: "permission-rechecked" }), 0);
      const stale = await services.dataTransfer.preview(
        { user: owner },
        bundle({ features: [flag("must-not-create"), flag("imported-flag", "Stale")] })
      );
      await services.featureFlags.save(flag("imported-flag", "Concurrent update"));
      assert.equal((await admin.request(path + "/" + stale.id + "/apply", "POST", {})).status, 409);
      assert.equal(
        await Feature.countDocuments({ key: "must-not-create" }),
        0,
        "preflight catches later stale rows before any writes"
      );
      const expiring = await services.dataTransfer.preview(
        { user: owner },
        bundle({ features: [flag("expired-flag")] })
      );
      await Plan.updateOne({ _id: expiring.id }, { $set: { expiresAt: new Date(0) } });
      assert.equal((await admin.request(path + "/" + expiring.id + "/apply", "POST", {})).status, 409);
      const racing = await services.dataTransfer.preview({ user: owner }, bundle({ features: [flag("racing-flag")] }));
      const race = await Promise.all([
        admin.request(path + "/" + racing.id + "/apply", "POST", {}),
        admin.request(path + "/" + racing.id + "/apply", "POST", {})
      ]);
      assert.equal(race.filter(row => row.status === 200).length, 1);
      assert.equal(await Feature.countDocuments({ key: "racing-flag" }), 1);
      const csvPath = path + "/preview-csv";
      const header = "key,name,description,enabled,rollout\r\n";
      assert.equal((await read.request(csvPath, "POST", { csv: header })).status, 403);
      const badCsv = await admin.request(csvPath, "POST", {
        csv:
          header +
          'csv-quoted,"Flag, one","line 1\nline 2",true,30\nCSV-QUOTED,Duplicate,,false,10\n' +
          "csv-invalid,Bad row,,unrecognized,10\n,,,,"
      });
      assert.equal(badCsv.status, 200);
      assert.equal(badCsv.payload.data.valid, false);
      assert.deepEqual(
        badCsv.payload.data.errors.map(item => item.row).sort((a, b) => a - b),
        [4, 5, 6]
      );
      assert.equal(badCsv.payload.data.id, undefined);
      assert.equal(await Feature.countDocuments({ key: /^csv-/ }), 0);
      await services.featureFlags.save({ ...flag("csv-current"), roles: ["operator"], users: [String(owner._id)] });
      const oldCsvFlag = await Feature.findOne({ key: "csv-current" });
      const csvPlan = (
        await admin.request(csvPath, "POST", {
          csv:
            "\uFEFF" +
            header +
            'csv-current,"Đợt, thử","Có ""trích dẫn""\nDòng hai",false,12.5\r\n' +
            "csv-new,Cờ mới,,true,50"
        })
      ).payload.data;
      assert.equal(csvPlan.valid, true);
      assert.equal(csvPlan.items[0].after.description, 'Có "trích dẫn"\nDòng hai');
      assert.equal((await Feature.findById(oldCsvFlag._id)).name, oldCsvFlag.name);
      assert.equal((await admin.request(path + "/" + csvPlan.id + "/apply", "POST", {})).status, 200);
      const currentCsvFlag = await Feature.findById(oldCsvFlag._id);
      assert.equal(currentCsvFlag.revision, oldCsvFlag.revision + 1);
      assert.deepEqual([...currentCsvFlag.roles], ["operator"]);
      assert.deepEqual(currentCsvFlag.users.map(String), [String(owner._id)]);
      const bySearch = await read.request(path + "/export", "POST", {
        resources: ["features"],
        filter: { q: "đợt, thử" }
      });
      assert.equal(bySearch.status, 200);
      assert.deepEqual(
        bySearch.payload.data.resources.features.map(row => row.key),
        ["csv-current"]
      );
      assert.equal(
        (await noResource.request(path + "/export", "POST", { resources: ["features"], filter: { q: "csv" } })).status,
        403
      );
      // A race after preflight must stop with an accurate partial result, without rolling back unrelated writes.
      const partial = await services.dataTransfer.preview(
        { user: owner },
        bundle({ features: [flag("partial-first"), flag("imported-flag", "Partial update")] })
      );
      const originalUpdate = Feature.updateOne;
      Feature.updateOne = async (filter, update, options) => {
        await originalUpdate.call(Feature, { key: "imported-flag" }, { $set: { name: "Racing value" } });
        return originalUpdate.call(Feature, filter, update, options);
      };
      try {
        assert.equal((await admin.request(path + "/" + partial.id + "/apply", "POST", {})).status, 409);
      } finally {
        Feature.updateOne = originalUpdate;
      }
      const failed = await Plan.findById(partial.id).lean();
      assert.equal(failed.state, "failed");
      assert.equal(failed.summary.applied, 1);
      assert.equal(await Feature.countDocuments({ key: "partial-first" }), 1);
      assert.equal((await Task.findById(failed.taskId).lean()).status, "failed");
      assert.match((await Task.findById(failed.taskId).lean()).message, /applied 1/);
      const audits = await Audit.find({ resource: "data_transfer" }).lean();
      for (const action of [
        "data_transfer.export",
        "data_transfer.preview",
        "data_transfer.import",
        "data_transfer.import_failed"
      ])
        assert.ok(
          audits.some(row => row.action === action),
          action
        );
      assert.equal(
        JSON.stringify(audits).includes("imported keywords"),
        false,
        "audit stores counts and references, not values"
      );
      await Feature.insertMany(Array.from({ length: 501 }, (_, i) => flag("export-limit-" + i)));
      const largeExport = await admin.request(path + "/export", "POST", { resources: ["features"] });
      assert.equal(largeExport.status, 200);
      assert.ok(largeExport.payload.data.resources.features.length > 500);
      assert.equal((await read.request(path + "/export", "POST", { resources: ["features"] })).status, 413);
      const interrupted = await Plan.create({
        actor: owner._id,
        state: "applying",
        entries: [{ value: "must-clear" }],
        summary: { applied: 2 },
        expiresAt: new Date(Date.now() + 600000)
      });
      await services.dataTransfer.init();
      assert.equal((await Plan.findById(interrupted._id).lean()).state, "failed");
      assert.equal((await Plan.findById(interrupted._id).select("+entries").lean()).entries, undefined);
      assert.equal(await Layout.countDocuments(), 1);
    } finally {
      sockets.forEach(socket => socket.ws.close());
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
