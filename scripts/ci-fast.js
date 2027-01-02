const { isAndroidTest } = require("./ci-test-files");
const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const baseSha = process.env.CI_BASE_SHA || process.argv[2] || "origin/main";
const headSha = process.env.CI_HEAD_SHA || process.argv[3] || "HEAD";
const { ISMD5_EDITOR_REQUIRE_TESTS: requireEditorTests, ...childEnv } = process.env;
const editorRequiresTests = requireEditorTests === "1";

function run(command, args, label) {
  process.stdout.write(`\n==> ${label}\n`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: childEnv
  });
  if (result.status !== 0) process.exit(result.status || 1);
}

function runTests(command, args, label) {
  if (process.env.ISMD5_EDITOR_CHECK_PHASES === "1") process.stdout.write("ISMD5_EDITOR_CHECK_PHASE tests\n");
  run(command, args, label);
}

function runUnitTests(label) {
  if (editorRequiresTests) {
    runTests(process.execPath, ["scripts/ci-test-files.js", "unit", "--require", "./test/helpers/env.js"], label);
  } else {
    runTests("npm", ["run", "test:unit"], label);
  }
}

function getChangedFiles() {
  if (process.env.CI_CHANGED_FILES) {
    return process.env.CI_CHANGED_FILES.split(/\r?\n/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  const output = execFileSync("git", ["diff", "--name-only", `${baseSha}...${headSha}`], {
    cwd: root,
    encoding: "utf8"
  });
  return output
    .split(/\r?\n/)
    .map(item => item.trim())
    .filter(Boolean);
}

const changed = getChangedFiles();
process.stdout.write(`Fast CI: ${changed.length} changed file(s)\n`);
for (const file of changed) process.stdout.write(` - ${file}\n`);

// Check static dependencies separately from the optional third-party scanner.
if (
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.GITHUB_EVENT_NAME === "pull_request" &&
  !process.env.CI_CHANGED_FILES
) {
  if (changed.some(file => /^scripts\/ci-deslop(?:\.test)?\.py$/.test(file))) {
    run("python3", ["-IB", "scripts/ci-deslop.test.py"], "Offline tests for the advisory reporter");
  }
  const mergeSha = process.env.CI_MERGE_SHA;
  if (mergeSha) {
    run(process.execPath, ["scripts/ci-module-cycles.js", baseSha, mergeSha, headSha], "Check merged module graph");
  } else if (changed.some(file => /\.[cm]?[jt]sx?$|(?:^|\/)package\.json$/.test(file))) {
    run(process.execPath, ["scripts/ci-module-cycles.js", baseSha, headSha], "Check new module cycles");
  }
  const advisory = spawnSync("python3", ["-I", "scripts/ci-deslop.py", baseSha, headSha], {
    cwd: root,
    env: { PATH: process.env.PATH },
    stdio: "inherit",
    timeout: 110000
  });
  if (advisory.status !== 0) console.log("::warning::deslop report incomplete. Continuing required checks.");
}

const allUnit = process.env.CI_ALL_UNIT === "true";
if (!changed.length && !allUnit) {
  process.stdout.write("No changed files. Nothing to test.\n");
  process.exit(0);
}

const checkableJs = changed.filter(
  file =>
    file.endsWith(".js") &&
    !file.startsWith("public/default/") &&
    !file.startsWith("public/plugins/") &&
    fs.existsSync(path.join(root, file))
);

for (const file of checkableJs) {
  run(process.execPath, ["--check", file], `Syntax: ${file}`);
}

if (checkableJs.length) {
  run("npx", ["prettier", "--check", ...checkableJs], "Formatting: changed JavaScript");
}

run(process.execPath, ["scripts/check-project.js"], "Project static checks");
run(process.execPath, ["scripts/release-hygiene.js"], "Release hygiene");

if (allUnit) {
  runUnitTests("Standard or Full mode: all unit tests");
  process.exit(0);
}

const broadImpact = [
  "package.json",
  "package-lock.json",
  "server.js",
  "app.js",
  "docker-compose.yml",
  "routers/index.js",
  "middleware/index.js",
  "services/index.js"
].some(file => changed.includes(file));

if (broadImpact) {
  runUnitTests("Shared core changed: all unit tests");
  process.exit(0);
}

const tests = new Set();
const add = (...files) => {
  for (const file of files) {
    if (!isAndroidTest(file) && fs.existsSync(path.join(root, file))) tests.add(file);
  }
};

// The built-in assistant indexes the deployment runbook within a fixed size limit.
if (changed.includes("DEPLOYMENT.md")) add("test/unit/aws-source-release.test.js");

if (
  changed.some(
    file =>
      file.startsWith(".github/workflows/") ||
      file === "scripts/ci-fast.js" ||
      file === "scripts/ci-contract-scope.js" ||
      /^(?:scripts\/ci-|ops\/ci-)/.test(file)
  )
) {
  add("test/unit/ci-auto-merge.test.js");
  add("test/unit/ci-pr-lab-evidence.test.js");
  add(
    "test/unit/ci-module-cycles.test.js",
    "test/unit/ci-contract-scope.test.js",
    "test/unit/ci-required-suites.test.js",
    "test/unit/ci-workflow-scope.test.js",
    "test/unit/ci-consolidated-scope.test.js",
    "test/unit/ci-economy.test.js",
    "test/unit/ci-admission-shadow.test.js",
    "test/unit/ci-free-cutover.test.js",
    "test/unit/ci-admission-lifecycle.test.js",
    "test/unit/ci-admission-route.test.js",
    "test/unit/ci-admission-queue.test.js",
    "test/unit/ci-editor-policy.test.js",
    "test/unit/ci-ui-runner.test.js",
    "test/unit/ci-multirole-queue.test.js",
    "test/unit/ci-admission-event.test.js",
    "test/unit/ci-admission-receipts.test.js",
    "test/unit/ci-admission-receiver.test.js",
    "test/unit/ci-controlled-recovery.test.js",
    "test/unit/ci-coordinator.test.js"
  );
}

if (
  changed.some(file =>
    /^(?:services\/ciEconomy\.js|services\/tasks\/adapters\/githubActions\.js|scripts\/(?:production-updates|update-agent)\.php|admin-assets\/js\/admin-updates(?:-[a-z]+)?\.js|routers\/admin(?:Updates)?\.js|config\/task-coverage\.json)$/.test(
      file
    )
  )
) {
  add("test/unit/ci-economy.test.js");
}

if (
  changed.some(file =>
    [
      "scripts/ci-production-gate.sh",
      "scripts/ci-pr-lab-evidence.cjs",
      "scripts/ci-editor-policy.cjs",
      ".github/workflows/deploy.yml"
    ].includes(file)
  )
) {
  add("test/unit/ci-production-gate.test.js");
}

if (
  changed.some(file =>
    /^(scripts\/(local-(release|ops)|pack-personal-addon)\.js|templates\/personal-addon\/)/.test(file)
  )
) {
  add("test/unit/local-release.test.js");
}

for (const file of changed) {
  if (file.startsWith("test/unit/") && file.endsWith(".test.js")) add(file);
}
if (
  changed.some(file =>
    /^(?:scripts\/ci-lab-|services\/labDisasterRecovery\.js$|services\/tasks\/adapters\/labDr\.js$|ops\/ci-lab-|test\/unit\/ci-lab-)/.test(
      file
    )
  )
) {
  add(
    "test/unit/ci-lab-recovery.test.js",
    "test/unit/ci-lab-bootstrap.test.js",
    "test/unit/ci-lab-r2.test.js",
    "test/unit/ci-lab-r2-cli.test.js",
    "test/unit/ci-lab-observer.test.js",
    "test/unit/ci-lab-observer-publish.test.js",
    "test/unit/ci-lab-heartbeat.test.js",
    "test/unit/ci-lab-heartbeat-transport.test.js",
    "test/unit/ci-lab-observer-cycle.test.js",
    "test/unit/ci-lab-scheduled.test.js"
  );
}

if (
  changed.some(file => file.startsWith("views/") || file.startsWith("public/css/") || file.startsWith("public/js/"))
) {
  add(
    "test/unit/frontend.test.js",
    "test/unit/frontend-i18n.test.js",
    "test/unit/action-ui.test.js",
    "test/unit/loading-ui.test.js",
    "test/unit/page-loader.test.js",
    "test/unit/page-loader-modes.test.js",
    "test/unit/admin-frontend-refinement.test.js",
    "test/unit/admin-page.test.js",
    "test/unit/admin-modularization.test.js",
    "test/unit/core-platform-foundations.test.js"
  );
}

if (
  changed.some(file =>
    [
      "services/frontendI18n.js",
      "services/i18n.js",
      "services/view.js",
      "middleware/response.js",
      "routers/system.js",
      "public/js/i18n.js",
      "public/js/scripts.js",
      "public/js/auth-forms.js"
    ].includes(file)
  )
)
  add("test/unit/page-i18n.test.js", "test/unit/frontend-i18n.test.js", "test/unit/i18n.test.js");

if (changed.some(file => file.startsWith("admin-assets/js/") || file === "services/adminBrowserAssets.js"))
  add("test/unit/admin-browser-assets.test.js", "test/unit/admin-modularization.test.js");

if (changed.some(file => file.startsWith("services/urlBlocklist")))
  add(
    "test/unit/url-blocklist.test.js",
    "test/unit/url-blocklist-v2.test.js",
    "test/unit/url-blocklist-delivery.test.js"
  );

if (changed.includes("services/announcementTemplateWorker.js")) add("test/unit/announcement-i18n.test.js");

const addonSlugs = new Set();
for (const file of changed) {
  const match = file.match(/^examples\/addons\/([^/]+)\//);
  if (match) addonSlugs.add(match[1]);
}

if (addonSlugs.size) {
  add("test/unit/addons.test.js", "test/unit/addon-native.test.js", "test/unit/addon-examples.test.js");

  for (const slug of addonSlugs) {
    add(`test/unit/${slug}.test.js`);
    if (slug === "personal-profile") add("test/unit/personal-profile.test.js");
    if (slug === "banking") add("test/unit/banking.test.js");
    if (slug === "food-order") {
      add(
        "test/unit/food-order-auto.test.js",
        "test/unit/food-order-statistics.test.js",
        "test/unit/food-order-recovery.test.js"
      );
    }
  }
}

const taskScope =
  /^(?:services\/tasks\/|models\/Task(?:CenterSettings|Event|NotificationReceipt|ReconcileCheckpoint|Step)\.js$|scripts\/task-(?:coverage|reconcile|journal)-|test\/unit\/task-center-)/;
const featureMap = [
  {
    match:
      /^(?:services\/incident(?:s|Center|Summary|Workspace|Assignment)\.js|admin-assets\/js\/incident-center\.js|routers\/incidentCenter\.js|models\/Incident\w*\.js)$/m,
    tests: ["test/unit/incident-center.test.js", "test/unit/log-formatter.test.js"]
  },
  {
    match: new RegExp(taskScope.source, "m"),
    tests: fs
      .readdirSync(path.join(root, "test/unit"))
      .filter(file => /^task-center-.*\.test\.js$/.test(file))
      .map(file => "test/unit/" + file)
  },
  {
    match: /codeEditor|code-editor/,
    tests: [
      "test/unit/code-editor.test.js",
      "test/unit/code-editor-access.test.js",
      "test/unit/code-editor-preview.test.js",
      "test/unit/code-editor-publish.test.js"
    ]
  },
  {
    match: /slo.capacity|sloCapacity|clusterCapacity|ClusterCapacity/i,
    tests: ["test/unit/slo-capacity.test.js", "test/unit/cluster-capacity.test.js"]
  },
  {
    match: /auth|login|password|totp|2fa|two-factor|passkey|session-policy|sessionPolicy|accountControl/i,
    tests: [
      "test/unit/auth-links.test.js",
      "test/unit/auth-redirect.test.js",
      "test/unit/passkeys.test.js",
      "test/unit/totp.test.js",
      "test/unit/two-factor-security.test.js",
      "test/unit/account-control.test.js"
    ]
  },
  {
    match: /notification|push/i,
    tests: [
      "test/unit/notification-preferences.test.js",
      "test/unit/notification-senders.test.js",
      "test/unit/push.test.js",
      "test/unit/push-worker.test.js"
    ]
  },
  {
    match: /analytics/i,
    tests: ["test/unit/analytics-realtime.test.js", "test/unit/analytics-writer.test.js"]
  },
  {
    match: /realtime|presence|rateLimit|redis/i,
    tests: [
      "test/unit/analytics-realtime.test.js",
      "test/unit/realtime-cluster.test.js",
      "test/unit/redis-cache-driver.test.js",
      "test/unit/security-hardening-2.test.js"
    ]
  },
  {
    match: /cron/i,
    tests: ["test/unit/cron-history.test.js", "test/unit/cron-schedule.test.js", "test/unit/cleanup-cron.test.js"]
  },
  {
    match: /email/i,
    tests: [
      "test/unit/email-security.test.js",
      "test/unit/email-verification-registration.test.js",
      "test/unit/login-email-history.test.js"
    ]
  },
  {
    match: /addon/i,
    tests: [
      "test/unit/addons.test.js",
      "test/unit/addon-native.test.js",
      "test/unit/addon-storage.test.js",
      "test/unit/addon-user-menu.test.js"
    ]
  },
  {
    match: /systemHealth|system-health|systemTasks|system-tasks|systemUpdates|system-updates|system-log/i,
    tests: [
      "test/unit/system-health.test.js",
      "test/unit/system-tasks.test.js",
      "test/unit/system-updates.test.js",
      "test/unit/system-logs-ui.test.js"
    ]
  },
  {
    match: /i18n|language|locale/i,
    tests: ["test/unit/i18n.test.js", "test/unit/language-inputs.test.js", "test/unit/languages-managed.test.js"]
  },
  {
    match: /siteSettings|site-settings|siteDescription|maintenance/i,
    tests: ["test/unit/site-settings.test.js", "test/unit/site-description.test.js", "test/unit/maintenance.test.js"]
  },
  {
    match: /backup|disasterRecovery/i,
    tests: [
      "test/unit/backup-archive-stream.test.js",
      "test/unit/backup-create-lease.test.js",
      "test/unit/backup-create-route.test.js",
      "test/unit/backup-staging.test.js",
      "test/unit/backup-integrity.test.js",
      "test/unit/backupFormat.test.js",
      "test/unit/backup-transfer.test.js",
      "test/unit/backup-bundle-import.test.js",
      "test/unit/backup-upload-jobs.test.js",
      "test/unit/backup-upload-reservations.test.js",
      "test/unit/disaster-recovery.test.js",
      "test/unit/backup-source-prepare.test.js",
      "test/unit/backup-source-resolver.test.js",
      "test/unit/backup-github-source.test.js",
      "test/unit/backup-recovery-preview.test.js",
      "test/unit/backup-rebuild-provenance.test.js",
      "test/unit/backup-recovery-host.test.js",
      "test/unit/migration-rollback-gate.test.js",
      "test/unit/recovery-phase2-acceptance.test.js",
      "test/unit/recovery-phase3-acceptance.test.js"
    ]
  },
  {
    match: /migration/i,
    tests: ["test/unit/migration-rollback-gate.test.js", "test/unit/backup-recovery-host.test.js"]
  },
  {
    match: /ssh/i,
    tests: ["test/unit/ssh-terminal.test.js", "test/unit/ssh-revocation.test.js"]
  },
  {
    match: /audit/i,
    tests: ["test/unit/audit.test.js"]
  }
];

const changedText = changed.join("\n");
for (const group of featureMap) {
  if (group.match.test(changedText)) add(...group.tests);
}

if (
  changed.some(file =>
    /^(services\/storage|models\/Storage|models\/AddonPublicShare|services\/addons\/publicShares)/.test(file)
  )
) {
  add("test/unit/storage-lifecycle.test.js");
}
const coreFiles = changed.filter(file => /^(models|routers|services|middleware)\/.+\.js$/.test(file));
const coreSourceChanged = coreFiles.length > 0;
const unknownCore = coreFiles.some(
  file =>
    !featureMap.some(
      group =>
        group.match.test(file) &&
        group.tests.length > 0 &&
        group.tests.every(testFile => fs.existsSync(path.join(root, testFile)))
    )
);
const taskAndOtherCore = changed.some(file => taskScope.test(file)) && coreFiles.some(file => !taskScope.test(file));

if (coreSourceChanged && (tests.size === 0 || unknownCore || taskAndOtherCore)) {
  process.stdout.write("\nNo safe targeted mapping for changed core source; using all unit tests.\n");
  runUnitTests("Fallback: all unit tests");
  process.exit(0);
}

if (!tests.size && editorRequiresTests) tests.add("test/unit/code-editor-publish.test.js");

if (!tests.size) {
  process.stdout.write("\nNo unit test group is needed for these files. Fast CI complete.\n");
  process.exit(0);
}

const selected = [...tests].sort();
process.stdout.write(`\nSelected ${selected.length} targeted unit test file(s):\n`);
for (const file of selected) process.stdout.write(` - ${file}\n`);

runTests(process.execPath, ["--test", ...selected], "Targeted unit tests");
