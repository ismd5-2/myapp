"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validRedirect } = require("../../services/mcp/management");
const { metadata } = require("../../services/mcp/oauth");
const { isClient, origin } = require("../../services/mcp/policy");
const catalog = require("../../services/mcp/catalog");
const monitor = require("../../services/apiMonitor");
const documents = require("../../services/databaseDocuments");
const explorer = require("../../services/databaseExplorer");
const models = require("../../models/Mcp");
const roles = admin => ({ role: "user", permissions: { admin } });

test("MCP extension SDK supports only explicitly declared, core-projected addon reports", async () => {
  const sdk = require("../../services/addons/mcp");
  const pkg = require("../../services/addons/package");
  const governance = require("../../services/addons/governance");
  const manifest = await require("../../services/addons/example").manifest("file-manager");
  const entry = { name: "runtime_health", projection: "health" };
  const mcp = sdk.defineTools([entry]);
  const withReports = pkg.manifest({ ...manifest, mcp });
  assert.deepEqual(withReports.mcp, mcp);
  assert.ok(!Object.hasOwn(pkg.manifest(manifest), "mcp"));
  assert.equal(governance.capabilityDiff(manifest, withReports).requiresApproval, true);
  assert.notEqual(
    governance.capabilityDiff(manifest, withReports).fingerprint,
    governance.capabilityDiff(manifest, { ...withReports, mcp: sdk.defineTools([{ ...entry, projection: "release" }]) })
      .fingerprint
  );
  for (const tools of [
    [],
    [entry, entry],
    [{ ...entry, name: "../path" }],
    [{ ...entry, projection: "exec" }],
    [{ ...entry, method: "run" }],
    [{ ...entry, arguments: {} }]
  ])
    assert.throws(() => pkg.manifest({ ...manifest, mcp: { version: 1, tools } }));
  assert.throws(() => pkg.manifest({ ...manifest, mcp: { ...mcp, version: 2 } }));
  assert.ok(!catalog.bundleTools.includes("addon_report"));
});
test("MCP only accepts exact redirect URIs and public client identifiers", () => {
  for (const url of ["https://app.example.invalid/callback", "http://127.0.0.1:8899/oauth", "http://[::1]:8080/cb"])
    assert.ok(validRedirect(url));
  for (const url of [
    "http://app.example.invalid/",
    "http://localhost:8100/",
    "http://127.0.0.1/cb",
    "https://app.example.invalid/cb?token=1",
    "https://app.example.invalid/cb#x",
    "https://example.invalid:443/callback",
    "https://user@example.invalid/cb",
    "https://*.example.invalid/",
    "https://example.invalid/a/../b",
    "file:///tmp/cb",
    "//host/path",
    "javascript:void(0)"
  ])
    assert.equal(validRedirect(url), false, url);
  assert.ok(isClient("mcpc_" + "x".repeat(43)));
  for (const id of [null, 123, ["mcpc_" + "x".repeat(43)], "qit_" + "x".repeat(43), "mcpc_" + "/".repeat(43)])
    assert.equal(isClient(id), false);
});
test("MCP checks the canonical site and advertises only pre-registered S256 clients", () => {
  const before = globalThis.configs;
  try {
    globalThis.configs = Object.freeze({ site_url: "http://app.example.invalid" });
    assert.throws(() => origin());
    globalThis.configs = Object.freeze({ site_url: "https://app.example.invalid" });
    const issuer = metadata(origin(), false);
    assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(issuer.token_endpoint_auth_methods_supported, ["none"]);
    assert.equal(issuer.registration_endpoint, undefined);
    assert.deepEqual(issuer.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(metadata(origin(), true).authorization_servers, ["https://app.example.invalid"]);
  } finally {
    globalThis.configs = before;
  }
});
test("MCP grants require a source permission and expose no generic tools", () => {
  const known = [
    "chatgpt_status",
    "chatgpt_exchange",
    "task_reconciliation_request",
    "support_triage_request",
    "task_reconciliation",
    "incident_triage",
    "release_assessment",
    "support_queue",
    "support_reply_draft",
    "translation_health",
    "addon_compatibility",
    "mika_readiness",
    "release_incidents",
    "ci_efficiency",
    "notification_diagnostics",
    "seo_snapshot",
    "visitor_trends",
    "deposit_reconciliation",
    "menu_trends",
    "food_order_summary",
    "cache_refresh_request",
    "webhook_retry_request",
    "job_action_request",
    "backup_create_request",
    "backup_check_request",
    "recovery_drill_request",
    "ssl_renewal_request",
    "ci_retry_request",
    "container_restart_request",
    "maintenance_request",
    "dns_change_request",
    "feature_change_request",
    "release_request",
    "incident_acknowledge_request",
    "incident_list",
    "incident_timeline",
    "security_overview",
    "admin_session_summary",
    "permission_review",
    "credential_expiry",
    "audit_summary",
    "feature_flag_status",
    "module_dependencies",
    "api_performance",
    "webhook_failures",
    "notifyvn_health",
    "storage_usage",
    "ai_budget",
    "github_pr_details",
    "github_ci_diagnostics",
    "release_compare",
    "deployment_timeline",
    "deployment_preflight",
    "rollback_preview",
    "backup_verification_history",
    "recovery_preview",
    "domain_health",
    "cloudflare_traffic",
    "dns_diagnostics",
    "dns_change_preview",
    "nginx_health",
    "ssl_certificates",
    "database_health",
    "database_statistics",
    "database_growth_forecast",
    "database_index_health",
    "repair_preview",
    "database_slow_queries",
    "redis_health",
    "cache_statistics",
    "migration_status",
    "loadbalancer_status",
    "vps_maintenance_preview",
    "loadbalancer_traffic",
    "vps_capacity_forecast",
    "docker_resource_usage",
    "docker_diagnostics",
    "deployment_verify",
    "backup_recovery_readiness",
    "mika_task_propose",
    "mika_task_status",
    "mika_task_cancel",
    "facebook_capabilities_get",
    "facebook_message_get",
    "facebook_conversation_context",
    "facebook_conversation_state",
    "facebook_page_conversation_messages",
    "facebook_page_conversations",
    "facebook_page_inbox_sync",
    "facebook_page_faq_reply",
    "facebook_page_typing",
    "facebook_events_list",
    "facebook_handoff_request",
    "facebook_reply_draft",
    "facebook_answer_sources",
    "facebook_rules_preview",
    "facebook_connection_health",
    "facebook_voice_transcribe",
    "facebook_assets_list",
    "facebook_chat_action",
    "facebook_react",
    "facebook_mark_read",
    "facebook_reply_edit_preview",
    "facebook_reply_unsend_preview",
    "facebook_group_messages_list",
    "facebook_group_reply_preview",
    "facebook_group_reply_send",
    "facebook_requests_summary",
    "facebook_marketplace_product_get",
    "facebook_notifications_digest",
    "facebook_post_draft",
    "facebook_daily_summary",
    "facebook_messages_list",
    "facebook_messages_ack",
    "facebook_conversations_list",
    "facebook_conversation_messages",
    "facebook_inbox_summary",
    "facebook_recent_conversations",
    "facebook_reply_preview",
    "facebook_reply_send",
    "facebook_delivery_status",
    "facebook_attachment_read",
    "facebook_photo_upload",
    "zalo_group_list",
    "zalo_group_preview",
    "zalo_group_send",
    "zalo_delivery_status",
    "zalo_group_messages_list",
    "zalo_group_messages_ack",
    "zalo_private_messages_list",
    "zalo_private_messages_ack",
    "zalo_private_reply_preview",
    "zalo_private_reply_send",
    "zalo_attachment_read",
    "zalo_asset_list",
    "zalo_asset_upload",
    "zalo_voice_transcribe",
    "zalo_link_preview",
    "zalo_bot_info",
    "zalo_chat_action",
    "zalo_send_voice",
    "zalo_send_file",
    "zalo_send_sticker",
    "telegram_group_list",
    "telegram_group_preview",
    "telegram_group_send",
    "telegram_delivery_status",
    "telegram_group_messages_list",
    "telegram_group_messages_ack",
    "telegram_private_messages_list",
    "telegram_private_messages_ack",
    "telegram_private_reply_preview",
    "telegram_private_reply_send",
    "telegram_attachment_read",
    "telegram_asset_list",
    "telegram_asset_upload",
    "telegram_voice_transcribe",
    "telegram_bot_info",
    "telegram_chat_action",
    "telegram_send_voice",
    "telegram_send_file",
    "telegram_send_sticker",
    "notifyvn_send",
    "system_health",
    "system_version",
    "task_status",
    "task_watchlist",
    "system_overview",
    "system_metrics",
    "task_list",
    "task_failures",
    "task_summary",
    "vps_list",
    "vps_health",
    "vps_metrics",
    "docker_list",
    "docker_health",
    "backup_list",
    "backup_health",
    "github_ci_status",
    "github_pr_status",
    "deployment_history",
    "deployment_status",
    "logs_search",
    "logs_summary",
    "notification_list",
    "notification_status",
    "android_list_devices",
    "android_device_health",
    "cloudflare_zones",
    "dns_list",
    "addon_list",
    "addon_status",
    "addon_report",
    "task_retry_request",
    "knowledge_search",
    "knowledge_fetch",
    "prompt_catalog"
  ];
  assert.deepEqual(Object.keys(catalog.scopes).sort(), known.sort());
  assert.equal(new Set(Object.values(catalog.scopes)).size, known.length);
  for (const tool of Object.keys(catalog.scopes)) {
    for (const grants of [[], ["mcp.read", "system.read"], ["tasks.read"], ["mcp.write"]])
      assert.equal(catalog.permitted(roles(grants), tool), false);
    assert.equal(
      catalog.permitted(roles(["mcp.write", "system.read"]), tool),
      [
        "system_overview",
        "knowledge_search",
        "knowledge_fetch",
        "prompt_catalog",
        "system_health",
        "system_version",
        "task_status",
        "task_watchlist",
        "task_summary",
        "task_list",
        "task_failures"
      ].includes(tool),
      tool
    );
    assert.equal(
      catalog.permitted(roles(["mcp.write", "notifications.write"]), tool),
      ["notifyvn_send", "notification_list", "notification_status"].includes(tool),
      tool
    );
  }
  assert.equal(catalog.permitted(roles(["mcp.write", "tasks.read"]), "system_health"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "task_cancel"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "constructor"), false);
});
test("Every MCP registration supports the same explicit lifetimes without promoting old logins", () => {
  const sessions = require("../../services/mcp/sessions");
  const { nonce } = require("../../services/mcp/policy");
  const now = Date.now(),
    hour = 3600000;
  for (const tool of models.Client.schema.path("tool").enumValues) {
    const legacy = sessions.newSession({ tool }, now, nonce);
    assert.equal(legacy.background, false);
    assert.equal(legacy.refreshUntil.getTime(), now + 8 * hour);
    for (const durationHours of [8, 24, 168, 720, 2160, 0]) {
      const grant = sessions.newSession({ tool, durationHours }, now, nonce);
      assert.equal(grant.background, durationHours !== 8);
      assert.equal(grant.absoluteUntil?.getTime() ?? null, durationHours ? now + durationHours * hour : null);
      assert.equal(grant.refreshUntil.getTime(), now + Math.min(durationHours || Infinity, 720) * hour);
      assert.equal(grant.independent, undefined);
    }
  }
  assert.equal(sessions.options.durationHours.safeParse(9).success, false);
  assert.equal(sessions.options.durationHours.safeParse("0").success, false);
});

test("Read session families detect old tokens in constant space and respect hard and idle limits", () => {
  const sessions = require("../../services/mcp/sessions");
  const access = require("../../services/mcp/policy");
  const now = Date.now();
  const forever = sessions.newSession({ tool: "bundle", durationHours: 0 }, now, access.nonce);
  const month = 30 * 86400000;
  assert.equal(forever.refreshUntil.getTime(), now + month);
  const once = sessions.newSession({ tool: "bundle", durationHours: 24 }, now, access.nonce);
  assert.equal(sessions.expiry(once, { until: now + month }, now + 600000), now + 86400000);
  assert.equal(sessions.expiry(forever, { until: now + month * 3 }, now + 600000), now + month + 600000);
  assert.equal(sessions.expiry(forever, { until: now + 1000 }, now), now + 1000);
  const token = sessions.rotate(once.familyKey);
  assert.equal(token.length, 43);
  assert.equal(sessions.family(once, token), true);
  assert.equal(sessions.family(forever, token), false);
  assert.equal(sessions.family(once, access.nonce()), false);
  assert.equal(sessions.permittedIp({ ip: "::ffff:127.0.0.1" }, { allowedIps: ["127.0.0.1"] }), true);
  assert.equal(
    sessions.permittedIp(
      { ip: "192.0.2.1", headers: { "x-forwarded-for": "127.0.0.1" } },
      { allowedIps: ["127.0.0.1"] }
    ),
    false
  );
});
test("MCP observation permission intersections and redaction are enforced at the source", async t => {
  const actor = { ...roles(["mcp.write", "docker.read", "backups.read"]), _id: "2".repeat(24) };
  const read = (tool, args = {}) => catalog.read(actor, { tool, owner: actor._id }, args);
  assert.equal(await read("docker_list"), null);
  actor.permissions.admin.push("loadbalancer.read");
  assert.equal(catalog.permitted(actor, "vps_list"), false);
  assert.equal(catalog.permitted(actor, "vps_metrics"), false);
  assert.equal(catalog.permitted(actor, "docker_list"), true);
  const secret = "PRIVATE_KEY";
  t.mock.method(require("../../services/dockerFleetView"), "list", async () => ({
    nodes: [{ stale: false, items: [{ state: "running", name: secret, id: secret }] }]
  }));
  t.mock.method(require("../../services/backup"), "list", async opts => {
    assert.deepEqual(opts, { readOnly: true, includeSize: false });
    return [{ id: secret, createdAt: new Date(), environment: { token: secret } }];
  });
  for (const tool of ["backup_list", "backup_health", "docker_list", "docker_health"]) {
    const safe = await read(tool);
    assert.ok(safe);
    assert.doesNotMatch(JSON.stringify(safe), /PRIVATE_|token|environment|name|password/);
    assert.equal(await read(tool, { url: "https://example.invalid" }), null);
    assert.equal(await catalog.read(actor, { owner: "3".repeat(24), tool }, {}), null);
  }
});
test("MCP health fails closed for old and invalid observations without disclosing operational metadata", async t => {
  const service = require("../../services/health");
  const user = roles(["mcp.write", "system.read"]),
    registration = { tool: "system_health" };
  const when = new Date().toISOString();
  const read = delta => catalog.read(user, registration, {}, () => Date.parse(when) + delta);
  const mocked = t.mock.method(service, "ready", () => ({
    ready: true,
    timestamp: when,
    checks: { private: "internal" },
    release: { sha: "private" }
  }));
  assert.deepEqual(await read(0), { ready: true, stale: false, observedAt: when });
  for (const delta of [-1000, 30001])
    assert.deepEqual(await read(delta), { ready: false, stale: true, observedAt: when });
  mocked.mock.mockImplementation(() => ({ ready: true, timestamp: "invalid" }));
  assert.equal(await read(0), null);
});
test("MCP authorization records cannot be queried, edited or exported via the generic document service", () => {
  for (const model of Object.values(models)) {
    const collection = model.collection.name;
    assert.equal(explorer.privateCollection(collection), true);
    for (const write of [false, true])
      assert.throws(
        () => documents.safeCollection(collection, write),
        e => e.statusCode === 403
      );
  }
  assert.equal(explorer.privateCollection("other"), false);
  assert.ok(monitor.protectedRoute("/api/admin/core/mcp/clients/:id/revoke"));
});

test("NotifyVN requires an owner-bound send grant and never echoes text", async t => {
  const service = require("../../services/notifyVn");
  const speaker = roles(["mcp.write", "notifications.write"]);
  speaker._id = "1".repeat(24);
  const client = { _id: "app", owner: speaker._id, tool: "notifyvn_send" };
  assert.equal(await catalog.authorized(speaker, { ...client, owner: "elsewhere" }), false);
  let fn;
  let admit = false;
  const create = t.mock.method(require("../../services/notification"), "create", async data => ({
    id: "2".repeat(24),
    title: data.title,
    message: data.message
  }));
  catalog.register(
    {
      registerTool(name, config, call) {
        assert.equal(name, "notifyvn_send");
        assert.equal(config.annotations.readOnlyHint, false);
        fn = call;
      }
    },
    speaker,
    client,
    async () => admit
  );
  const input = { eventId: "abc-123", title: "Build", message: "PRIVATE_NOTICE" };
  assert.equal(await catalog.read(speaker, client, input), null);
  assert.equal((await fn(input)).isError, true);
  for (const bad of [
    { userId: "another" },
    { message: " " },
    { message: "otp 12345" },
    { title: "Mật khẩu" },
    { title: "a".repeat(81) },
    { message: "b".repeat(351) },
    { message: "<script>" },
    { eventId: "" },
    { url: "https://example.invalid" }
  ])
    await assert.rejects(service.send(speaker._id, "API", "client", { ...input, ...bad }), { statusCode: 400 });
  assert.equal(create.mock.callCount(), 0);
  admit = true;
  const result = await fn(input);
  assert.deepEqual(result.structuredContent, { id: "2".repeat(24) });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_NOTICE/);
  const [first] = create.mock.calls[0].arguments;
  assert.equal(first.userId, speaker._id);
  assert.equal(first.skipEmail && first.skipPush, true);
  await fn(input);
  assert.equal(create.mock.calls[1].arguments[0].dedupeKey, first.dedupeKey);
});

