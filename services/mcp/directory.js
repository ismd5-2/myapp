"use strict";
const catalog = require("./catalog");
const { tools } = require("./observations");
const permissions = require("../adminPermissions");
const mika = require("../mika/delegation");
const facebook = require("../facebook/delegation");
const zalo = require("../zaloBot/delegation");
const bots = [
  ["zalo", zalo],
  ["telegram", zalo.telegram]
];
const special = {
  ...Object.fromEntries(Object.keys(facebook.scopes).map(name => [name, ["role=admin", "system.write"]])),
  ...Object.fromEntries(
    bots.flatMap(([channel, adapter]) =>
      adapter.names.map(name => [
        name,
        [
          channel + ".write",
          ...(name.includes("_messages_") ||
          [channel + "_attachment_read", "zalo_link_preview", channel + "_voice_transcribe"].includes(name)
            ? [channel + ".messages.read"]
            : name.startsWith(channel + "_private_reply")
              ? [channel + ".messages.read", channel + ".private.reply"]
              : [channel + "_group_list", channel + "_delivery_status", channel + "_bot_info"].includes(name)
                ? []
                : [channel + ".groups.send"])
        ]
      ])
    )
  ),
  chatgpt_exchange: ["role=admin", "system.write", "secrets.write"],
  task_status: ["tasks.read"],
  task_watchlist: ["tasks.read"],
  system_health: ["system.read"],
  system_version: ["system.read"],
  notifyvn_send: ["notifications.write"],
  task_retry_request: ["tasks.read", "tasks.actions", "backups.read", "backups.verify"],
  addon_report: ["addons.manage"]
};
const profiles = {
  Viewer: ["system_health", "system_version", "system_overview"],
  Monitor: ["system_health", "task_summary", "backup_health", "system_metrics"],
  Investigation: ["release_incidents", "api_performance", "ci_efficiency"],
  Audience: ["seo_snapshot", "visitor_trends"],
  Commerce: ["menu_trends", "deposit_reconciliation"],
  Diagnostics: ["notification_diagnostics", "mika_readiness"],
  Triage: ["task_summary", "task_reconciliation", "incident_triage", "release_assessment"],
  Support: ["support_queue", "support_reply_draft"],
  Publishing: ["translation_health", "addon_compatibility"],
  Mobile: ["android_device_health", "mika_readiness"],
  Restaurant: ["food_order_summary"],
  Developer: [
    "github_ci_status",
    "github_pr_status",
    "deployment_status",
    "deployment_history",
    "deployment_verify",
    "github_ci_diagnostics"
  ],
  DevOps: ["system_health", "vps_health", "docker_health", "backup_health", "deployment_verify", "loadbalancer_status"],
  Database: ["database_health", "database_index_health", "cache_statistics", "backup_recovery_readiness"],
  Security: ["logs_summary", "incident_list", "security_overview", "permission_review"],
  Operator: ["task_list", "task_failures", "task_summary", "incident_list", "backup_health"]
};
const proposals = require("./requests");
function directory(user, enabled = false, actions = {}, facebookChannels) {
  const entries = Object.entries(catalog.scopes).map(([name, scope]) => {
    const bot = bots.find(([, adapter]) => adapter.names.includes(name))?.[1];
    const linked = mika.tools.includes(name);
    const required = linked
      ? ["mika.read", "android.write", "mika.run", "mika.approve", "mika.cancel"]
      : tools[name]?.grants || proposals.actions[name]?.grants || special[name];
    if (!required) throw Error("Unclassified MCP permission");
    const allowed =
      (!Object.hasOwn(facebook.scopes, name) || enabled) &&
      (name !== "facebook_recent_conversations" || !!facebookChannels?.some(c => c.managed)) &&
      (!name.startsWith("facebook_page_") || !!facebookChannels?.some(c => c.channel === "page")) &&
      (!bot || (enabled && required.every(k => permissions.can(user, k)))) &&
      (!proposals.has(name) || !!actions[name]) &&
      (enabled || !tools[name]?.advanced) &&
      catalog.permitted(
        user,
        Object.hasOwn(facebook.scopes, name) ? facebook.tool : bot ? bot.tool : linked ? "mika_task_propose" : name,
        facebookChannels
      );
    const risk = proposals.has(name)
      ? proposals.actions[name].apply
        ? "R2"
        : "R3"
      : [
            "mika_task_propose",
            "mika_task_cancel",
            "task_retry_request",
            "notifyvn_send",
            "chatgpt_exchange",
            "facebook_reply_send",
            ...facebook.writes,
            "facebook_photo_upload",
            "facebook_messages_ack",
            "zalo_private_reply_send",
            "zalo_asset_upload",
            "zalo_voice_transcribe",
            "zalo_chat_action",
            "zalo_send_voice",
            "zalo_send_sticker",
            "zalo_send_file",
            "zalo_group_messages_ack",
            "zalo_private_messages_ack",
            "telegram_private_reply_send",
            "telegram_asset_upload",
            "telegram_voice_transcribe",
            "telegram_chat_action",
            "telegram_send_voice",
            "telegram_send_sticker",
            "telegram_send_file",
            "telegram_group_messages_ack",
            "telegram_private_messages_ack",
            zalo.telegram.tool,
            zalo.tool
          ].includes(name)
        ? "R2"
        : name.endsWith("_preview")
          ? "R1"
          : "R0";
    return {
      name,
      scope,
      risk,
      kind: linked ? "mika" : catalog.bundleTools.includes(name) ? "bundle" : "single",
      required: [
        "mcp.write",
        ...(tools[name]?.adminOnly ? ["role=admin"] : []),
        ...required.map(g =>
          g === "tasks.read" ? "tasks.read / system.read" : g === "tasks.actions" ? "tasks.actions / system.write" : g
        )
      ],
      allowed
    };
  });
  const pickable = new Set(entries.filter(e => e.allowed && e.kind === "bundle").map(e => e.name));
  return {
    entries,
    profiles: Object.fromEntries(
      Object.entries(profiles)
        .map(([key, names]) => [key, names.filter(n => pickable.has(n))])
        .filter(([, names]) => names.length)
    ),
    canInspect: permissions.can(user, "mcp.read")
  };
}
module.exports = { directory };
