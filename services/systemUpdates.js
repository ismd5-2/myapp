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
let pendingProduction = null;
let productionReadAt = 0;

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

const editorSubmission = /^editor-(publish|apply|check) [a-f0-9]{24} [a-f0-9]{40}$/;

function allowed(command) {
  return (
    /^admin-operations nginx-(snapshot|config|sources|logs|preview|execute|receipt)$/.test(command) ||
    /^admin-operations (snapshot|incident-nginx-check|incident-nginx-apply|capacity-reserve|capacity-release|cleanup-preview|cleanup-execute|branches|compare|staging-start|staging-state|staging-stop|dependency-scan)$/.test(
      command
    ) ||
    command === "check" ||
    command === "status" ||
    command === "assistant-status" ||
    editorSubmission.test(command) ||
    /^editor-status [a-f0-9]{24}$/.test(command) ||
    /^editor-log [a-f0-9]{24} (runner|checks|build|push) [0-9]{1,6}$/.test(command) ||
    /^editor-tools [a-f0-9]{24} (start|state|input|resize|interrupt|debug|file|stop)$/.test(command) ||
    /^editor-git [a-f0-9]{40}$/.test(command) ||
    /^docker-inventory (0|[1-9][0-9]{0,4})$/.test(command) ||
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
    command === "history" ||
    command === "deploy" ||
    command === "ci-status" ||
    command === "ci-economy-runs" ||
    /^ci-economy-jobs [1-9][0-9]{0,14} [1-9][0-9]{0,3}$/.test(command) ||
    command === "production-status" ||
    /^github-center (branches|commits|issues|pulls|runs|releases|tags|workflows) [1-9][0-9]{0,2}$/.test(command) ||
    command === "github-center-issue" ||
    command === "github-center-action" ||
    command === "github-center-detail" ||
    /^github-center-run [1-9][0-9]{0,14}$/.test(command) ||
    /^production-deploy [a-f0-9]{40}$/.test(command) ||
    /^production-setup (stage|activate) [A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(command) ||
    command === "lb-status" ||
    /^lb-control [A-Za-z0-9_-]{1,2048}$/.test(command) ||
    /^ci-run [0-9a-f]{40}$/.test(command) ||
    /^rollback [0-9a-f]{40}$/i.test(command)
  );
}

function productionError(failure = {}) {
  const { step = "host_agent", reason = "host_operation_failed", httpStatus = 0 } = failure;
  const reasonKey = /^[a-z0-9_-]{1,95}$/.test(reason) ? reason : "host_operation_failed";
  const stepKey = /^[a-z0-9_.-]{1,95}$/.test(step) ? step : "host_agent";
  const status = Number(httpStatus);
  const known = require("../locales/en.json").update_management;
  const reasonLabel = known.reasons[reasonKey] ? "update_management.reasons." + reasonKey : reasonKey;
  const stepLabel = known.steps[stepKey] ? "update_management.steps." + stepKey : stepKey.replace(/_/g, " ");
  return new AppError(status >= 400 && status < 500 ? status : 503, "update_management.action_error", {
    step: stepLabel,
    reason: reasonLabel,
    http: status >= 100 && status <= 599 ? " (HTTP " + status + ")" : ""
  });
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

// production-status is a composite snapshot: its deployment history may fail
// independently of the candidate connection check. Never swallow an actual
// host failure or accept this partial-success contract for mutating commands.
function hostResponseFailed(command, data, code) {
  if (code !== 0 || data?.failure) return true;
  if (!data?.error) return false;
  return !(
    command === "production-status" &&
    typeof data.error.step === "string" &&
    typeof data.error.reason === "string" &&
    typeof data.repository === "string" &&
    Array.isArray(data.runs) &&
    typeof data.setup?.repository === "string"
  );
}

async function run(command, input = "") {
  if (!allowed(command)) throw new AppError(400, "errors.validation");
  const submitsEditor = editorSubmission.test(command);
  if (
    typeof input !== "string" ||
    (input &&
      !submitsEditor &&
      !["github-center-issue", "github-center-action", "github-center-detail"].includes(command) &&
      !command.startsWith("assistant-patch ") &&
      !command.startsWith("editor-tools ") &&
      !command.startsWith("admin-operations "))
  )
    throw new AppError(400, "errors.validation");
  const inputLimit = submitsEditor
    ? require("./adminEditorPolicy").cap(20 * 1024 * 1024)
    : command.startsWith("editor-tools ")
      ? 20 * 1024 * 1024
      : 196608;
  if (Buffer.byteLength(input) > inputLimit) {
    if (submitsEditor) throw new AppError(413, "code_editor.release_publish_limit");
    throw new AppError(400, "errors.validation");
  }
  const outputLimit =
    command === "admin-operations compare" && require("./adminEditorPolicy").unlimited()
      ? Infinity
      : /^editor-tools [a-f0-9]{24} file$/.test(command) && require("./adminEditorPolicy").unlimited()
        ? Infinity
        : command.startsWith("editor-tools ")
          ? 16 * 1024 * 1024
          : 262144;
  const config = settings();
  if (!(await available())) throw new AppError(503, "errors.service_unavailable");
  const privateKey = await fs.readFile(config.privateKeyPath, "utf8");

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
      command.startsWith("production-setup ")
        ? 120000
        : command === "production-status"
          ? 55000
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
              data = JSON.parse(lines.at(-1) || "{}");
            } catch {
              return finish(new Error("invalid_update_agent_response"));
            }
            if (hostResponseFailed(command, data, code)) {
              const reason = String(data?.error || stderr || "update_agent_failed").slice(0, 500);
              return finish(hostFailure(command, reason, data?.failure));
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
  });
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
    last = normalized({ ...data, production });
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
  if (!force && cachedProduction && Date.now() - productionReadAt < 10000) return cachedProduction;
  pendingProduction = (async () => {
    try {
      cachedProduction = await run("production-status");
    } catch (error) {
      cachedProduction = { ...cachedProduction, transportError: productionTransport(error).vars };
    } finally {
      productionReadAt = Date.now();
      pendingProduction = null;
    }
    return cachedProduction;
  })();
  return pendingProduction;
}