test("NotifyVN FCM validates matching Android credentials and sends content-free signals to fixed Google endpoints", async t => {
  const { generateKeyPairSync, verify } = require("node:crypto");
  const fcm = require("../../services/firebaseMessaging");
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = {
    type: "service_account",
    project_id: "notify-demo",
    token_uri: "https://invalid.test",
    client_email: "test@notify-demo.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" })
  };
  const android = {
    project_info: { project_id: "notify-demo", project_number: "123456789" },
    client: [
      {
        client_info: {
          android_client_info: { package_name: "com.ismd5.notifyvn" },
          mobilesdk_app_id: "1:123456789:android:ab12"
        },
        api_key: [{ current_key: "AIza" + "x".repeat(35) }]
      }
    ]
  };
  assert.throws(() => fcm.credentials(android, { ...account, project_id: "unexpected" }));
  assert.throws(() => fcm.credentials({ ...android, client: [] }, account));
  assert.throws(() => fcm.credentials(android, { ...account, private_key: "not a key" }));
  const config = fcm.credentials(android, account);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    if (calls.length === 1) return Response.json({ access_token: "test", expires_in: 3600 });
    if (calls.length === 2) return Response.json({});
    if (calls.length === 3) return Response.json({ name: "demo" });
    return Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 });
  });
  assert.equal(await fcm.send(config, "unit"), "accepted");
  assert.equal(await fcm.send(config, "unit", "opaque"), "accepted");
  assert.equal(await fcm.send(config, "unit", "stale"), "unregistered");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  const [h, p, s] = calls[0].opts.body.get("assertion").split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(h + "." + p), publicKey, Buffer.from(s, "base64url")));
  assert.equal(JSON.parse(Buffer.from(p, "base64url")).scope, "https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(calls[1].url, "https://fcm.googleapis.com/v1/projects/notify-demo/messages:send");
  assert.equal(JSON.parse(calls[1].opts.body).validate_only, true);
  const body = JSON.parse(calls[2].opts.body);
  assert.equal(body.validate_only, false);
  assert.equal(body.message.token, "opaque");
  assert.equal(body.message.notification, undefined);
  assert.deepEqual(body.message.data, { kind: "notifyvn_sync" });
  assert.ok(calls.every(c => c.opts.redirect === "error"));
});

