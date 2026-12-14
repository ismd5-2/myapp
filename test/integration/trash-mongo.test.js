const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const FeatureFlag = require("../../models/FeatureFlag");
const Resource = require("../../models/TrashResource");
const Audit = require("../../models/AuditLog");
const services = require("../../services");
const mongoUri = process.env.TRASH_TEST_MONGO_URI || process.env.MONGO_URI || "";
const disposable =
  /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(mongoUri) ||
  mongoUri === "mongodb://127.0.0.1:37186/trash_ci?directConnection=true&replicaSet=qit-ci-pr328-rs";
const native = require("../../services/addons/native");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "trash supports atomic soft delete/restore/purge, permissions, addon ownership, durable registry and retention",
  {
    timeout: 90000,
    skip: !disposable && "requires disposable app_ci"
  },
  async () => {
    await mongoose.connect(mongoUri, { dbName: "app_ci_trash" });
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    const sockets = [];
    let host;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      await FeatureFlag.init();
      await services.trash.init();
      const [writer, reader, limited, owner, other] = await User.create(
        ["writer", "reader", "limited", "owner", "other"].map(name => ({
          name,
          username: "trash_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          permissions: {
            admin:
              name === "writer"
                ? ["trash.write", "features.write"]
                : name === "reader"
                  ? ["trash.read", "features.read"]
                  : name === "limited"
                    ? ["trash.write"]
                    : []
          },
          settings: { loginAlerts: false }
        }))
      );
      const base = "http://127.0.0.1:" + server.address().port,
        clients = [];
      for (const user of [writer, reader, limited, owner, other]) {
        const session = await services.auth.createSession(user, { get: () => "Trash test", ip: "127.0.0.1" });
        const client = await httpClient(base, session.token);
        client.live = await socketClient(base, session.token, services.realtime);
        sockets.push(client.live);
        clients.push(client);
      }
      const [admin, read, noResource, own, outsider] = clients,
        path = "/api/admin/core/trash";
      const flag = await services.featureFlags.save({
        key: "trash-test",
        name: "Original flag",
        enabled: true,
        rollout: 60
      });
      assert.equal((await admin.request("/api/admin/core/features/trash-test", "DELETE")).status, 200);
      assert.equal(await FeatureFlag.countDocuments({ _id: flag._id }), 1, "source retained");
      assert.equal((await services.featureFlags.list()).length, 0);
      assert.equal(services.featureFlags.enabled("trash-test", { userId: writer._id }), false);
      await assert.rejects(
        () => services.featureFlags.save({ key: "trash-test", name: "Collision" }),
        error => error.statusCode === 409
      );
      const state = (await read.request(path)).payload.data;
      assert.equal(state.total, 1);
      const item = state.items[0];
      assert.equal(item.sourceId, String(flag._id));
      assert.equal(item.snapshot.name, "Original flag");
      assert.equal(item.actor, String(writer._id));
      await until(() => read.live.events.some(([event]) => event === "core:trash"));
      assert.equal(
        outsider.live.events.some(([event]) => event === "core:trash"),
        false
      );
      assert.equal((await outsider.request(path)).status, 403);
      assert.equal((await noResource.request(path)).payload.data.total, 0);
      const url = path + "/core.features/" + item.id;
      assert.equal((await read.request(url + "/restore", "POST", {})).status, 403);
      assert.equal((await noResource.request(url + "/restore", "POST", {})).status, 403);
      assert.equal(
        (await own.request("/api/auth/trash/core.features/" + item.id + "/restore", "POST", {})).status,
        403
      );
      const races = await Promise.all([admin.request(url + "/restore", "POST", {}), admin.request(url, "DELETE")]);
      assert.equal(races.filter(result => result.status === 200).length, 1);
      assert.equal(
        (await admin.request(url + "/restore", "POST", {})).status,
        404,
        "old deletion handle cannot act twice"
      );
      if (!(await FeatureFlag.exists({ _id: flag._id })))
        await services.featureFlags.save({ key: "trash-test", name: "Original flag", enabled: true, rollout: 60 });
      const current = (await services.featureFlags.list())[0];
      const removed = await services.trash.discard("core.features", { key: "trash-test" }, { user: writer });
      await services.trash.act({ user: writer }, "core.features", removed.id, "restore");
      assert.equal(String((await services.featureFlags.list())[0]._id), String(current._id));
      assert.equal((await services.featureFlags.list())[0].rollout, 60);
      const second = await services.trash.discard("core.features", { key: "trash-test" }, { user: writer });
      assert.notEqual(second.id, removed.id);
      await assert.rejects(
        () => services.trash.act({ user: writer }, "core.features", removed.id, "purge"),
        error => error.statusCode === 404
      );

      host = native.context({ _id: "trash_fixture" }, "/tmp/trash-fixture");
      const schema = new mongoose.Schema(
        { user: { type: mongoose.Schema.Types.ObjectId, required: true }, title: String, content: String },
        { timestamps: true }
      );
      const Note = host.model("note", schema);
      const adapter = await host.trash.register("notes", {
        model: Note,
        label: "Private notes",
        fields: ["title"],
        ownerField: "user"
      });
      await assert.rejects(
        () => host.trash.register("bad", { model: User, label: "Bad", fields: ["name"], ownerField: "_id" }),
        error => error.statusCode === 403
      );
      const note = await Note.create({ user: owner._id, title: "Owner note", content: "private full content" });
      await assert.rejects(
        () => adapter.discard({ user: other }, note._id),
        error => error.statusCode === 404
      );
      const trashed = await adapter.discard({ user: owner }, note._id);
      assert.equal(await Note.countDocuments(adapter.active(owner._id)), 0);
      const mine = (await own.request("/api/auth/trash")).payload.data;
      assert.equal(mine.total, 1);
      assert.doesNotMatch(JSON.stringify(mine), /private full content/);
      assert.equal((await outsider.request("/api/auth/trash")).payload.data.total, 0);
      const ownPath = "/api/auth/trash/addon%3Atrash_fixture%3Anotes/" + trashed.id;
      assert.equal((await outsider.request(ownPath + "/restore", "POST", {})).status, 404);
      host.release();
      host = null;
      assert.equal((await own.request(ownPath + "/restore", "POST", {})).status, 409);
      assert.equal((await own.request("/api/auth/trash")).payload.data.total, 1, "disabled addon remains visible");
      host = native.context({ _id: "trash_fixture" }, "/tmp/trash-fixture");
      const Again = host.model("note", schema);
      await host.trash.register("notes", {
        model: Again,
        label: "Private notes",
        fields: ["title"],
        ownerField: "user"
      });
      assert.equal((await own.request(ownPath + "/restore", "POST", {})).status, 200);
      assert.equal((await Again.findById(note._id)).content, "private full content");
      assert.equal((await own.request(ownPath, "DELETE")).status, 404);
      // Explicit batch handles, search, resource ACL and failed-task history.
      const SystemTask = require("../../models/SystemTask");
      await User.updateOne({ _id: writer._id }, { $addToSet: { "permissions.admin": "system.write" } });
      const taskAdmin = await User.findById(writer._id);
      const failed = await SystemTask.create({
        kind: "fixture",
        title: "Task [literal] fail",
        status: "failed",
        finishedAt: new Date()
      });
      const running = await SystemTask.create({ kind: "fixture", title: "Still running" });
      await assert.rejects(
        () => services.systemTasks.discardFailed({ user: taskAdmin }, running._id),
        error => error.statusCode === 404
      );
      const taskTrash = await services.systemTasks.discardFailed({ user: taskAdmin }, failed._id);
      assert.ok(!(await services.systemTasks.history()).items.some(item => item.id === String(failed._id)));
      const search = await services.trash.list({ user: taskAdmin }, { q: "[literal]" });
      assert.equal(search.total, 1);
      assert.ok(search.logicalBytes > 0);
      assert.equal(search.items[0].id, taskTrash.id);
      assert.equal((await services.trash.list({ user: reader }, { q: "[literal]" })).total, 0);
      const handles = [{ resource: "core.system-tasks", id: taskTrash.id }];
      await assert.rejects(
        () => services.trash.batch({ user: taskAdmin }, { action: "purge", items: handles }),
        error => error.statusCode === 400
      );
      await assert.rejects(
        () => services.trash.batch({ user: limited }, { action: "restore", items: handles }),
        error => error.statusCode === 403
      );
      await assert.rejects(
        () => services.trash.batch({ user: taskAdmin }, { action: "restore", items: [...handles, ...handles] }),
        error => error.statusCode === 400
      );
      assert.equal(
        (await services.trash.batch({ user: taskAdmin }, { action: "restore", items: handles })).succeeded,
        1
      );
      assert.equal((await services.trash.batch({ user: taskAdmin }, { action: "restore", items: handles })).failed, 1);
      assert.equal((await SystemTask.findById(failed._id)).status, "failed");
      assert.ok((await services.systemTasks.history()).items.some(item => item.id === String(failed._id)));
      const removedAgain = await services.systemTasks.discardFailed({ user: taskAdmin }, failed._id);
      const retentionFilter = services.retention.collectionFilter(
        services.retention.DEFINITIONS.systemTasks,
        new Date(Date.now() + 86400000)
      );
      assert.equal(await SystemTask.countDocuments({ ...retentionFilter, _id: failed._id }), 0);
      assert.equal(
        (
          await services.trash.batch(
            { user: taskAdmin },
            { action: "purge", confirm: "PURGE", items: [{ resource: "core.system-tasks", id: removedAgain.id }] }
          )
        ).succeeded,
        1
      );
      assert.equal(await SystemTask.findById(failed._id), null);
      assert.ok(await SystemTask.findById(running._id));
      const CronJob = require("../../models/CronJob");
      const cronAdmin = { ...taskAdmin.toObject(), role: "admin" };
      const cron = await CronJob.create({ name: "Trash HTTP", task: "http", enabled: true, nextRunAt: new Date() });
      const systemCron = await CronJob.create({ name: "Protected backup", task: "backup" });
      await assert.rejects(
        () => services.trash.discard("core.cron-jobs", { _id: systemCron._id }, { user: cronAdmin }),
        error => error.statusCode === 404
      );
      const cronDeleted = await services.trash.discard("core.cron-jobs", { _id: cron._id }, { user: cronAdmin });
      const archived = await CronJob.findById(cron._id);
      assert.equal(archived.enabled, false);
      assert.ok(archived.archivedAt);
      assert.equal(archived.nextRunAt, null);
      const originalRevision = await services.retention.revision("trash");
      await assert.rejects(
        () => services.trash.savePolicy({ user: reader }, "core.cron-jobs", 60),
        error => error.statusCode === 403
      );
      await services.trash.savePolicy({ user: cronAdmin }, "core.cron-jobs", 60);
      assert.notEqual(await services.retention.revision("trash"), originalRevision);
      await CronJob.collection.updateOne(
        { _id: cron._id },
        { $set: { "_trash.deletedAt": new Date(Date.now() - 31 * 86400000) } }
      );
      assert.equal((await services.retention.estimate("trash")).candidateCount, 0);
      await services.trash.act({ user: cronAdmin }, "core.cron-jobs", cronDeleted.id, "restore");
      const restoredCron = await CronJob.findById(cron._id);
      assert.equal(restoredCron.archivedAt, null);
      assert.equal(restoredCron.enabled, false);
      assert.equal(restoredCron.nextRunAt, null);
      await services.trash.savePolicy({ user: cronAdmin }, "core.cron-jobs", null);
      const Product = require("../../models/CommerceProduct");
      const AffiliatePolicy = require("../../models/AffiliatePolicy");
      const product = await Product.create({
        sku: "trash-digital",
        name: "Trash product",
        kind: "digital",
        price: 10000,
        active: false
      });
      const sold = await Product.create({
        sku: "trash-sold",
        name: "Sold product",
        kind: "digital",
        price: 10000,
        active: false,
        sales: 1
      });
      const liveProduct = await Product.create({
        sku: "trash-live",
        name: "Live product",
        kind: "digital",
        price: 10000,
        active: true
      });
      const addonProduct = await Product.create({
        sku: "trash-addon",
        name: "Addon product",
        kind: "addon",
        price: 10000,
        active: false
      });
      for (const protectedProduct of [sold, liveProduct, addonProduct])
        await assert.rejects(
          () => services.commerce.discardProduct({ user: cronAdmin }, String(protectedProduct._id)),
          error => error.statusCode === 409
        );
      await AffiliatePolicy.collection.insertOne({ _id: String(product._id) });
      await assert.rejects(
        () => services.commerce.discardProduct({ user: cronAdmin }, String(product._id)),
        error => error.statusCode === 409
      );
      await AffiliatePolicy.collection.deleteOne({ _id: String(product._id) });
      const productTrash = await services.commerce.discardProduct({ user: cronAdmin }, String(product._id));
      assert.ok(
        !(await services.commerce.catalog({ user: cronAdmin }, true)).some(row => row.id === String(product._id))
      );
      await assert.rejects(
        () => services.commerce.adminProduct({ user: cronAdmin }, String(product._id)),
        error => error.statusCode === 404
      );
      await services.trash.act({ user: cronAdmin }, "core.products", productTrash.id, "restore");
      assert.equal((await Product.findById(product._id)).active, false);
      const Webhook = require("../../models/WebhookEndpoint");
      const Delivery = require("../../models/WebhookDelivery");
      const endpoint = await services.webhooks.create(
        { name: "Trash endpoint", url: "https://receiver.example.com/hooks", events: ["trash.test"] },
        cronAdmin._id
      );
      const endpointId = endpoint.endpoint._id;
      const oldDelivery = await Delivery.create({
        endpoint: endpointId,
        endpointName: "Trash endpoint",
        event: "trash.test",
        eventId: "old-event",
        url: "https://receiver.example.com/hooks",
        body: "{}",
        dedupeKey: "old-event",
        deliveryGeneration: 0
      });
      const deletedWebhook = await services.webhooks.remove(String(endpointId), { user: cronAdmin });
      const deletedRow = await Webhook.findById(endpointId);
      assert.equal(deletedRow.enabled, false);
      assert.equal(deletedRow.deliveryGeneration, 1);
      assert.equal((await services.webhooks.list()).items.length, 0);
      assert.equal(JSON.stringify(deletedWebhook).includes(endpoint.secret), false);
      await assert.rejects(
        () => services.webhooks.rotate(String(endpointId)),
        error => error.statusCode === 404
      );
      await services.trash.act({ user: cronAdmin }, "core.webhooks", deletedWebhook.id, "restore");
      assert.equal((await Webhook.findById(endpointId)).enabled, false);
      await services.webhooks.update(String(endpointId), { enabled: true });
      assert.equal(
        (await services.webhooks.deliver({ deliveryId: oldDelivery._id }, { attempt: 1, maxAttempts: 3 })).cancelled,
        true
      );
      assert.equal((await Delivery.findById(oldDelivery._id)).status, "cancelled");
      await assert.rejects(
        () => services.webhooks.retry(String(oldDelivery._id)),
        error => error.statusCode === 409
      );
      const Notification = require("../../models/Notification");
      const message = await Notification.create({
        user: owner._id,
        category: "messages",
        title: "Personal message",
        titleKey: "notifications.system_title",
        messageKey: "notifications.system_message",
        readAt: new Date()
      });
      const security = await Notification.create({
        user: owner._id,
        category: "security",
        titleKey: "notifications.system_title",
        messageKey: "notifications.system_message",
        readAt: new Date()
      });
      const unread = await Notification.create({
        user: owner._id,
        category: "messages",
        titleKey: "notifications.system_title",
        messageKey: "notifications.system_message"
      });
      const notificationPath = "/api/notifications/";
      assert.equal((await outsider.request(notificationPath + message._id, "DELETE")).status, 404);
      assert.equal((await own.request(notificationPath + security._id, "DELETE")).status, 404);
      assert.equal((await own.request(notificationPath + unread._id, "DELETE")).status, 404);
      assert.equal((await own.request(notificationPath + message._id, "DELETE")).status, 200);
      assert.ok(
        !(await services.notification.list(owner._id, "vi")).some(item => String(item.id) === String(message._id))
      );
      const personal = (await own.request("/api/auth/trash?resource=core.notifications")).payload.data;
      assert.equal(personal.total, 1);
      assert.equal((await outsider.request("/api/auth/trash?resource=core.notifications")).payload.data.total, 0);
      assert.equal((await admin.request(path + "?resource=core.notifications")).payload.data.total, 0);
      const notificationRestore = "/api/auth/trash/core.notifications/" + personal.items[0].id + "/restore";
      assert.equal((await outsider.request(notificationRestore, "POST", {})).status, 404);
      assert.equal((await own.request(notificationRestore, "POST", {})).status, 200);
      assert.ok(
        (await services.notification.list(owner._id, "vi")).some(item => String(item.id) === String(message._id))
      );
      const Incident = require("../../models/Incident");
      const occurrence = { message: "Trash recurrence fixture", host: "trash-ci", level: "warn" };
      const incident = await services.incidents.capture(occurrence);
      await assert.rejects(
        () => services.incidents.discard({ user: cronAdmin }, incident._id),
        error => error.statusCode === 404
      );
      await services.incidents.setStatus(incident._id, "resolved", cronAdmin._id);
      const removedIncident = await services.incidents.discard({ user: cronAdmin }, incident._id);
      assert.ok(!(await services.incidents.list()).items.some(item => String(item._id) === String(incident._id)));
      await assert.rejects(
        () => services.incidents.setStatus(incident._id, "open"),
        error => error.statusCode === 404
      );
      await services.trash.act({ user: cronAdmin }, "core.incidents", removedIncident.id, "restore");
      assert.equal((await Incident.findById(incident._id)).status, "resolved");
      const archivedIncident = await services.incidents.discard({ user: cronAdmin }, incident._id);
      const recurrence = await services.incidents.capture(occurrence);
      assert.equal(String(recurrence._id), String(incident._id));
      assert.equal(recurrence.status, "open");
      assert.equal(recurrence.count, 2);
      assert.equal(recurrence.episode, 2);
      await assert.rejects(
        () => services.trash.act({ user: cronAdmin }, "core.incidents", archivedIncident.id, "purge"),
        error => error.statusCode === 404
      );
      const Role = require("../../models/PermissionRole");
      const engine = services.permissionEngine;
      const roleAdmin = await User.create({
        name: "Role Admin",
        username: "trash_role_admin",
        email: "role-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const roleReq = { user: roleAdmin };
      const role = await engine.createRole(
        { key: "trash-unused", name: "Unused fixture", grants: ["system.read"] },
        roleAdmin._id
      );
      const assigned = await engine.createRole(
        { key: "trash-assigned", name: "Assigned fixture", grants: ["features.read"] },
        roleAdmin._id
      );
      const builtIn = await Role.create({ key: "trash-builtin", name: "Built-in fixture", builtIn: true });
      const transaction = (req, work) =>
        services.audit.transaction(req, { action: "trash.fixture", resource: "permission" }, work);
      const archiveRole = (key, req = roleReq) =>
        transaction(req, options => services.trash.discard("core.permission-roles", { key }, req, false, options));
      await transaction(roleReq, options => engine.assignUser(owner._id, [assigned.key], roleAdmin._id, options));
      await assert.rejects(() => archiveRole(assigned.key), { statusCode: 409 });
      await assert.rejects(() => archiveRole(builtIn.key), { statusCode: 404 });
      await assert.rejects(() => archiveRole(role.key, { user: writer }), { statusCode: 403 });
      const roleTrash = await archiveRole(role.key);
      assert.deepEqual(roleTrash.snapshot.grants, ["system.read"]);
      assert.ok(!(await engine.listRoles()).some(r => r.key === role.key));
      assert.deepEqual((await Role.findOne({ key: role.key })).grants, []);
      await assert.rejects(
        () => transaction(roleReq, options => engine.assignUser(other._id, [role.key], roleAdmin._id, options)),
        {
          statusCode: 400
        }
      );
      await assert.rejects(
        () => services.trash.act({ user: writer }, "core.permission-roles", roleTrash.id, "restore"),
        { statusCode: 403 }
      );
      await services.trash.act(roleReq, "core.permission-roles", roleTrash.id, "restore");
      assert.deepEqual((await Role.findOne({ key: role.key })).grants, []);
      assert.ok((await engine.listRoles()).some(r => r.key === role.key));
      assert.equal(await User.countDocuments({ "permissions.roles": role.key }), 0);
      const disabledAccount = await User.create({
        name: "Archived account fixture",
        username: "trash_disabled",
        email: "trash-disabled@example.invalid",
        passwordHash: "unused",
        role: "user",
        status: "disabled",
        active: false,
        permissions: { login: false }
      });
      const archiveAccount = target => services.trash.discard("core.users", { _id: target._id }, roleReq);
      await assert.rejects(() => archiveAccount(owner), { statusCode: 404 });
      await assert.rejects(() => services.trash.discard("core.users", { _id: disabledAccount._id }, { user: writer }), {
        statusCode: 403
      });
      const accountTrash = await archiveAccount(disabledAccount);
      const archivedAccount = await User.findById(disabledAccount._id).lean();
      assert.ok(archivedAccount.archivedAt);
      assert.throws(
        () =>
          services.accountControl.assertAccess({
            ...archivedAccount,
            active: true,
            status: "active",
            permissions: { login: true }
          }),
        { statusCode: 403 }
      );
      assert.ok(!JSON.stringify(accountTrash).includes("trash-disabled@example.invalid"));
      await assert.rejects(() => services.trash.act(roleReq, "core.users", accountTrash.id, "purge"), {
        statusCode: 409
      });
      await assert.rejects(
        () =>
          services.trash.batch(roleReq, {
            action: "purge",
            confirm: "PURGE",
            items: [{ resource: "core.users", id: accountTrash.id }]
          }),
        { statusCode: 409 }
      );
      const accountResource = (await services.trash.list(roleReq, { resource: "core.users" })).resources.find(
        r => r.resource === "core.users"
      );
      assert.equal(accountResource.purgeAllowed, false);
      await User.collection.updateOne(
        { _id: disabledAccount._id },
        { $set: { "_trash.deletedAt": new Date(Date.now() - 100 * 86400000) } }
      );
      const categoryService = require("../../services/commerceCategories");
      const categoryReq = { user: cronAdmin };
      const category = await categoryService.save(categoryReq, null, {
        slug: "trash-fixture-category",
        name: "Fixture category",
        description: ""
      });
      const otherCategory = await categoryService.save(categoryReq, null, {
        slug: "trash-empty-category",
        name: "Empty fixture category",
        description: ""
      });
      const assignment = {
        sku: "trash-category-product",
        name: "Category fixture",
        description: "",
        kind: "digital",
        price: 1000,
        active: false,
        delivery: "fixture",
        addon: "",
        days: 0,
        requirePurchase: false,
        category: category.id
      };
      const categorized = await services.commerce.saveProduct(categoryReq, null, assignment);
      assert.equal(categorized.category, category.id);
      assert.deepEqual(
        (await services.commerce.catalog({ ...categoryReq, query: { category: category.id } }, true)).items.map(
          p => p.id
        ),
        [categorized.id]
      );
      await assert.rejects(() => categoryService.discard(categoryReq, category.id, category.revision), {
        statusCode: 409
      });
      const archivedProduct = await services.commerce.discardProduct(categoryReq, categorized.id);
      await assert.rejects(() => categoryService.discard(categoryReq, category.id, category.revision), {
        statusCode: 409
      });
      await services.trash.act(categoryReq, "core.products", archivedProduct.id, "restore");
      const restoredProduct = await services.commerce.adminProduct(categoryReq, categorized.id);
      const legacy = { ...assignment, revision: restoredProduct.revision };
      delete legacy.category;
      const unchanged = await services.commerce.saveProduct(categoryReq, categorized.id, legacy);
      assert.equal(unchanged.category, category.id);
      await services.commerce.saveProduct(categoryReq, categorized.id, {
        ...assignment,
        category: null,
        revision: unchanged.revision
      });
      const archivedCategory = await categoryService.discard(categoryReq, category.id, category.revision);
      assert.ok(!(await categoryService.list(categoryReq, true)).items.some(row => row.id === category.id));
      await assert.rejects(
        () => services.commerce.saveProduct(categoryReq, null, { ...assignment, sku: "trash-category-blocked" }),
        { statusCode: 409 }
      );
      await assert.rejects(
        () =>
          categoryService.save(categoryReq, null, { slug: category.slug, name: "Duplicate fixture", description: "" }),
        { statusCode: 409 }
      );
      await services.trash.act(categoryReq, "core.product-categories", archivedCategory.id, "restore");
      const restoredCategory = (await categoryService.list(categoryReq, true)).items.find(
        row => row.id === category.id
      );
      assert.ok(restoredCategory.revision > category.revision);
      await assert.rejects(() => categoryService.discard(categoryReq, category.id, category.revision), {
        statusCode: 404
      });
      const emptyArchive = await categoryService.discard(categoryReq, otherCategory.id, otherCategory.revision);
      await services.trash.act(categoryReq, "core.product-categories", emptyArchive.id, "purge");
      assert.ok(!(await require("../../models/CommerceCategory").exists({ _id: otherCategory.id })));
      const raceCategory = await categoryService.save(categoryReq, null, {
        slug: "trash-category-race",
        name: "Race fixture",
        description: ""
      });
      const categoryRaces = await Promise.allSettled([
        services.commerce.saveProduct(categoryReq, null, {
          ...assignment,
          sku: "trash-category-race-product",
          category: raceCategory.id
        }),
        categoryService.discard(categoryReq, raceCategory.id, raceCategory.revision)
      ]);
      assert.equal(categoryRaces.filter(row => row.status === "fulfilled").length, 1);
      assert.equal(categoryRaces.find(row => row.status === "rejected").reason.statusCode, 409);
      if (categoryRaces[1].status === "fulfilled")
        await services.trash.act(categoryReq, "core.product-categories", categoryRaces[1].value.id, "restore");
      const categoryPages = await categoryService.list({ ...categoryReq, query: { limit: 1 } }, true);
      assert.equal(categoryPages.items.length, 1);
      assert.ok(categoryPages.nextCursor);
      const nextCategories = await categoryService.list(
        { ...categoryReq, query: { limit: 1, cursor: categoryPages.nextCursor } },
        true
      );
      assert.notEqual(nextCategories.items[0].id, categoryPages.items[0].id);
      const aged = second;
      await FeatureFlag.collection.updateOne(
        { "_trash.id": aged.id },
        { $set: { "_trash.deletedAt": new Date(Date.now() - 31 * 86400000) } }
      );
      await services.featureFlags.save({ key: "active-safe", name: "Keep active" });
      const estimate = await services.retention.estimate("trash");
      assert.equal(estimate.candidateCount, 1);
      const cleaned = await services.retention.run("trash");
      assert.equal(cleaned.deleted, 1);
      assert.ok((await User.findById(disabledAccount._id)).archivedAt);
      await services.trash.act(roleReq, "core.users", accountTrash.id, "restore");
      const restoredAccount = await User.findById(disabledAccount._id);
      assert.equal(restoredAccount.archivedAt, null);
      assert.equal(restoredAccount.active, false);
      assert.equal(restoredAccount.status, "disabled");
      assert.equal(restoredAccount.permissions.login, false);
      assert.equal(restoredAccount.email, "trash-disabled@example.invalid");

      assert.ok(await FeatureFlag.exists({ key: "active-safe" }));
      assert.equal(await FeatureFlag.exists({ key: "trash-test" }), null);
      assert.equal(await Resource.countDocuments(), 11);
      const entries = await Audit.find({ action: /^trash\./ }).lean();
      for (const action of ["discard", "restore", "retention_purge"])
        assert.ok(entries.some(entry => entry.action === "trash." + action));
      assert.doesNotMatch(JSON.stringify(entries), /private full content/);
    } finally {
      host?.release();
      sockets.forEach(socket => socket.ws.close());
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
