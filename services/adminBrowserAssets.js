"use strict";

const path = require("node:path");

const prefix = "/api/admin/assets";
const directory = path.join(__dirname, "../admin-assets");

// Empty rules are shared Dashboard code for verified administrators, including delegated roles.
const files = {
  "css/admin-navigation.css": {
    entry: true
  },
  "css/backup-center.css": { grants: ["backups.read"] },
  "css/database-explorer.css": { grants: ["database.read"] },
  "css/workflow-studio.css": { grants: ["updates.read"] },
  "css/github-center.css": { grants: ["updates.read"] },
  "css/task-center-header.css": {
    grants: ["system.read", "tasks.read"]
  },
  "css/admin-ssh-terminal.css": {
    grants: ["*"]
  },
  "css/layout-studio.css": {
    grants: ["layout.read", "settings.read", "email.read"]
  },
  "js/addon-manager.js": {
    grants: ["addons.manage"]
  },
  "js/admin-access.js": {
    entry: true
  },
  "js/admin-assistant.js": {
    grants: ["*"]
  },
  "js/admin-browser-storage.js": {
    grants: ["storage.read"]
  },
  "js/redis-manager.js": { grants: ["redis.read"] },
  "js/redis-editor.js": { grants: ["redis.read"] },
  "js/redis-operations.js": { grants: ["redis.read"] },
  "js/admin-cache-monitor.js": {
    grants: ["cache.read"]
  },
  "js/admin-cache-rebuild.js": {
    grants: ["cache.read"]
  },
  "js/admin-docker-build.js": {
    grants: ["docker.read"]
  },
  "js/admin-docker-detail.js": {
    grants: ["docker.read"]
  },
  "js/admin-docker-operations.js": {
    grants: ["docker.read"]
  },
  "js/admin-docker.js": {
    grants: ["docker.read"]
  },
  "js/admin-email.js": {
    grants: ["email.read", "users.read"]
  },
  "js/admin-navigation.js": {},
  "js/egress.js": { grants: ["*"] },
  "js/admin-operations-tools.js": {
    grants: ["system.read", "layout.code", "cache.read", "capacity.read", "database.performance.read"]
  },
  "js/admin-operations.js": {},
  "js/admin-ssh.js": {
    grants: ["*"]
  },
  "js/admin-tracing.js": {
    grants: ["system.read"]
  },
  "js/workflow-studio.js": { grants: ["updates.read"] },
  "js/workflow-edits.js": { grants: ["layout.code"] },
  "js/packages.js": { grants: ["updates.read"] },
  "js/admin-github-center.js": { grants: ["updates.read"] },
  "js/admin-github-configuration.js": { grants: ["updates.read"] },
  "js/admin-release-progress.js": { grants: ["layout.code", "updates.read", "backups.read"] },
  "js/admin-updates-ci.js": { grants: ["updates.read"] },
  "js/admin-updates-center.js": { grants: ["updates.read"] },
  "js/admin-updates.js": {
    grants: ["updates.read"]
  },
  "js/admin.js": {},
  "js/admin/addons.js": {
    grants: ["addons.manage"]
  },
  "js/admin/affiliate.js": {
    grants: ["affiliate.read"]
  },
  "js/admin/analytics.js": {
    grants: ["analytics.read"]
  },
  "js/admin/android.js": {
    grants: ["android.read"]
  },
  "js/admin/automation-batches.js": {
    grants: ["android.read"]
  },
  "js/admin/automation-packages.js": {
    grants: ["android.read"]
  },
  "js/admin/automation-triggers.js": {
    grants: ["android.read"]
  },
  "js/admin/automation.js": {
    grants: ["android.read"]
  },
  "js/admin/code-editor-tools.js": {
    grants: ["layout.code"]
  },
  "js/admin/code-editor-problems.js": { grants: ["layout.code"] },
  "js/admin/code-editor-git.js": { grants: ["layout.code"] },
  "js/admin/code-editor-preview.js": { grants: ["layout.code"] },
  "js/admin/code-editor-search.js": { grants: ["layout.code"] },
  "js/admin/code-editor-history.js": { grants: ["layout.code"] },
  "js/admin/code-editor-tree.js": { grants: ["layout.code"] },
  "js/admin/code-editor-mobile.js": { grants: ["layout.code"] },
  "js/admin/code-editor-assistant.js": { grants: ["layout.code"] },
  "js/admin/code-editor-room.js": { grants: ["layout.code"] },
  "js/admin/code-editor-project.js": { grants: ["layout.code"] },
  "js/admin/code-editor-layout.js": { grants: ["layout.code"] },
  "js/admin/code-editor-session.js": {
    grants: ["layout.code"]
  },
  "js/admin/code-editor-publication.js": { grants: ["layout.code"] },
  "js/admin/code-editor.js": {
    grants: ["layout.code"]
  },
  "js/admin/support.js": { grants: ["support.write"] },
  "js/admin/commerce.js": {
    grants: ["commerce.read"]
  },
  "js/admin/config-center.js": {
    grants: ["settings.read"]
  },
  "js/admin/deposits.js": {
    grants: ["deposits.read"]
  },
  "js/admin/error-pages.js": {
    grants: ["settings.read", "layout.read"]
  },
  "js/admin/mobile-app.js": {
    grants: ["settings.read"]
  },
  "js/admin/cloudflare-manager.js": { grants: ["cloudflare.read"] },
  "js/admin/nginx.js": {
    grants: ["nginx.read"]
  },
  "js/admin/osint.js": {
    grants: ["addons.manage"]
  },
  "js/admin/overview.js": {},
  "js/admin/security.js": {},
  "js/admin/seo.js": {
    grants: ["seo.read"]
  },
  "js/admin/system-cron.js": { grants: ["cron.read"] },
  "js/admin/system-backups.js": { grants: ["backups.read"] },
  "js/admin/system-journals.js": { grants: ["system.read", "audit.read"] },
  "js/admin/system.js": {},
  "js/admin-backup-center.js": { grants: ["backups.read"] },
  "js/admin-backup-library.js": { grants: ["backups.read"] },
  "js/admin/users.js": {
    grants: ["users.read"]
  },
  "js/admin/wallets.js": {
    grants: ["wallets.read"]
  },
  "js/admin/website-settings.js": { grants: ["settings.read"] },
  "js/admin/website-notifications.js": { grants: ["notifications.write"] },
  "js/admin/website.js": {},
  "js/api-management.js": {
    grants: ["api.read"]
  },
  "js/api-monitor.js": {
    grants: ["api.read"]
  },
  "js/audit-log.js": {
    grants: ["audit.read"]
  },
  "js/backup-recovery.js": {
    grants: ["backups.read"]
  },
  "js/core-platform-guide.js": {},
  "js/core-storage-view.js": { grants: ["storage.read"] },
  "js/core-platform-loadbalancer.js": { grants: ["loadbalancer.read"] },
  "js/core-platform-database.js": { grants: ["database.read"] },
  "js/core-platform-permissions.js": { grants: ["permissions.read"] },
  "js/core-platform-modules.js": { grants: ["modules.read"] },
  "js/core-platform-cache.js": { grants: ["cache.read"] },
  "js/core-platform-storage.js": { grants: ["storage.read"] },
  "js/core-platform-migrations.js": { grants: ["migrations.read"] },
  "js/core-platform-features.js": { grants: ["features.read"] },
  "js/core-platform-incidents.js": { grants: ["incidents.read"] },
  "js/core-platform.js": {},
  "css/credentials.css": { grants: ["secrets.read"] },
  "js/credentials.js": {
    grants: ["secrets.read"]
  },
  "js/data-transfer.js": {
    grants: ["transfer.read"]
  },
  "js/database-documents.js": {
    grants: ["database.read"]
  },
  "js/database-explorer.js": {
    grants: ["database.read"]
  },
  "js/database-governance.js": {
    grants: ["database.read"]
  },
  "js/database-profile.js": {
    grants: ["database.read"]
  },
  "js/database-batches.js": {
    grants: ["database.read"]
  },
  "js/database-streams.js": {
    grants: ["database.read"]
  },
  "js/database-records.js": {
    grants: ["database.read"]
  },
  "js/database-library.js": {
    grants: ["database.read"]
  },
  "js/database-trends.js": {
    grants: ["database.read"]
  },
  "js/database-workbench.js": {
    grants: ["database.read"]
  },
  "js/document-studio-tools.js": {
    grants: ["settings.read", "layout.read", "email.read"]
  },
  "js/document-studio.js": {
    grants: ["settings.read", "layout.read", "email.read"]
  },
  "css/incident-center.css": { grants: ["incidents.read"] },
  "js/incident-filters.js": { grants: ["incidents.read"] },
  "js/incident-center.js": {
    grants: ["incidents.read"]
  },
  "js/keyring-center.js": {
    grants: ["secrets.read"]
  },
  "js/language-editor.js": {
    grants: ["languages.read"]
  },
  "js/layout-editor.js": {
    grants: ["layout.read"]
  },
  "js/layout-studio-pro.js": {
    grants: ["settings.read", "layout.read", "email.read"]
  },
  "js/log-formatter.js": {},
  "js/login-methods-admin.js": {
    grants: ["settings.read"]
  },
  "js/fcm.js": { grants: ["secrets.read"] },
  "js/telegram-roles.js": { grants: ["telegram.read"] },
  "js/telegram-api.js": { grants: ["telegram.read"] },
  "js/telegram-fields.js": { grants: ["telegram.read"] },
  "js/telegram-store.js": { grants: ["telegram.read"] },
  "js/channel-api.js": { grants: ["zalo.read", "mcp.write"] },
  "js/zalo-photo.js": { grants: ["zalo.read", "telegram.read", "mcp.write"] },
  "js/zalo-format.js": { grants: ["zalo.read", "telegram.read"] },
  "js/zalo-composer.js": { grants: ["zalo.read", "telegram.read"] },
  "js/zalo.js": { grants: ["zalo.read", "telegram.read"] },
  "js/mcp-chatgpt.js": { grants: ["mcp.read"] },
  "js/mcp.js": { grants: ["mcp.read"] },
  "js/mcp-zalo.js": { grants: ["mcp.read"] },
  "js/facebook-tools.js": { grants: ["mcp.write"] },
  "js/facebook.js": { grants: ["mcp.write"] },
  "js/mcp-desk.js": { grants: ["mcp.read"] },
  "js/mcp-workspace.js": { grants: ["mcp.read"] },
  "js/management.js": {
    grants: ["modules.read"]
  },
  "js/nginx-text.js": {
    grants: ["nginx.read"]
  },
  "js/operation-inspector.js": {
    grants: ["audit.read", "incidents.read", "system.read", "jobs.read", "repair.read", "users.read", "backups.read"]
  },
  "js/release-smoke.js": {
    grants: ["system.read"]
  },
  "css/repair-center.css": { grants: ["repair.read"] },
  "js/repair-recovery.js": { grants: ["repair.read"] },
  "js/repair-center.js": {
    grants: ["repair.read"]
  },
  "js/retention-manager.js": {
    grants: ["retention.read"]
  },
  "js/url-blocklist.js": { grants: ["security.read"] },
  "css/security-defense.css": { grants: ["security.read"] },
  "js/defense-overview.js": { grants: ["security.read"] },
  "js/security-defense.js": {
    grants: ["security.read"]
  },
  "js/slo-capacity.js": {
    grants: ["system.read"]
  },
  "js/studio-assets.js": { grants: ["layout.read"] },
  "js/studio-history.js": { grants: ["layout.read"] },
  "js/studio-pages.js": { grants: ["layout.read"] },
  "js/studio-publication.js": { grants: ["layout.read"] },
  "js/studio-source.js": { grants: ["layout.read"] },
  "js/studio-system-pages.js": { grants: ["layout.read"] },
  "js/studio-blocks.js": { grants: ["layout.read"] },
  "js/studio-builder.js": { grants: ["layout.read"] },
  "js/studio-conflicts.js": { grants: ["layout.read"] },
  "js/studio-monaco.js": { grants: ["layout.code"] },
  "js/studio-themes.js": { grants: ["layout.read"] },
  "js/studio-workspaces.js": { grants: ["layout.read"] },
  "js/studio-reviews.js": { grants: ["layout.read"] },
  "js/studio-theme.js": {
    grants: ["layout.read"]
  },
  "js/studio-legal-pages.js": {
    grants: ["layout.read"]
  },
  "js/system-guide.js": {},
  "css/system-health.css": { grants: ["system.read"] },
  "js/system-health-metrics.js": { grants: ["system.read"] },
  "js/system-health.js": {
    grants: ["system.read"]
  },
  "js/system-tasks.js": {
    grants: ["system.read", "tasks.read", "jobs.read"]
  },
  "js/admin-workers.js": { grants: ["jobs.read"] },
  "js/task-center-operations.js": {
    grants: ["jobs.read"]
  },
  "js/task-center-header.js": {
    grants: ["system.read", "tasks.read"]
  },
  "js/task-center-live.js": {
    grants: ["system.read", "tasks.read"]
  },
  "js/task-center-v2.js": {
    grants: ["system.read", "tasks.read"]
  },
  "js/trash.js": {
    grants: ["trash.read"]
  },
  "js/ui-admin.js": {},
  "js/system-map.js": {
    grants: ["loadbalancer.read"]
  },
  "js/vps-enrollment.js": {
    grants: ["vps.provision", "vps.configure"]
  },
  "js/vps-fleet.js": {
    grants: ["loadbalancer.read", "capacity.read"]
  },
  "js/webhooks.js": {
    grants: ["webhooks.read"]
  }
};

function lookup(name) {
  return typeof name === "string" && Object.hasOwn(files, name) ? files[name] : null;
}

module.exports = { prefix, directory, lookup, files: Object.freeze(files) };