test("MCP version describes only the release, including an unknown SHA or editor source", async t => {
  const identity = require("../../services/releaseIdentity");
  const release = t.mock.method(identity, "current", () => ({
    coreVersion: "1.114.0",
    releaseSha: "",
    environment: "test",
    privateKey: "hidden"
  }));
  const user = roles(["mcp.write", "system.read"]);
  const client = { tool: "system_version" };
  assert.equal(await catalog.read(roles(["mcp.write", "tasks.read"]), client, {}), null);
  assert.equal(await catalog.read(user, client, { path: "unused" }), null);
  assert.deepEqual(await catalog.read(user, client, {}), {
    coreVersion: "1.114.0",
    releaseSha: null,
    environment: "test",
    sourceModified: false
  });
  const sha = "ab".repeat(20);
  release.mock.mockImplementation(() => ({
    coreVersion: "1.114.0",
    releaseSha: sha,
    environment: "production",
    source: "editor",
    sourceDigest: "hidden",
    gitBaseSha: "hidden"
  }));
  assert.deepEqual(await catalog.read(user, client, {}), {
    coreVersion: "1.114.0",
    releaseSha: sha,
    environment: "production",
    sourceModified: true
  });
  assert.deepEqual(
    metadata("https://app.example.invalid", true).scopes_supported.sort(),
    [
      "mcp.addon.compatibility.read",
      "mcp.release.incidents.read",
      "mcp.ci.efficiency.read",
      "mcp.notification.diagnostics.read",
      "mcp.seo.snapshot.read",
      "mcp.visitor.trends.read",
      "mcp.deposit.reconciliation.read",
      "mcp.menu.trends.read",
      "mcp.food.order.summary.read",
      "mcp.incident.triage.read",
      "mcp.mika.readiness.read",
      "mcp.release.assessment.read",
      "mcp.support.queue.read",
      "mcp.support.reply.draft.read",
      "mcp.support.triage.request",
      "mcp.task.reconciliation.read",
      "mcp.task.reconciliation.request",
      "mcp.translation.health.read",
      "mcp.deployment.verify.read",
      "mcp.backup.recovery.readiness.read",
      "mcp.loadbalancer.status.read",
      "mcp.vps.maintenance.preview.read",
      "mcp.loadbalancer.traffic.read",
      "mcp.vps.capacity.forecast.read",
      "mcp.docker.resource.usage.read",
      "mcp.docker.diagnostics.read",
      "mcp.database.health.read",
      "mcp.database.statistics.read",
      "mcp.database.growth.forecast.read",
      "mcp.database.index.health.read",
      "mcp.repair.preview.read",
      "mcp.database.slow.queries.read",
      "mcp.redis.health.read",
      "mcp.cache.statistics.read",
      "mcp.migration.status.read",
      "mcp.domain.health.read",
      "mcp.cloudflare.traffic.read",
      "mcp.dns.diagnostics.read",
      "mcp.dns.change.preview.read",
      "mcp.nginx.health.read",
      "mcp.ssl.certificates.read",
      "mcp.github.pr.details.read",
      "mcp.github.ci.diagnostics.read",
      "mcp.release.compare.read",
      "mcp.deployment.timeline.read",
      "mcp.deployment.preflight.read",
      "mcp.rollback.preview.read",
      "mcp.backup.verification.history.read",
      "mcp.recovery.preview.read",
      "mcp.incident.list.read",
      "mcp.incident.timeline.read",
      "mcp.security.overview.read",
      "mcp.admin.session.summary.read",
      "mcp.permission.review.read",
      "mcp.credential.expiry.read",
      "mcp.audit.summary.read",
      "mcp.feature.flag.status.read",
      "mcp.module.dependencies.read",
      "mcp.api.performance.read",
      "mcp.webhook.failures.read",
      "mcp.notifyvn.health.read",
      "mcp.storage.usage.read",
      "mcp.ai.budget.read",
      "mcp.incident.acknowledge.request",
      "mcp.cache.refresh.request",
      "mcp.webhook.retry.request",
      "mcp.job.action.request",
      "mcp.backup.create.request",
      "mcp.backup.check.request",
      "mcp.recovery.drill.request",
      "mcp.ssl.renewal.request",
      "mcp.ci.retry.request",
      "mcp.container.restart.request",
      "mcp.maintenance.request",
      "mcp.dns.change.request",
      "mcp.feature.change.request",
      "mcp.release.request",
      "mcp.mika.propose",
      "mcp.mika.status",
      "mcp.mika.cancel",
      "mcp.zalo.groups.read",
      "mcp.zalo.groups.preview",
      "mcp.facebook.capabilities.get",
      "mcp.facebook.message.get",
      "mcp.facebook.conversation.context",
      "mcp.facebook.conversation.state",
      "mcp.facebook.page.conversation.messages",
      "mcp.facebook.page.conversations",
      "mcp.facebook.page.inbox.sync",
      "mcp.facebook.page.faq.reply",
      "mcp.facebook.page.typing",
      "mcp.facebook.events.list",
      "mcp.facebook.handoff.request",
      "mcp.facebook.reply.draft",
      "mcp.facebook.answer.sources",
      "mcp.facebook.rules.preview",
      "mcp.facebook.connection.health",
      "mcp.facebook.voice.transcribe",
      "mcp.facebook.assets.list",
      "mcp.facebook.chat.action",
      "mcp.facebook.react",
      "mcp.facebook.mark.read",
      "mcp.facebook.reply.edit.preview",
      "mcp.facebook.reply.unsend.preview",
      "mcp.facebook.group.messages.list",
      "mcp.facebook.group.reply.preview",
      "mcp.facebook.group.reply.send",
      "mcp.facebook.requests.summary",
      "mcp.facebook.marketplace.product.get",
      "mcp.facebook.notifications.digest",
      "mcp.facebook.post.draft",
      "mcp.facebook.daily.summary",
      "mcp.facebook.messages.read",
      "mcp.facebook.messages.ack",
      "mcp.facebook.conversations.read",
      "mcp.facebook.conversation.messages.read",
      "mcp.facebook.inbox.summary",
      "mcp.facebook.recent.read",
      "mcp.facebook.reply.preview",
      "mcp.facebook.reply.send",
      "mcp.facebook.delivery.read",
      "mcp.facebook.attachment.read",
      "mcp.facebook.photo.upload",
      "mcp.zalo.groups.send",
      "mcp.zalo.delivery.read",
      "mcp.zalo.messages.read",
      "mcp.zalo.messages.ack",
      "mcp.zalo.private.messages.read",
      "mcp.zalo.private.messages.ack",
      "mcp.zalo.private.reply.preview",
      "mcp.zalo.private.reply.send",
      "mcp.zalo.attachment.read",
      "mcp.zalo.assets.read",
      "mcp.zalo.assets.upload",
      "mcp.zalo.transcribe",
      "mcp.zalo.preview.link",
      "mcp.zalo.info",
      "mcp.zalo.typing",
      "mcp.zalo.voice.send",
      "mcp.zalo.file.send",
      "mcp.zalo.sticker.send",
      "mcp.telegram.groups.read",
      "mcp.telegram.groups.preview",
      "mcp.telegram.groups.send",
      "mcp.telegram.delivery.read",
      "mcp.telegram.messages.read",
      "mcp.telegram.messages.ack",
      "mcp.telegram.private.messages.read",
      "mcp.telegram.private.messages.ack",
      "mcp.telegram.private.reply.preview",
      "mcp.telegram.private.reply.send",
      "mcp.telegram.attachment.read",
      "mcp.telegram.assets.read",
      "mcp.telegram.assets.upload",
      "mcp.telegram.transcribe",
      "mcp.telegram.info",
      "mcp.telegram.typing",
      "mcp.telegram.voice.send",
      "mcp.telegram.file.send",
      "mcp.telegram.sticker.send",
      "mcp.notifyvn.send",
      "mcp.chatgpt.status.read",
      "mcp.chatgpt.exchange",
      "mcp.tasks.retry.request",
      "mcp.system.health.read",
      "mcp.system.version.read",
      "mcp.tasks.status.read",
      "mcp.tasks.watchlist.read",
      "mcp.system.overview.read",
      "mcp.system.metrics.read",
      "mcp.task.list.read",
      "mcp.task.failures.read",
      "mcp.task.summary.read",
      "mcp.vps.list.read",
      "mcp.vps.health.read",
      "mcp.vps.metrics.read",
      "mcp.docker.list.read",
      "mcp.docker.health.read",
      "mcp.backup.list.read",
      "mcp.backup.health.read",
      "mcp.github.ci.status.read",
      "mcp.github.pr.status.read",
      "mcp.deployment.history.read",
      "mcp.deployment.status.read",
      "mcp.logs.search.read",
      "mcp.logs.summary.read",
      "mcp.notification.list.read",
      "mcp.notification.status.read",
      "mcp.android.list.devices.read",
      "mcp.android.device.health.read",
      "mcp.cloudflare.zones.read",
      "mcp.dns.list.read",
      "mcp.addon.list.read",
      "mcp.addon.status.read",
      "mcp.knowledge.search.read",
      "mcp.knowledge.fetch.read",
      "mcp.prompt.catalog.read",
      "mcp.addon.report.read"
    ].sort()
  );
});
test("MCP watchlists bind every ID and its source before reading any result", async t => {
  const user = roles(["mcp.write", "system.read"]);
  const readModel = require("../../services/tasks/readModel");
  const ids = Array.from({ length: 5 }, (_, i) => String(i).repeat(24));
  const docs = new Map(
    ids.map((id, i) => [id, { _id: id, kind: "core.job", sourceId: "source-" + i, unsafe: "hidden" }])
  );
  t.mock.method(readModel, "getVisibleTask", async ({ id }) => docs.get(id));
  t.mock.method(readModel, "serialized", doc => ({
    status: "running",
    progress: 0,
    isTerminal: false,
    stale: doc._id === ids[0],
    updatedAt: new Date(0).toISOString()
  }));
  for (const invalid of [[], ids.slice(0, 1), [ids[0], ids[0]], ids.concat("c".repeat(24)), [ids[0], "invalid"]])
    assert.equal(catalog.taskIds.safeParse(invalid).success, false);
  const client = { tool: "task_watchlist", taskIds: ids };
  const { binding } = await catalog.selection(user, client);
  client.binding = binding;
  const data = await catalog.read(user, client, {}, () => 10);
  assert.equal(data.stale, 1);
  assert.equal(data.finished, 0);
  assert.deepEqual(
    data.tasks.map(v => v.taskId),
    ids
  );
  assert.doesNotMatch(JSON.stringify(data), /hidden|source/);
  assert.equal(await catalog.read(user, client, { taskIds: ids }), null);
  assert.equal(await catalog.authorized(user, { ...client, taskIds: ids.slice().reverse() }), false);
  docs.get(ids[4]).sourceId = "different";
  assert.equal(await catalog.read(user, client, {}), null);
  docs.delete(ids[4]);
  assert.equal(await catalog.authorized(user, client), false);
});
test("MCP recent activity counts a final denial once and never returns private audit fields", () => {
  const { projectActivity } = require("../../services/mcp/inspection");
  const mk = (requestId, decision, durationMs, reason) => ({
    requestId,
    createdAt: new Date(0),
    actorSnapshot: { email: "hidden" },
    metadata: { method: "tools/call", decision, durationMs, reason, token: "hidden" }
  });
  const sample = [
    mk("one", "deny", 7, "revoked"),
    mk("one", "allow", 5, "ok"),
    mk("two", "allow", 3, "ok"),
    mk("three", "deny", -7, "hidden")
  ];
  sample[3].metadata.method = "hidden";
  const report = projectActivity(sample);
  assert.equal(report.allowed, 1);
  assert.equal(report.denied, 2);
  assert.equal(report.averageMs, 5);
  assert.equal(report.items[0].reason, "revoked");
  assert.equal(report.items[2].method, "other");
  assert.equal(report.items[2].durationMs, null);
  assert.doesNotMatch(JSON.stringify(report), /hidden|requestId|actorSnapshot/);
  assert.equal(
    projectActivity(Array.from({ length: 30 }, (_, i) => mk("id" + i, "deny", 1, "quota"))).items.length,
    10
  );
  assert.deepEqual(projectActivity([]), { allowed: 0, denied: 0, items: [], averageMs: null });
});
test("MCP legacy registrations retain their original limit, with no credential material in the admin view", () => {
  const { view } = require("../../services/mcp/management");
  const { limitFor } = require("../../services/mcp/policy");
  assert.equal(limitFor({}), 30);
  assert.equal(limitFor({ perMinute: 31 }), 30);
  assert.equal(limitFor({ perMinute: -1 }), 1);
  const old = view({ tool: "system_health", generation: "private", requests: [new Date(), new Date(0)] });
  assert.equal(old.durationHours, 8);
  assert.equal(old.independent, false);
  assert.equal(old.used, 1);
  assert.equal(old.paused, false);
  assert.equal(old.perMinute, 30);
  assert.doesNotMatch(JSON.stringify(old), /generation|requests|private/);
  for (const name of ["activity", "preview", "pause", "resume"])
    assert.ok(monitor.protectedRoute("/api/admin/core/mcp/clients/:id/" + name));
});