async function refreshProduction() {
  const previous = cachedProduction;
  const data = await readProduction(true);
  if (stable(previous) !== stable(data)) emitAll("system:updates:production", data);
  return data;
}

async function productionAction(command) {
  try {
    const result = await run(command);
    void refreshProduction();
    return result;
  } catch (error) {
    throw productionTransport(error);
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
    behind: Number(data?.behind || 0),
    changes: Array.isArray(data?.changes) ? data.changes : [],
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
    data = normalized(await run("check"));
  } catch (error) {
    throw productionTransport(error, "check_git_origin");
  }
  last = data;
  await publishChanges(data, { forceMeta: true });
  if (["queued", "running"].includes(data?.state?.status) && watchers.size) startTimer();
  return data;
}

async function trigger(action, target = "") {
  if (action === "deploy" && /^[a-f0-9]{40}$/.test(target)) {
    return productionAction("production-deploy " + target);
  }
  if (action !== "rollback") throw new AppError(400, "errors.validation");
  const command = "rollback " + String(target).toLowerCase();
  const data = await run(command);
  await refreshAndPublish().catch(() => {});
  return data;
}

async function refreshAndPublish() {
  if (busy) return;
  busy = true;
  try {
    const data = await status();
    await publishChanges(data);
    if (["queued", "running"].includes(data?.state?.status) && watchers.size) startTimer();
    else if (ciRunning(data) && watchers.size) startTimer();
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

async function ciTrigger({ runCommand = run, refresh = refreshAndPublish } = {}) {
  const sha = require("./releaseIdentity").current().releaseSha;
  if (!sha) throw new AppError(409, "errors.validation");
  try {
    const data = await runCommand("ci-run " + sha);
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
  const data = await status();
  if (hadWatchers) await publishChanges(data);
  else lastPublished = data;

  watchers.add(socket);
  if (!productionTimer) {
    productionTimer = setInterval(() => void refreshProduction().catch(() => {}), 12000);
    productionTimer.unref?.();
  }
  if (["queued", "running"].includes(data?.state?.status)) startTimer();
  if (ciRunning(data)) startTimer();
  return data;
}

function unsubscribe(socket) {
  watchers.delete(socket);
  if (!watchers.size) {
    stopTimer();
    clearInterval(productionTimer);
    productionTimer = null;
    lastPublished = null;
  }
}

function close() {
  watchers.clear();
  clearInterval(productionTimer);
  productionTimer = null;
  stopTimer();
  lastPublished = null;
}

module.exports = {
  hostAgentEnabled,
  available,
  run,
  status,
  check,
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
  productionAction,
  metaPayload,
  statePayload,
  logPatch,
  newHistory
};
