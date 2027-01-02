/** Admin update manager. Host actions are executed through a forced-command SSH key. */
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { Client } = require("ssh2");
const AppError = require("./appError");
const logger = require("./logger");

const watchers = new Set();
let timer = null;
let last = null;
let lastPublished = null;
let busy = false;
let productionTimer = null;
let cachedProduction = null;
let profileEpoch = 0;
let pendingProduction = null;
let productionReadAt = 0;
let cachedSetup = null;
let pendingSetup = null;
let setupReadAt = 0;
const repositoryName = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
const profileName = /^(?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/;
const setupStatuses = [
  "idle",
  "validating",
  "provisioning",
  "dispatch_pending",
  "queued",
  "running",
  "verified_waiting_activation",
  "failed",
  "expired",
  "active"
];
const setupPinStep = "verify / Verify candidate production SSH key with host pin";
const setupWorkflowSteps = [
  "validate / Verify profile and exact workflow source",
  ...["verify", "verify-isolated"].flatMap(job => [
    job + " / Run actions/checkout@v4",
    job + " / Verify candidate credential digest",
    job + " / Verify approved production hostname, user and port",
    job + " / Verify candidate production SSH key with host pin"
  ])
];

function fingerprint(key) {
  return "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/g, "");
}

function settings() {
  return {
    enabled: hostAgentEnabled(),
    host: process.env.UPDATE_SSH_HOST || "host.docker.internal",
    port: Number(process.env.UPDATE_SSH_PORT || 22),
    username: process.env.UPDATE_SSH_USER || "root",
    privateKeyPath: process.env.UPDATE_SSH_PRIVATE_KEY || "/run/secrets/system_update_key",
    expectedFingerprint: String(process.env.UPDATE_SSH_FINGERPRINT || "").trim()
  };
}

/**
 * Cổng bật/tắt cho toàn bộ bề mặt SSH-tới-host (updater, VPS fleet, docker operations).
 *
 * Mặc định là BẬT để các deployment hiện có không đổi hành vi. Đặt
 * UPDATE_SSH_ENABLED=false để container web không giữ/không dùng private key nữa;
 * khi đó mọi thao tác hạ tầng trả "host_agent_unavailable" thay vì mở kết nối.
 */
function hostAgentEnabled() {
  return String(process.env.UPDATE_SSH_ENABLED || "true").toLowerCase() !== "false";
}

async function available() {
  if (!hostAgentEnabled()) return false;
  const config = settings();
  if (!config.expectedFingerprint || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    return false;
  try {
    const stat = await fs.stat(config.privateKeyPath);
    return stat.isFile() && stat.size > 0 && stat.size <= 65536;
  } catch {
    return false;
  }
}

const editorToolsStart = /^editor-tools [a-f0-9]{24} start$/;
const editorSubmission = /^editor-(publish|apply|check) [a-f0-9]{24} [a-f0-9]{40}$/;

const editorPreview =
  /^editor-preview [a-f0-9]{32} (config|start|state|sync|stop|provision-check|provision-status|provision)$/;

function allowed(command) {
  return (
    /^admin-operations nginx-(snapshot|config|https|sources|logs|preview|execute|receipt|blocklist-bootstrap|blocklist-counts)$/.test(
      command
    ) ||
    /^admin-operations (snapshot|incident-nginx-check|incident-nginx-apply|capacity-reserve|capacity-release|cleanup-preview|cleanup-execute|branches|compare|staging-start|staging-state|staging-stop|dependency-scan)$/.test(
      command
    ) ||
    command === "check" ||
    command === "status" ||
    command === "update-email-status" ||
    command === "assistant-status" ||
    editorSubmission.test(command) ||
    editorPreview.test(command) ||
    /^editor-status [a-f0-9]{24}$/.test(command) ||
    command === "editor-source-head" ||
    /^editor-source [a-f0-9]{40} (0|[1-9][0-9]{0,8})$/.test(command) ||
    /^editor-log [a-f0-9]{24} (runner|checks|tests|build|rollout|push) [0-9]{1,6}$/.test(command) ||
    /^editor-tools [a-f0-9]{24} (start|state|input|resize|interrupt|debug|file|stop)$/.test(command) ||
    /^editor-git [a-f0-9]{40}$/.test(command) ||
    /^editor-blame [a-f0-9]{40} [1-9][0-9]{0,8}$/.test(command) ||
    /^docker-inventory (0|[1-9][0-9]{0,4})$/.test(command) ||
    command === "docker-resources" ||
    command === "docker-signals" ||
    /^docker-history [a-f0-9]{64} (1h|24h|7d)$/.test(command) ||
    /^docker-detail [a-f0-9]{64}$/.test(command) ||
    /^docker-build-approval [a-z0-9][a-z0-9_-]{1,35} [a-z0-9][a-z0-9_-]{0,35} (build|update) [a-f0-9]{40} (grant|revoke)$/.test(
      command
    ) ||
    /^docker-build-preview [a-z0-9][a-z0-9_-]{1,35} [a-z0-9][a-z0-9_-]{0,35} (build|update)$/.test(command) ||
    /^docker-build-start [a-f0-9]{24} [a-f0-9]{40} [a-z0-9][a-z0-9_-]{1,35} [a-z0-9][a-z0-9_-]{0,35} (build|update) [a-f0-9]{40} (none|sha256:[a-f0-9]{64}) (none|[a-f0-9]{64})$/.test(
      command
    ) ||
    /^docker-build-status [a-f0-9]{24}$/.test(command) ||
    /^docker-operation-approval [a-f0-9]{64} [a-f0-9]{40} (grant|revoke)$/.test(command) ||
    /^docker-operation-preview [a-f0-9]{64} (start|stop|restart)$/.test(command) ||
    /^docker-operation-execute [a-f0-9]{24} [a-f0-9]{40} [a-f0-9]{64} (start|stop|restart)$/.test(command) ||
    /^docker-operation-receipt [a-f0-9]{24}$/.test(command) ||
    /^docker-logs [a-f0-9]{64} (50|100|200|500) (0|[1-9][0-9]{0,11})$/.test(command) ||
    /^assistant-patch [a-f0-9]{24} [a-f0-9]{40}$/.test(command) ||
    /^assistant-patch-status [a-f0-9]{24}$/.test(command) ||
    /^assistant-restart-tts [a-f0-9]{24} [a-f0-9]{40} [a-f0-9]{12}$/.test(command) ||
    /^update-notes [a-f0-9]{40} [a-f0-9]{40}$/.test(command) ||
    command === "history" ||
    command === "deploy" ||
    command === "ci-status" ||
    command === "ci-economy-runs" ||
    /^ci-economy-run [1-9][0-9]{0,14} [1-9][0-9]{0,3}$/.test(command) ||
    /^ci-economy-jobs [1-9][0-9]{0,14} [1-9][0-9]{0,3}$/.test(command) ||
    command === "production-status" ||
    /^production-scope-files [a-f0-9]{64} (0|[1-9][0-9]{0,3})$/.test(command) ||
    /^production-scope-table [a-f0-9]{64} (0|[1-9][0-9]{0,6}) [1-9][0-9]{0,2} [A-Za-z0-9_-]{1,534}$/.test(command) ||
    command === "production-setup-status" ||
    /^production-app (status|save|test|apply|restore)$/.test(command) ||
    /^production-source read [a-f0-9]{24}$/.test(command) ||
    /^production-source verify-current [a-f0-9]{24} [a-f0-9]{32}$/.test(command) ||
    /^production-source (prepare-transition|check-destination|check-actions) [a-f0-9]{24} [1-9][0-9]{0,9} [a-f0-9]{32}$/.test(
      command
    ) ||
    /^production-source discard [a-f0-9]{24} (0|[1-9][0-9]{0,9}) [a-f0-9]{32}$/.test(command) ||
    /^production-source save [a-f0-9]{24} (0|[1-9][0-9]{0,9}) [a-f0-9]{32} (active|draft) [1-9][0-9]{0,15} [a-f0-9]{64}$/.test(
      command
    ) ||
    /^production-repositories (active|draft) [a-f0-9]{24} [1-9][0-9]{0,2}(?: [1-9][0-9]{0,15})?$/.test(command) ||
    /^production-profiles (preview|cleanup)$/.test(command) ||
    /^github-center (branches|commits|issues|pulls|runs|releases|tags|workflows) [1-9][0-9]{0,2}$/.test(command) ||
    command === "github-center-issue" ||
    command === "github-center-action" ||
    command === "github-center-detail" ||
    /^github-center-run [1-9][0-9]{0,14}$/.test(command) ||
    /^production-deploy [a-f0-9]{40}$/.test(command) ||
    /^production-setup stage [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100} [a-f0-9]{32}(?: [a-f0-9]{24} [1-9][0-9]{0,9})?$/.test(
      command
    ) ||
    /^production-setup (?:check|replace) [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100} [a-f0-9]{32}$/.test(
      command
    ) ||
    /^production-setup restore [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100} [a-f0-9]{32} (0|[1-9][0-9]{0,9})(?: [a-f0-9]{24} [1-9][0-9]{0,9})?$/.test(
      command
    ) ||
    /^production-setup retry [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100} (?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_ [a-f0-9]{32}$/.test(
      command
    ) ||
    /^production-setup (activate|cancel) [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100} (?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_(?: [a-f0-9]{32})?$/.test(
      command
    ) ||
    command === "lb-status" ||
    /^lb-control [A-Za-z0-9_-]{1,2048}$/.test(command) ||
    /^ci-run [0-9a-f]{40}(?: [1-9][0-9]{0,14} [1-9][0-9]{0,3})?$/.test(command) ||
    /^rollback(?:-check)? [0-9a-f]{40}$/i.test(command)
  );
}

function productionError(failure = {}, diagnosticCode) {
  const { step = "host_agent", reason = "host_operation_failed", httpStatus = 0 } = failure;
  const reasonKey = /^[a-z0-9_-]{1,95}$/.test(reason) ? reason : "host_operation_failed";
  const stepKey = /^[a-z0-9_.-]{1,95}$/.test(step) ? step : "host_agent";
  const status = Number(httpStatus);
  const known = require("../locales/en.json").update_management;
  const reasonLabel = known.reasons[reasonKey] ? "update_management.reasons." + reasonKey : reasonKey;
  const stepLabel = known.steps[stepKey] ? "update_management.steps." + stepKey : stepKey.replace(/_/g, " ");
  return new AppError(
    status >= 400 && status < 500 && status !== 401 ? status : 503,
    "update_management.action_error",
    {
      step: stepLabel,
      reason: reasonLabel,
      http: status >= 100 && status <= 599 ? " (HTTP " + status + ")" : ""
    },
    { diagnosticCode }
  );
}

function productionTransport(error, step = "host_agent") {
  if (error?.i18nKey === "update_management.action_error") return error;
  let reason = "host_connection_failed";
  if (error?.i18nKey === "errors.timeout") reason = "host_timeout";
  else if (error?.i18nKey === "errors.service_unavailable") reason = "host_agent_not_configured";
  else if (error?.message === "invalid_update_agent_response") reason = "host_response_invalid";
  else if (error?.code === "UPDATE_FINGERPRINT_MISMATCH") reason = "host_fingerprint_mismatch";
  else if (error?.level === "client-authentication") reason = "host_ssh_auth_failed";
  return productionError({ step, reason });
}

function hostFailure(command, reason, failure) {
  if (/^rollback(?:-check)? /.test(command)) {
    const known = require("../locales/en.json").update_management;
    const legacy = {
      target_ci_not_passed: "ci_not_passed",
      command_not_allowed: "host_helper_update_required"
    };
    const reported = failure?.reason || legacy[reason] || reason;
    const code = Object.hasOwn(known.reasons, reported) ? reported : "host_operation_failed";
    return productionError(
      {
        step: Object.hasOwn(known.steps, failure?.step) ? failure.step : "verify_recovery_run",
        reason: code,
        httpStatus: Number(failure?.httpStatus) === 409 || code === "ci_not_passed" ? 409 : 503
      },
      code.toUpperCase()
    );
  }
  if (command === "production-setup-status" || command.startsWith("production-setup ")) {
    const known = require("../locales/en.json").update_management;
    if (failure) {
      return productionError({
        step: Object.hasOwn(known.steps, failure.step) ? failure.step : "host_agent",
        reason: Object.hasOwn(known.reasons, failure.reason) ? failure.reason : "host_operation_failed",
        httpStatus: failure.httpStatus
      });
    }
  }
  if (command.startsWith("github-center") && failure) {
    if (failure.reason === "github_pull_changed") return new AppError(409, "github_center.pull_changed");
    return productionError(failure);
  }
  if (command.startsWith("production-") || (command.startsWith("ci-run ") && failure)) {
    return productionError(
      failure || { reason: reason === "command_not_allowed" ? "host_helper_update_required" : undefined }
    );
  }
  if (command.startsWith("admin-operations nginx-")) {
    const value = /^[a-z_]{3,80}$/.test(reason) ? reason : "host_unavailable";
    const key =
      value === "configuration_probe_required"
        ? "probe_required"
        : value === "redacted_configuration"
          ? "redacted_config"
          : value === "already_current"
            ? "up_to_date"
            : value.startsWith("recovery_package")
              ? "recovery_required"
              : ["host_release_unknown", "nginx_helper_required"].includes(value)
                ? "helper_required"
                : value.startsWith("selinux_")
                  ? "selinux_required"
                  : [
                        "preview_stale",
                        "host_release_changed",
                        "package_plan_changed",
                        "operation_binding_changed"
                      ].includes(value)
                    ? "stale"
                    : value === "operation_active"
                      ? "busy"
                      : "preflight_failed";
    return new AppError(key === "helper_required" ? 503 : 409, "nginx_manager." + key, { reason: value });
  }
  if (command.startsWith("editor-tools ")) {
    if (editorToolsStart.test(command) && reason === "tools_snapshot_limit")
      return new AppError(413, "code_editor.tools_snapshot_limit");
    if (editorToolsStart.test(command) && reason === "tools_start_failed")
      return new AppError(503, "code_editor.tools_start_failed");
    const key =
      reason === "publish_busy" ? "busy" : reason === "publish_stale" ? "publish_stale" : "tools_command_failed";
    return new AppError(reason === "publish_busy" || reason === "publish_stale" ? 409 : 400, "code_editor." + key);
  }
  if (command.startsWith("docker-operation-approval ")) {
    if (reason === "explicit_policy_active") return new AppError(409, "docker_operate.explicit_policy_active");
    if (["one_shot_blocked", "operation_not_allowlisted", "approval_not_required"].includes(reason))
      return new AppError(403, "docker_operate.not_allowlisted");
  }
  if (command.startsWith("docker-operation-preview ")) {
    if (reason === "operation_policy_not_configured") return new AppError(409, "docker_operate.policy_not_configured");
    if (reason === "critical_target_blocked") return new AppError(403, "docker_operate.approval_required");
    if (["operation_not_allowlisted", "one_shot_blocked"].includes(reason))
      return new AppError(403, "docker_operate.not_allowlisted");
    if (reason === "invalid_target_state") return new AppError(409, "docker_operate.invalid_state");
  }
  if (command.startsWith("docker-build-approval ")) {
    if (reason === "explicit_build_policy_active") return new AppError(409, "docker_build.explicit_policy_active");
    if (reason === "managed_build_source_unavailable")
      return new AppError(409, "docker_build.managed_source_unavailable");
    if (
      [
        "critical_build_blocked",
        "not_a_buildable_image_service",
        "context_mismatch",
        "update_requires_healthcheck",
        "source_dirty_or_unpinned"
      ].includes(reason)
    )
      return new AppError(403, "docker_build.not_eligible");
  }
  if (command.startsWith("docker-build-preview ")) {
    if (reason === "build_policy_not_configured") return new AppError(409, "docker_build.policy_not_configured");
    if (["service_not_allowlisted", "critical_build_blocked", "use_existing_release_pipeline"].includes(reason))
      return new AppError(403, "docker_build.not_allowlisted");
  }
  return Object.assign(new Error(reason), { code: "UPDATE_AGENT_FAILED" });
}

function hostResponseFailed(command, data, code) {
  if (code !== 0 || !data || typeof data !== "object" || Array.isArray(data) || data.failure) return true;
  if (!data?.error) return false;
  return !(
    command === "production-status" &&
    typeof data.error.step === "string" &&
    typeof data.error.reason === "string" &&
    typeof data.repository === "string" &&
    Array.isArray(data.runs) &&
    (data.version === 2 || typeof data.setup?.repository === "string")
  );
}

function setupEnvelope(data) {
  const { setup, identity, revision, observedAt } = data || {};
  if (
    data?.version !== 2 ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isSafeInteger(observedAt) ||
    observedAt <= 0 ||
    !setupStatuses.includes(setup?.status) ||
    !["unknown", "current", "repository_moved"].includes(identity?.status)
  )
    throw new Error("invalid_update_agent_response");

  const known = require("../locales/en.json").update_management;
  const match = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : null);
  const time = value => (Number.isSafeInteger(value) && value > 0 ? value : null);
  const reason = value => (typeof value === "string" && Object.hasOwn(known.reasons, value) ? value : null);
  const step = value => (typeof value === "string" && Object.hasOwn(known.steps, value) ? value : null);
  const error = value =>
    value
      ? {
          reason: reason(value.reason) || "host_operation_failed",
          step: step(value.step) || "host_agent",
          httpStatus:
            Number.isInteger(value.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599
              ? value.httpStatus
              : 0
        }
      : null;
  const status = value =>
    ["queued", "in_progress", "pending", "requested", "waiting", "completed"].includes(value) ? value : null;
  const conclusion = value =>
    [
      "success",
      "failure",
      "cancelled",
      "timed_out",
      "action_required",
      "neutral",
      "skipped",
      "startup_failure",
      "stale"
    ].includes(value)
      ? value
      : null;
  const canonicalName = match(identity.canonicalName, repositoryName);
  const configuredName = match(identity.configuredName, repositoryName);
  const repository = match(setup.repository, repositoryName);
  const candidateId = match(setup.candidateId, profileName);
  const runId = time(setup.check?.runId);
  const attempt = time(setup.check?.attempt);
  const check =
    runId && attempt && repository && setup.check.repository === repository
      ? {
          repository,
          runId,
          attempt,
          status: status(setup.check.status),
          conclusion: conclusion(setup.check.conclusion),
          url: "https://github.com/" + repository + "/actions/runs/" + runId,
          startedAt: time(setup.check.startedAt),
          updatedAt: time(setup.check.updatedAt),
          verified: setup.check.verified === true,
          jobsError: error(setup.check.jobsError),
          steps: (Array.isArray(setup.check.steps) ? setup.check.steps : [])
            .filter(item => setupWorkflowSteps.includes(item?.name))
            .slice(0, 8)
            .map(item => ({ name: item.name, status: status(item.status), conclusion: conclusion(item.conclusion) }))
        }
      : null;
  const checkError = error(setup.checkError);
  const verified =
    check?.verified === true &&
    !check.jobsError &&
    check.status === "completed" &&
    check.conclusion === "success" &&
    check.steps.some(
      item =>
        item.name ===
          (candidateId?.includes("_PUBLIC_")
            ? "verify-isolated / Verify candidate production SSH key with host pin"
            : setupPinStep) &&
        item.status === "completed" &&
        item.conclusion === "success"
    );
  const sha = match(setup.sha, /^[a-f0-9]{40}$/);
  const savedRunId = time(setup.runId);
  const savedAttempt = time(setup.attempt);
  const reconciled =
    setup.activationPending === true &&
    setup.canActivate === true &&
    setup.activationReason === "activation_reconcile_required" &&
    !!candidateId &&
    !!canonicalName &&
    canonicalName === repository &&
    !!sha &&
    !!savedRunId &&
    !!savedAttempt &&
    !checkError;
  const invalidProof = setup.status === "verified_waiting_activation" && !verified && !reconciled;
  const retained = setup.restorableProfile;
  const retainedName = match(retained?.repository, repositoryName);
  const retainedExpiresAt = time(retained?.expiresAt);
  const restorableProfile =
    retainedName &&
    retainedName === configuredName &&
    Number.isSafeInteger(retained.revision) &&
    retained.revision >= 0 &&
    retained.revision < revision &&
    retainedExpiresAt
      ? { repository: retainedName, revision: retained.revision, expiresAt: retainedExpiresAt }
      : null;
  return {
    version: 2,
    revision,
    observedAt,
    identity: { status: identity.status, configuredName, canonicalName, error: error(identity.error) },
    setup: {
      status: invalidProof ? "running" : setup.status,
      repository,
      candidateId,
      operationId: match(setup.operationId, /^[a-f0-9]{32}$/),
      activeRepository: configuredName,
      activeProfile: match(setup.activeProfile, profileName),
      sha,
      appConfigured: setup.appConfigured === true,
      canDirectSetup: setup.canDirectSetup !== false,
      restorableProfile,
      restore: setup.restore === true,
      step: step(setup.step),
      requestedAt: time(setup.requestedAt),
      updatedAt: time(setup.updatedAt),
      expiresAt: time(setup.expiresAt),
      runId: runId || savedRunId,
      attempt: attempt || savedAttempt,
      check,
      setupError: error(setup.setupError),
      checkError,
      readBlocked: setup.readBlocked === true,
      activationPending: setup.activationPending === true,
      activationReason: invalidProof ? "connection_evidence_missing" : reason(setup.activationReason),
      canActivate:
        setup.canActivate === true &&
        setup.status === "verified_waiting_activation" &&
        !!candidateId &&
        !!canonicalName &&
        canonicalName === repository &&
        !checkError &&
        (verified || reconciled),
      timeline: (Array.isArray(setup.timeline) ? setup.timeline : [])
        .filter(item => setupStatuses.includes(item?.phase) && time(item.at))
        .slice(-16)
        .map(item => ({ phase: item.phase, step: step(item.step), at: item.at }))
    }
  };
}

async function run(command, input = "") {
  if (!allowed(command)) throw new AppError(400, "errors.validation");
  const submitsEditor = editorSubmission.test(command);
  const startsTools = editorToolsStart.test(command);
  const previewsEditor = editorPreview.test(command);
  if (
    typeof input !== "string" ||
    (input &&
      !submitsEditor &&
      !previewsEditor &&
      !["github-center-issue", "github-center-action", "github-center-detail"].includes(command) &&
      !command.startsWith("assistant-patch ") &&
      !command.startsWith("editor-tools ") &&
      !command.startsWith("editor-blame ") &&
      !/^production-app (save|test|apply|restore)$/.test(command) &&
      !command.startsWith("admin-operations "))
  )
    throw new AppError(400, "errors.validation");
  const inputLimit = previewsEditor
    ? 18 * 1024 * 1024
    : submitsEditor || startsTools
      ? require("./adminEditorPolicy").cap(20 * 1024 * 1024)
      : command.startsWith("editor-tools ")
        ? 20 * 1024 * 1024
        : command.startsWith("production-app ")
          ? 24576
          : 196608;
  if (Buffer.byteLength(input) > inputLimit) {
    if (submitsEditor) throw new AppError(413, "code_editor.release_publish_limit");
    if (startsTools) throw new AppError(413, "code_editor.tools_snapshot_limit");
    throw new AppError(400, "errors.validation");
  }
  const outputLimit =
    command === "admin-operations compare" && require("./adminEditorPolicy").unlimited()
      ? Infinity
      : /^editor-tools [a-f0-9]{24} file$/.test(command) && require("./adminEditorPolicy").unlimited()
        ? Infinity
        : command.startsWith("editor-tools ")
          ? 16 * 1024 * 1024
          : command.startsWith("editor-source ")
            ? 6 * 1024 * 1024
            : 262144;
  const config = settings();
  if (!(await available())) throw new AppError(503, "errors.service_unavailable");
  const privateKey = await fs.readFile(config.privateKeyPath, "utf8");
  const finishCheck =
    command === "check" || command === "update-email-status"
      ? await require("./tasks/liveChecks").startUpdateCheck()
      : null;

  return new Promise((resolve, reject) => {
    const client = new Client();
    let settled = false;
    let fingerprintRejected = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      try {
        client.end();
      } catch {}
      error ? reject(error) : resolve(value);
    };
    const timeout = setTimeout(
      () => finish(new AppError(504, "errors.timeout")),
      previewsEditor
        ? command.endsWith(" provision-status")
          ? 8000
          : 240000
        : startsTools ||
            command.startsWith("production-setup ") ||
            command.startsWith("production-app ") ||
            command.startsWith("production-profiles ") ||
            command.startsWith("production-source ") ||
            command.startsWith("production-repositories ")
          ? 180000
          : command === "production-status" ||
              command === "production-setup-status" ||
              /^rollback(?:-check)? /.test(command)
            ? 55000
            : command === "admin-operations nginx-blocklist-bootstrap"
              ? 125000
              : command === "admin-operations nginx-preview"
                ? 65000
                : command === "admin-operations nginx-config"
                  ? 40000
                  : command === "admin-operations incident-nginx-apply"
                    ? 45000
                    : 30000
    );
    timeout.unref?.();

    client
      .on("ready", () => {
        client.exec(command, (error, stream) => {
          if (error) {
            clearTimeout(timeout);
            return finish(error);
          }
          if (input) stream.end(input);
          let output = "";
          let stderr = "";
          stream.on("data", chunk => {
            output += String(chunk);
            if (output.length > outputLimit) stream.close();
          });
          stream.stderr.on("data", chunk => {
            stderr += String(chunk);
            if (stderr.length > 32768) stderr = stderr.slice(-32768);
          });
          stream.on("close", code => {
            clearTimeout(timeout);
            let data;
            try {
              const lines = output.trim().split("\n").filter(Boolean);
              if (output.length > outputLimit) throw new Error("update_agent_response_too_large");
              data = JSON.parse(lines.at(-1) || "null");
            } catch {
              return finish(new Error("invalid_update_agent_response"));
            }
            if (hostResponseFailed(command, data, code)) {
              const reason = String(data?.error || stderr || "update_agent_failed").slice(0, 500);
              return finish(hostFailure(command, reason, data?.failure));
            }
            if (command === "production-setup-status" || command.startsWith("production-setup ")) {
              try {
                data = setupEnvelope(data);
              } catch (error) {
                return finish(error);
              }
            }
            finish(null, data);
          });
        });
      })
      .on("error", error => {
        clearTimeout(timeout);
        if (fingerprintRejected) error.code = "UPDATE_FINGERPRINT_MISMATCH";
        finish(error);
      })
      .connect({
        host: config.host,
        port: config.port,
        username: config.username,
        privateKey,
        readyTimeout: 10000,
        keepaliveInterval: 5000,
        keepaliveCountMax: 2,
        hostVerifier: key => {
          fingerprintRejected = fingerprint(key) !== config.expectedFingerprint;
          return !fingerprintRejected;
        }
      });
  }).finally(() => finishCheck?.().catch(() => {}));
}

function normalized(data) {
  return {
    ...data,
    available: true,
    packageVersion: require("../package.json").version
  };
}

async function status() {
  const github = readProduction();
  if (!(await available())) {
    last = { available: false, packageVersion: require("../package.json").version, production: await github };
    return last;
  }
  try {
    const [data, production] = await Promise.all([run("status"), github]);
    last = normalized({
      ...data,
      production,
      safety: await require("./releaseAssessment")
        .safety()
        .catch(() => null)
    });
    if (last.fullCi)
      last.fullCi.live = await require("./systemCiLive")
        .snapshot(last.fullCi)
        .catch(() => null);
    return last;
  } catch (error) {
    logger.warn("system_updates.status_failed", { error });
    last = {
      available: false,
      packageVersion: require("../package.json").version,
      error: "unavailable",
      production: await github
    };
    return last;
  }
}

async function readProduction(force = false) {
  if (pendingProduction) return pendingProduction;
  const interval = productionRunning(cachedProduction) ? 1500 : 10000;
  if (!force && cachedProduction && Date.now() - productionReadAt < interval) return cachedProduction;
  const epoch = profileEpoch;
  pendingProduction = (async () => {
    let result;
    try {
      result = require("./releaseAssessment").describe(await run("production-status"));
    } catch (error) {
      result = { ...cachedProduction, transportError: productionTransport(error).vars };
    }
    if (epoch !== profileEpoch) throw Error("production_source_changed");
    require("./productionUpdate").observe(result);
    cachedProduction = result;
    productionReadAt = Date.now();
    pendingProduction = null;
    return result;
  })();
  return pendingProduction;
}

async function refreshProduction() {
  const data = await readProduction(true);
  publishProduction(data);
  if (watchers.size && productionRunning(data)) startTimer();
  return data;
}

let publishedProduction;
function publishProduction(data) {
  if (!watchers.size || stable(publishedProduction) === stable(data)) return;
  publishedProduction = data;
  emitAll("system:updates:production", data);
}

function productionRunning(data) {
  if (data?.recovery && !data.recovery.stale && !["active", "rolled_back", "blocked"].includes(data.recovery.phase))
    return true;
  return data?.runs?.some(run =>
    ["queued", "in_progress", "waiting", "pending", "requested", "requested_unconfirmed"].includes(run.status)
  );
}

function acceptSetup(data) {
  if (
    cachedSetup &&
    (data.revision < cachedSetup.revision ||
      (data.revision === cachedSetup.revision && data.observedAt < cachedSetup.observedAt))
  )
    return cachedSetup;
  const known = cachedSetup?.setup;
  if (data.setup.checkError && !data.setup.check && known?.check && known.candidateId === data.setup.candidateId) {
    data = { ...data, setup: { ...data.setup, check: known.check, canActivate: false } };
  }
  cachedSetup = { ...data, reportedAt: Date.now() };
  return cachedSetup;
}

let setupFailure = null;
async function readSetup(force = false) {
  if (pendingSetup) return pendingSetup;
  const result = () => setupFailure || cachedSetup;
  if (!force && result() && Date.now() - setupReadAt < 6000) return result();
  const previous = cachedSetup;
  pendingSetup = (async () => {
    try {
      acceptSetup(await run("production-setup-status"));
      setupFailure = null;
    } catch (error) {
      if (previous === cachedSetup) {
        setupFailure = {
          ...cachedSetup,
          version: 2,
          reportedAt: Date.now(),
          transportError: productionTransport(error).vars,
          setup: cachedSetup?.setup ? { ...cachedSetup.setup, canActivate: false } : null
        };
      }
    } finally {
      setupReadAt = Date.now();
      pendingSetup = null;
    }
    return result();
  })();
  return pendingSetup;
}

async function refreshSetup(force = false) {
  if (force && pendingSetup) await pendingSetup;
  const previous = setupFailure || cachedSetup;
  const data = await readSetup(force);
  if (data !== previous || force) emitAll("system:updates:setup", data);
  return data;
}

function setupInProgress(data) {
  return (
    ["validating", "provisioning", "dispatch_pending", "queued", "running", "verified_waiting_activation"].includes(
      data?.setup?.status
    ) &&
    !data.setup.readBlocked &&
    data.setup.expiresAt * 1000 > Date.now()
  );
}

async function productionAction(command) {
  const setup = command.startsWith("production-setup ");
  try {
    const result = await run(command);
    if (command.startsWith("production-deploy ") && result.started === true)
      require("./productionUpdate").signal(result.job, true);
    if (setup) {
      setupFailure = null;
      emitAll("system:updates:setup", acceptSetup(result));
      if (result.setup.status === "active") void refreshProduction();
    } else void refreshProduction();
    return result;
  } catch (error) {
    throw productionTransport(error);
  } finally {
    if (setup) void refreshSetup(true);
  }
}

function stable(value) {
  return JSON.stringify(value ?? null);
}

function metaPayload(data) {
  return {
    available: data?.available !== false,
    packageVersion: data?.packageVersion || "",
    checkedAt: data?.checkedAt || null,
    current: data?.current || null,
    latest: data?.latest || null,
    updateAvailable: data?.updateAvailable === true,
    canFastForward: data?.canFastForward === true,
    behind: Number.isSafeInteger(data?.behind) ? data.behind : null,
    release: data?.release || null,
    changeSummary: data?.changeSummary || null,
    changes: Array.isArray(data?.changes) ? data.changes : [],
    impact: data?.impact || null,
    safety: data?.safety || null,
    versions: Array.isArray(data?.versions) ? data.versions : [],
    ci: data?.ci || null,
    fullCi: data?.fullCi || null
  };
}

function metaComparable(data) {
  const payload = metaPayload(data);
  delete payload.checkedAt;
  return payload;
}

function statePayload(data) {
  const job = data?.state;
  if (!job) return null;
  const { log, ...state } = job;
  return state;
}

function logPatch(previous, current) {
  const before = String(previous || "");
  const after = String(current || "");
  if (before === after) return null;
  if (!before) return { mode: "replace", text: after };
  if (!after) return { mode: "replace", text: "" };
  if (after.startsWith(before)) return { mode: "append", text: after.slice(before.length) };

  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  const max = Math.min(oldLines.length, newLines.length);
  for (let overlap = max; overlap > 0; overlap -= 1) {
    if (stable(oldLines.slice(-overlap)) !== stable(newLines.slice(0, overlap))) continue;
    const extra = newLines.slice(overlap).join("\n");
    return extra ? { mode: "append", text: (before.endsWith("\n") ? "" : "\n") + extra } : null;
  }
  return { mode: "replace", text: after };
}

function newHistory(previous, current) {
  const before = new Set((previous || []).map(item => String(item?.id || "")));
  return (current || []).filter(item => item?.id && !before.has(String(item.id)));
}

function emitAll(event, payload) {
  for (const socket of watchers) {
    if (
      socket.connected &&
      require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "updates.read")
    )
      socket.emit(event, payload);
  }
}

async function publishChanges(data, { forceMeta = false } = {}) {
  if (!watchers.size) {
    lastPublished = data;
    return;
  }
  // A slower status/CI response may predate a run already seen by the socket.
  if (data?.production && data.production === cachedProduction) publishProduction(data.production);

  const previous = lastPublished;
  if (!previous) {
    lastPublished = data;
    return;
  }

  if (forceMeta || stable(metaComparable(previous)) !== stable(metaComparable(data))) {
    emitAll("system:updates:meta", metaPayload(data));
  }

  const previousState = statePayload(previous);
  const currentState = statePayload(data);
  if (stable(previousState) !== stable(currentState)) {
    emitAll("system:updates:state", currentState);
  }

  const previousJobId = previous?.state?.id || null;
  const currentJobId = data?.state?.id || null;
  if (currentJobId && currentJobId === previousJobId) {
    const patch = logPatch(previous?.state?.log, data?.state?.log);
    if (patch) emitAll("system:updates:log", { jobId: currentJobId, ...patch });
  } else if (currentJobId) {
    emitAll("system:updates:log", {
      jobId: currentJobId,
      mode: "replace",
      text: String(data?.state?.log || "")
    });
  }

  const history = newHistory(previous?.history, data?.history);
  if (history.length) emitAll("system:updates:history", history);

  lastPublished = data;
}

async function check() {
  let data;
  try {
    const epoch = profileEpoch;
    const [snapshot] = await Promise.all([run("check"), readProduction(true)]);
    const safety = await require("./releaseAssessment")
      .safety()
      .catch(() => null);
    if (epoch !== profileEpoch) throw Error("production_source_changed");
    // A live refresh can finish while the version or recovery checks are pending.
    data = normalized({ ...snapshot, production: cachedProduction, safety });
  } catch (error) {
    throw productionTransport(error, "check_git_origin");
  }
  last = data;
  await publishChanges(data, { forceMeta: true });
  if (watchers.size && (["queued", "running"].includes(data.state?.status) || productionRunning(data.production)))
    startTimer();
  return data;
}

async function trigger(action, target = "") {
  const safety = await require("./releaseAssessment").safety();
  if (safety.blocker) throw new AppError(409, "recovery_center." + safety.blocker);
  if (action === "deploy" && /^[a-f0-9]{40}$/.test(target)) {
    return productionAction("production-deploy " + target);
  }
  if (action !== "rollback") throw new AppError(400, "errors.validation");
  const command = "rollback " + String(target).toLowerCase();
  const data = await run(command).catch(error => {
    throw productionTransport(error, "verify_recovery_run");
  });
  await refreshAndPublish().catch(() => {});
  return data;
}

async function checkRollback(target) {
  let check;
  try {
    check = await run("rollback-check " + target);
  } catch (error) {
    throw productionTransport(error, "verify_recovery_run");
  }
  if (check?.target !== target || check.eligible !== true)
    throw productionError({ step: "verify_recovery_run", reason: "rollback_evidence_changed", httpStatus: 409 });
  return require("./releaseAssessment").rollback(check, require("mongoose").connection.db);
}

async function refreshAndPublish() {
  if (busy) return;
  busy = true;
  try {
    const data = await status();
    await publishChanges(data);
    if (["queued", "running"].includes(data?.state?.status) && watchers.size) startTimer();
    else if ((ciRunning(data) || productionRunning(data.production)) && watchers.size) startTimer();
    else stopTimer();
  } finally {
    busy = false;
  }
}

function ciRunning(data) {
  return ["requested", "queued", "in_progress", "waiting", "pending"].includes(data?.fullCi?.status);
}

async function ciStatus() {
  const data = await run("ci-status");
  const snapshot = await status();
  await publishChanges(snapshot);
  if (ciRunning(snapshot) && watchers.size) startTimer();
  return data;
}

async function ciTrigger({ runCommand = run, refresh = refreshAndPublish, retry = null } = {}) {
  const sha = require("./releaseIdentity").current().releaseSha;
  if (!sha) throw new AppError(409, "errors.validation");
  try {
    const command = "ci-run " + sha + (retry ? " " + retry.runId + " " + retry.attempt : "");
    const data = await runCommand(command);
    if (last && data.fullCi) {
      last = { ...last, fullCi: data.fullCi };
      await publishChanges(last);
    }
    if (watchers.size && ciRunning(data)) startTimer();
    await refresh().catch(() => {});
    return data;
  } catch (error) {
    if (error.message === "token_missing") throw new AppError(503, "system.ci_token_missing");
    throw productionTransport(error, "dispatch_full_ci");
  }
}

function startTimer() {
  if (timer) return;
  timer = setInterval(() => refreshAndPublish().catch(() => {}), 2000);
  timer.unref?.();
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

async function subscribe(socket) {
  if (
    !require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "updates.read") ||
    !socket.data.userId
  )
    throw new AppError(403, "errors.forbidden");

  const hadWatchers = watchers.size > 0;
  watchers.add(socket);
  if (!hadWatchers) void refreshSetup(true);
  else if (setupFailure || cachedSetup) socket.emit("system:updates:setup", setupFailure || cachedSetup);
  const data = await status();
  if (hadWatchers) await publishChanges(data);
  else lastPublished = data;

  if (watchers.size && !productionTimer) {
    let tick = 0;
    productionTimer = setInterval(() => {
      if (++tick % 3 === 0) void refreshAndPublish().catch(() => {});
      else void refreshProduction().catch(() => {});
      if (setupInProgress(cachedSetup)) void refreshSetup();
    }, 12000);
    productionTimer.unref?.();
  }
  if (["queued", "running"].includes(data?.state?.status)) startTimer();
  if (ciRunning(data) || productionRunning(data.production)) startTimer();
  return data;
}

function unsubscribe(socket) {
  watchers.delete(socket);
  if (!watchers.size) {
    stopTimer();
    clearInterval(productionTimer);
    productionTimer = null;
    lastPublished = null;
    publishedProduction = null;
  }
}

function close() {
  watchers.clear();
  clearInterval(productionTimer);
  productionTimer = null;
  stopTimer();
  lastPublished = null;
  publishedProduction = null;
}

module.exports = {
  hostAgentEnabled,
  available,
  run,
  status,
  check,
  checkRollback,
  trigger,
  ciStatus,
  ciTrigger,
  refreshAndPublish,
  subscribe,
  unsubscribe,
  close,
  settings,
  allowed,
  hostFailure,
  hostResponseFailed,
  readProduction,
  readSetup,
  productionAction,
  notifyAppConfiguration: revision => {
    profileEpoch++;
    pendingProduction = null;
    cachedProduction = null;
    productionReadAt = 0;
    emitAll("system:updates:github-app", { revision });
  },
  metaPayload,
  statePayload,
  logPatch,
  newHistory
};