test("MCP scheduling skips missed occurrences and rejects unsupported AI decisions", async t => {
  const { next } = require("../../services/mcp/agents");
  const { prioritize } = require("../../services/mcp/report");
  assert.equal(
    next({ kind: "daily", hour: 8 }, Date.parse("2026-12-02T01:00:00Z")).toISOString(),
    "2026-12-03T01:00:00.000Z"
  );
  assert.equal(
    next({ kind: "daily", hour: 0 }, Date.parse("2026-12-02T16:59:59Z")).toISOString(),
    "2026-12-02T17:00:00.000Z"
  );
  assert.equal(next({ kind: "health", interval: 6 }, 0).getTime(), 21600000);
  t.mock.method(require("../../services/adminAssistantUsage"), "run", async () => ({
    content: '{"focus":"delete","command":"do not execute"}',
    calls: []
  }));
  const choice = await prioritize(
    {},
    {},
    { metrics: { failed24h: 5 }, issues: ["failures"] },
    { signal: AbortSignal.timeout(5000) }
  );
  assert.deepEqual(choice, { focus: "failures", mode: "fallback" });
});

test("Telegram and Messenger keep legacy empty pages with a scope reason and retry delay", async t => {
  const { EventEmitter } = require("node:events");
  const routes = require("../../services/mcp/zaloEvents");
  const transport = require("../../services/mcp/transport");
  const access = require("../../services/mcp/policy");
  const client = { grant: {} };
  t.mock.method(transport, "bearer", async () => ({ client, challenge: {} }));
  t.mock.method(access, "principal", async () => ({ until: Infinity }));
  t.mock.method(catalog, "names", () => []);
  for (const channel of ["telegram", "facebook"]) {
    client.tool = channel === "telegram" ? "telegram_group_send" : "facebook_messages_list";
    for (const query of [{}, { kind: "private" }, ...(channel === "telegram" ? [{ kind: "group" }] : [])]) {
      const res = Object.assign(new EventEmitter(), {
        set(headers) {
          this.headers = headers;
        },
        status(code) {
          this.code = code;
          return this;
        },
        json(body) {
          this.body = body;
        }
      });
      await routes[channel].wait({ query }, res, "https://example.invalid");
      assert.equal(res.code, 200);
      assert.deepEqual(res.headers, { "Retry-After": "60" });
      assert.deepEqual(res.body, { events: [], nextCursor: null, hasMore: false, reason: "insufficient_scope" });
    }
  }
});

test("Long-poll counters, alerts and redaction stay independent per channel", t => {
  const telemetry = require("../../services/zaloBot/waitTelemetry");
  const logger = require("../../services/logger");
  const records = [];
  const alerts = [];
  t.mock.method(logger, "info", (name, meta) => records.push({ name, meta }));
  t.mock.method(logger, "error", (name, meta) => alerts.push({ name, meta }));
  for (const channel of ["telegram", "facebook"]) {
    const trace = {
      clientRef: "abcd1234abcd1234",
      requestId: "generated",
      waitId: "generated",
      kind: "all",
      wakeReason: "rescan",
      token: "never-log",
      cursor: "never-log"
    };
    for (const status of [401, 401, 401, 503, 503, 503, 409, 200, 200, 200])
      telemetry[channel].completed(trace, status, 10, status === 200 ? 1 : 0);
    const last = records.at(-1);
    assert.equal(last.name, channel + ".inbox.completed");
    assert.equal(last.meta.rescan_recovered_total, 3);
    assert.equal(last.meta.wait_replaced_total, 1);
    assert.deepEqual(
      records.filter(a => a.name.startsWith(channel + ".wait_")).map(a => a.name),
      ["wait_repeated_401", "wait_consecutive_503", "wait_replaced", "wait_rescan_recovered"].map(
        n => channel + "." + n
      )
    );
  }
  assert.equal(alerts.length, 0);
  assert.doesNotMatch(JSON.stringify({ records, alerts }), /never-log/);
});

test("Combined Telegram wait and status require both grants before claiming quota", async t => {
  const { EventEmitter } = require("node:events");
  const routes = require("../../services/mcp/zaloEvents").telegram;
  const transport = require("../../services/mcp/transport");
  const access = require("../../services/mcp/policy");
  const client = { tool: "telegram_group_send", grant: {} };
  t.mock.method(transport, "bearer", async () => ({ client, challenge: {} }));
  t.mock.method(access, "principal", async () => ({ until: Infinity }));
  let grants;
  t.mock.method(catalog, "names", () => grants);
  for (grants of [[], ["telegram_group_messages_list"], ["telegram_private_messages_list"]]) {
    for (const method of ["wait", "status"]) {
      const res = Object.assign(new EventEmitter(), {
        status(n) {
          this.code = n;
          return this;
        },
        json(body) {
          this.body = body;
        }
      });
      await routes[method]({ query: { kind: "all" } }, res, "https://example.invalid");
      assert.equal(res.code, 403);
      assert.deepEqual(res.body, {
        error: "insufficient_scope",
        requiredScopes: ["mcp.telegram.private.messages.read", "mcp.telegram.messages.read"]
      });
    }
  }
});

test("Muse streams exactly one file with the current OAuth bearer and channel-specific metadata", async t => {
  const { uploadAsset } = require("../../examples/mcp-asset-upload");
  const { metadata } = require("../../services/mcp/attachmentLimits");
  const fs = require("node:fs/promises");
  const path = __filename;
  const data = await fs.readFile(path);
  let expected;
  const token = "only-for-this-fixture";
  const getAccessToken = () => token;
  const send = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://quangit.pro/mcp/" + expected.channel + "/assets");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.method, "POST");
    assert.equal(opts.headers.Authorization, "Bearer " + token);
    assert.equal(opts.headers["Content-Length"], String(data.length));
    assert.equal(opts.headers["Content-Type"], "application/octet-stream");
    assert.deepEqual(metadata(opts.headers["X-MCP-Meta"]), expected.meta);
    const chunks = [];
    for await (const chunk of opts.body) chunks.push(chunk);
    assert.ok(Buffer.concat(chunks).equals(data));
    return Response.json(
      { assetRef: "a".repeat(24), format: "png", expiresAt: new Date(Date.now() + 60000).toISOString() },
      { status: 201 }
    );
  });
  for (const channel of ["zalo", "telegram", "facebook"]) {
    const meta = {
      replyToMessageRef: "b".repeat(24),
      format: "png",
      ...(channel !== "facebook" && { alias: "Ảnh đã duyệt" })
    };
    expected = { channel, meta };
    const result = await uploadAsset({ channel, path, meta, getAccessToken });
    assert.equal(result.assetRef, "a".repeat(24));
  }
  await assert.rejects(uploadAsset({ channel: "arbitrary", path, meta: expected.meta, getAccessToken }));
  await assert.rejects(uploadAsset({ ...expected, path, meta: { ...expected.meta, url: "unsafe" }, getAccessToken }));
  assert.equal(send.mock.callCount(), 3);
  for (const error of ["scanner_not_configured", "/private/clamd.ctl"]) {
    send.mock.mockImplementation(async (_, options) => {
      for await (const chunk of options.body) assert.ok(chunk.length);
      return Response.json({ error }, { status: 503 });
    });
    await assert.rejects(
      uploadAsset({ channel: "zalo", path, meta: { ...expected.meta, alias: "Test" }, getAccessToken }),
      err => err.message === "Upload failed (HTTP 503)" && err.code === (error.startsWith("/") ? undefined : error)
    );
  }
  assert.throws(() => metadata("e30="));
  assert.throws(() => metadata("e30/"));
  assert.throws(() => metadata("e30".repeat(601)));
});

test("Only exact OAuth asset routes ignore ambient sessions and MCP bounds concurrent buffers", () => {
  const { CSRF_EXEMPT_PATHS: routes } = require("../../middleware/csrf");
  const exempt = path => routes.some(pattern => pattern.test(path));
  for (const channel of ["zalo", "telegram", "facebook"]) {
    const path = "/mcp/" + channel + "/assets";
    assert.equal(exempt(path), true);
    assert.equal(exempt(path + "/"), false);
    assert.equal(exempt("/api/admin/core" + path), false);
  }
  assert.equal(exempt("/api/admin/core/mcp/facebook/agent"), false);
  assert.equal(exempt("/mcp/other/assets"), false);
  const { acquire } = require("../../services/mcp/attachmentLimits");
  const first = acquire(),
    second = acquire();
  assert.equal(acquire(), null);
  first();
  const next = acquire();
  assert.equal(typeof next, "function");
  next();
  second();
});

test("MCP summary keeps pause binding but excludes redirect URLs, sessions, policies and inputs", async t => {
  const access = require("../../services/mcp/policy");
  const owner = "1".repeat(24);
  t.mock.method(access, "policy", async () => ({ enabled: true, revision: "r1" }));
  t.mock.method(access, "origin", () => "https://example.org");
  t.mock.method(models.Client, "find", filter => {
    assert.equal(filter.owner, owner);
    return {
      sort() {
        return this;
      },
      select() {
        return this;
      },
      lean() {
        return this;
      },
      cursor: () => [
        {
          _id: "mcpc_" + "x".repeat(43),
          tool: "bundle",
          name: "Reports",
          origin: "https://example.org",
          paused: true,
          generation: "private",
          redirectUri: "private",
          allowedIps: ["private"],
          sessions: [{ ref: "private" }]
        }
      ]
    };
  });
  const result = await require("../../services/mcp/management").overview({
    user: { _id: owner, role: "admin" },
    query: { view: "summary" }
  });
  assert.deepEqual(Object.keys(result).sort(), ["canManage", "clients", "enabled"]);
  assert.equal(result.clients[0].paused, true);
  assert.match(result.clients[0].pauseId, /^[a-f0-9]{64}$/);
  assert.equal(result.clients[0].originChanged, false);
  assert.equal(JSON.stringify(result).includes("private"), false);
});
