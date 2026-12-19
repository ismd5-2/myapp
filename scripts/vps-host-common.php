<?php
declare(strict_types=1);
const VF_PEER_READINESS_PORT = 39081;

// Existing fleets own named volumes, mount markers and systemd units. Resolve
// them as a set. Never create a second empty fleet alongside an existing one.
function vfFleetBrand(string $stateRoot): string
{
  $current = $stateRoot . "/ismd5-fleet";
  $legacy = $stateRoot . "/quangit-fleet";
  if (is_link($current) || is_link($legacy) || (file_exists($current) && file_exists($legacy))) {
    vfError("ambiguous_fleet_state");
  }
  return is_dir($legacy) ? "quangit" : "ismd5";
}
define("VF_BRAND", vfFleetBrand("/var/lib"));
define("VF_FLEET", VF_BRAND . "-fleet");
define("VF_LABEL", VF_BRAND . ".fleet.");

function vfError(string $code): void
{
  throw new RuntimeException($code);
}
function vfId($id): string
{
  if (!is_string($id) || !preg_match('/^[a-f0-9]{24}$/D', $id)) {
    vfError("invalid_node_id");
  }
  return $id;
}
function vfSha($sha): string
{
  if (!is_string($sha) || !preg_match('/^[a-f0-9]{40}$/D', $sha)) {
    vfError("invalid_release");
  }
  return $sha;
}
function vfImage($image): string
{
  if (!is_string($image) || !preg_match('/^sha256:[a-f0-9]{64}$/D', $image)) {
    vfError("immutable_image_required");
  }
  return $image;
}
function vfRead(string $path): array
{
  $v = is_file($path) ? json_decode((string) file_get_contents($path), true) : [];
  return is_array($v) ? $v : [];
}
function vfWrite(string $path, array $value, int $mode = 0600): void
{
  $tmp = $path . "." . bin2hex(random_bytes(8)) . ".tmp";
  if (file_put_contents($tmp, json_encode($value, JSON_UNESCAPED_SLASHES)) === false) {
    vfError("state_write_failed");
  }
  chmod($tmp, $mode);
  if (!rename($tmp, $path)) {
    vfError("state_write_failed");
  }
}
function vfFile(string $path, string $text, int $mode = 0600): void
{
  $tmp = $path . "." . bin2hex(random_bytes(8)) . ".tmp";
  if (file_put_contents($tmp, $text) === false) {
    vfError("file_write_failed");
  }
  chmod($tmp, $mode);
  if (!rename($tmp, $path)) {
    vfError("file_write_failed");
  }
}
function vfDir(string $dir, int $mode = 0700): void
{
  if (!is_dir($dir) && !@mkdir($dir, $mode, true) && !is_dir($dir)) {
    vfError("directory_unavailable");
  }
}
class VfCommandError extends RuntimeException
{
  public string $detail;
  public function __construct(string $code, string $detail)
  {
    parent::__construct($code);
    $this->detail = $detail;
  }
}
function vfExec(array $command, int $seconds = 30, string $input = "", int $budget = 1048576): string
{
  $pipes = [];
  $stderr = tempnam(sys_get_temp_dir(), "vps-command-");
  if ($stderr === false) {
    vfError("command_log_unavailable");
  }
  try {
    $process = proc_open(
      array_merge(["/usr/bin/timeout", "--signal=TERM", "--kill-after=5", (string) $seconds], $command),
      [0 => ["pipe", "r"], 1 => ["pipe", "w"], 2 => ["file", $stderr, "a"]],
      $pipes,
    );
    if (!is_resource($process)) {
      vfError("command_start_failed");
    }
    fwrite($pipes[0], $input);
    fclose($pipes[0]);
    $out = stream_get_contents($pipes[1], $budget + 1);
    fclose($pipes[1]);
    $exit = proc_close($process);
    if ($exit !== 0) {
      $size = filesize($stderr) ?: 0;
      $detail = file_get_contents($stderr, false, null, max(0, $size - 4096), 4096);
      throw new VfCommandError("command_failed_" . basename((string) $command[0]) . "_" . $exit, (string) $detail);
    }
    if (strlen((string) $out) > $budget) {
      vfError("command_output_budget");
    }
    return trim((string) $out);
  } finally {
    @unlink($stderr);
  }
}
function vfTry(callable $read): array
{
  try {
    return ["state" => "available", "data" => $read()];
  } catch (Throwable $e) {
    return ["state" => "unavailable", "code" => $e->getMessage()];
  }
}
function vfUser(string $id): string
{
  return "qvf" . substr(hash("sha256", vfId($id)), 0, 20);
}
function vfMachine(): string
{
  return hash("sha256", trim((string) file_get_contents("/etc/machine-id")));
}
function vfFingerprint(): string
{
  return trim(vfExec(["ssh-keygen", "-lf", "/etc/ssh/ssh_host_ed25519_key.pub"]));
}
function vfPublic($key): string
{
  if (
    !is_string($key) ||
    !preg_match('/^ssh-ed25519 ([A-Za-z0-9+\/=]{40,120})(?: [^\r\n\x00]{0,240})?$/D', trim($key), $match)
  ) {
    vfError("invalid_public_key");
  }
  $wire = base64_decode($match[1], true);
  if (
    $wire === false ||
    strlen($wire) !== 51 ||
    substr($wire, 0, 19) !== pack("N", 11) . "ssh-ed25519" . pack("N", 32)
  ) {
    vfError("invalid_public_key");
  }
  return "ssh-ed25519 " . $match[1];
}
function vfPort($value): int
{
  if (!is_int($value) || $value < 1024 || $value > 65535) {
    vfError("invalid_port");
  }
  return $value;
}
function vfSshPort($value): int
{
  if (!is_int($value) || $value < 1 || $value > 65535) {
    vfError("invalid_ssh_port");
  }
  return $value;
}
function vfAddress($value): string
{
  if (!is_string($value) || !preg_match('/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/D', $value)) {
    vfError("invalid_address");
  }
  return $value;
}
function vfFingerprintValue($value): string
{
  if (!is_string($value) || !preg_match('/^SHA256:[a-zA-Z0-9+\/]{43}$/D', $value)) {
    vfError("invalid_fingerprint");
  }
  return $value;
}
function vfKnownHost(string $address, int $port, string $publicKey): string
{
  return ($port === 22 ? $address : "[" . $address . "]:" . $port) . " " . vfPublic($publicKey) . "\n";
}
/** Docker 29 omits legacy default-only fields exposed by Docker 25. */
function vfImageConfig(array $config): array
{
  $defaults = [
    "Hostname" => "",
    "Domainname" => "",
    "AttachStdin" => false,
    "AttachStdout" => false,
    "AttachStderr" => false,
    "Tty" => false,
    "OpenStdin" => false,
    "StdinOnce" => false,
    "Image" => "",
    "ArgsEscaped" => false,
  ];
  foreach ($config as $key => $value) {
    if ($value === null || (array_key_exists($key, $defaults) && $value === $defaults[$key])) {
      unset($config[$key]);
    }
  }
  $sort = function ($value) use (&$sort) {
    if (!is_array($value)) {
      return $value;
    }
    if ($value && array_keys($value) !== range(0, count($value) - 1)) {
      ksort($value);
    }
    return array_map($sort, $value);
  };
  ksort($config);
  return $sort($config);
}
function vfImageInfo(string $image): array
{
  $doc = json_decode(vfExec(["docker", "image", "inspect", vfImage($image)]), true)[0] ?? null;
  if (!$doc) {
    vfError("image_unavailable");
  }
  $env = [];
  foreach ($doc["Config"]["Env"] ?? [] as $line) {
    $parts = explode("=", $line, 2);
    $env[$parts[0]] = $parts[1] ?? "";
  }
  return [
    "id" => $doc["Id"],
    "sha" => $env["RELEASE_SHA"] ?? "",
    "layers" => hash("sha256", json_encode($doc["RootFS"]["Layers"] ?? [])),
    "sizeBytes" => $doc["Size"] ?? null,
    "architecture" => $doc["Architecture"] ?? "",
    "environment" => $env,
    "configDigest" => hash("sha256", json_encode(vfImageConfig($doc["Config"] ?? []), JSON_UNESCAPED_SLASHES)),
    "config" => $doc["Config"] ?? [],
  ];
}
function vfPrivateReadiness(array $config): bool
{
  return ($config["Labels"]["com.ismd5.private-readiness"] ?? $config["Labels"]["com.quangit.private-readiness"] ?? "") === "1";
}
function vfReadinessReason(int $status, $body, $sha): ?string
{
  if ($status === 0) return "probe_unreachable";
  if ($status === 429) return "probe_rate_limited";
  if ($status === 503) {
    if (($body["checks"]["mongodb"] ?? "") === "down") return "mongodb_not_ready";
    if (($body["checks"]["realtime"] ?? "") === "down") return "realtime_not_ready";
    if (($body["checks"]["node"] ?? "") === "draining") return "node_draining";
    if (isset($body["checks"]["addons"]) && $body["checks"]["addons"] !== "ready") return "addons_not_ready";
    return "app_not_ready";
  }
  if ($status !== 200 || !is_array($body)) return "probe_invalid_response";
  if (!is_string($sha) || $sha === "" || ($body["release"]["releaseSha"] ?? "") !== $sha) return "release_sha_mismatch";
  if (($body["checks"]["addons"] ?? "") !== "ready") return "addons_not_ready";
  return ($body["ready"] ?? null) === true ? null : "app_not_ready";
}
function vfPrivateReadinessResponse(string $container): array
{
  $result = vfTry(fn() => vfExec(["docker", "exec", $container, "node", "scripts/internal-readiness.js"], 3, "", 20000));
  $response = json_decode($result["data"] ?? "", true);
  return is_array($response) ? $response : [];
}
function vfReady(int $port, string $sha, ?string $container = null): array
{
  if ($container !== null) {
    $response = vfPrivateReadinessResponse($container);
    if (vfReadinessReason((int) ($response["status"] ?? 0), $response["body"] ?? null, $sha) !== null) {
      vfError("node_not_ready");
    }
    return $response["body"];
  }
  $body = json_decode(
    vfExec(
      [
        "curl",
        "--noproxy",
        "*",
        "--silent",
        "--fail",
        "--max-time",
        "3",
        "http://127.0.0.1:" . $port . "/api/system/ready",
      ],
      5,
    ),
    true,
  );
  if (
    vfReadinessReason(200, $body, $sha) !== null
  ) {
    vfError("node_not_ready");
  }
  return $body;
}
function vfAuthKey(string $file, string $marker, string $line): void
{
  if (!preg_match('/^(?:ismd5|quangit)-fleet-[a-z-]+-[a-f0-9]{24}$/D', $marker)) {
    vfError("invalid_key_marker");
  }
  $rows = is_file($file) ? preg_split("/\R/", (string) file_get_contents($file)) : [];
  $rows = array_values(
    array_filter($rows, fn($row) => $row !== "" && !preg_match("/ " . preg_quote($marker, "/") . '$/D', $row)),
  );
  if ($line !== "") {
    $rows[] = $line . " " . $marker;
  }
  vfDir(dirname($file));
  vfFile($file, implode("\n", $rows) . "\n");
}
function vfForwardUser(string $user, string $key, array $ports, string $marker): void
{
  if (!preg_match('/^qvf[a-f0-9]{20}$/D', $user)) {
    vfError("invalid_forward_user");
  }
  try {
    vfExec(["id", "-u", $user]);
  } catch (Throwable $e) {
    vfExec(["useradd", "--system", "--create-home", "--password", "*", "--shell", "/sbin/nologin", $user]);
  }
  $home = explode(":", vfExec(["getent", "passwd", $user]))[5] ?? "";
  if ((int) (explode(":", vfExec(["getent", "passwd", $user]))[2] ?? 0) < 1) {
    vfError("forward_account_not_owned");
  }
  if (!preg_match('~^/(?:home|var/lib)/[a-z0-9_-]+$~D', $home)) {
    vfError("unsafe_forward_home");
  }
  vfDir($home . "/.ssh");
  $opens = [];
  foreach ($ports as $port) {
    $opens[] = 'permitopen="127.0.0.1:' . vfPort($port) . '"';
  }
  vfAuthKey(
    $home . "/.ssh/authorized_keys",
    $marker,
    'restrict,port-forwarding,command="/usr/bin/false",' . implode(",", $opens) . " " . vfPublic($key),
  );
  vfExec(["chown", "-R", $user . ":" . $user, $home . "/.ssh"]);
  $file = "/etc/ssh/sshd_config";
  $before = (string) file_get_contents($file);
  $begin = "# BEGIN " . $marker;
  $end = "# END " . $marker;
  $text = preg_replace('/\n' . preg_quote($begin, "/") . '\n[\s\S]*?' . preg_quote($end, "/") . '\n/', "\n", $before);
  $block = "\n$begin\nMatch User $user\n    AllowTcpForwarding local\n    X11Forwarding no\n    AllowAgentForwarding no\n    PermitTTY no\n    GatewayPorts no\nMatch all\n$end\n";
  vfFile($file, rtrim($text) . $block, 0600);
  try {
    vfExec(["/usr/sbin/sshd", "-t"]);
    vfExec(["systemctl", "reload", "sshd"]);
  } catch (Throwable $e) {
    vfFile($file, $before, 0600);
    throw $e;
  }
}
function vfRemoveForwardUser(string $id, string $kind): void
{
  vfId($id);
  if (!in_array($kind, ["http", "data"], true)) {
    vfError("invalid_forward_role");
  }
  $marker = VF_FLEET . "-" . $kind . "-" . $id;
  $user = vfUser($id);
  $account = vfTry(fn() => vfExec(["getent", "passwd", $user]));
  if ($account["state"] === "available") {
    if ((int) (explode(":", $account["data"])[2] ?? 0) < 1) {
      vfError("forward_account_not_owned");
    }
    $home = explode(":", $account["data"])[5] ?? "";
    if (!preg_match('~^/(?:home|var/lib)/[a-z0-9_-]+$~D', $home)) {
      vfError("unsafe_forward_home");
    }
    vfAuthKey($home . "/.ssh/authorized_keys", $marker, "");
    vfTry(fn() => vfExec(["pkill", "-u", $user]));
    $deadline = microtime(true) + 3;
    do {
      $running = vfTry(fn() => vfExec(["pgrep", "-u", $user]));
      if ($running["state"] !== "available") {
        break;
      }
      usleep(50000);
    } while (microtime(true) < $deadline);
    if ($running["state"] === "available") {
      vfTry(fn() => vfExec(["pkill", "-KILL", "-u", $user]));
    }
  }
  $file = "/etc/ssh/sshd_config";
  $before = (string) file_get_contents($file);
  $next = preg_replace(
    '/\n# BEGIN ' . preg_quote($marker, "/") . '\n[\s\S]*?# END ' . preg_quote($marker, "/") . '\n/',
    "\n",
    $before,
  );
  if ($next !== $before) {
    vfFile($file, $next, 0600);
    try {
      vfExec(["/usr/sbin/sshd", "-t"]);
      vfExec(["systemctl", "reload", "sshd"]);
    } catch (Throwable $e) {
      vfFile($file, $before, 0600);
      throw $e;
    }
  }
  if ($account["state"] === "available") {
    vfExec(["userdel", "--remove", $user]);
  }
}
function vfService(string $name, string $body): void
{
  if (!preg_match('/^(?:ismd5|quangit)-fleet-[a-z-]+(?:-[a-f0-9]{24})?$/D', $name)) {
    vfError("invalid_service");
  }
  $path = "/etc/systemd/system/" . $name . ".service";
  $changed = !is_file($path) || file_get_contents($path) !== $body;
  if ($changed) {
    vfFile($path, $body, 0644);
    vfExec(["systemctl", "daemon-reload"]);
  }
  vfExec(["systemctl", "enable", "--now", $name . ".service"]);
  if ($changed) {
    vfExec(["systemctl", "restart", $name . ".service"]);
  }
}
function vfLocked(string $path, callable $action, int $waitMs = 0)
{
  vfDir(dirname($path));
  $lock = fopen($path, "c");
  if (!$lock) {
    vfError("host_operation_busy");
  }
  $deadline = microtime(true) + max(0, min(10000, $waitMs)) / 1000;
  while (!flock($lock, LOCK_EX | LOCK_NB)) {
    if (microtime(true) >= $deadline) {
      fclose($lock);
      vfError("host_operation_busy");
    }
    usleep(50000);
  }
  try {
    return $action();
  } finally {
    flock($lock, LOCK_UN);
    fclose($lock);
  }
}
function vfFence(string $path, array $input): void
{
  vfLocked($path . ".lock", function () use ($path, $input) {
    $fence = $input["fence"] ?? null;
    if (!is_int($fence) || $fence < 1) {
      vfError("invalid_fence");
    }
    $old = vfRead($path);
    if (($old["fence"] ?? 0) > $fence) {
      vfError("stale_fence");
    }
    vfWrite($path, ["fence" => $fence, "operation" => vfId($input["operation"] ?? null), "at" => gmdate("c")]);
  });
}

function vfDrainReport(string $name): array
{
  foreach (["/tmp/ismd5-node-drain.json", "/tmp/quangit-node-drain.json"] as $file) {
    $result = vfTry(fn() => json_decode(vfExec(["docker", "exec", $name, "cat", $file], 5), true));
    if (is_array($result["data"] ?? null)) return $result["data"];
  }
  return [];
}

/** Only the local root release controller can request a longer drain window. */
function vfDrainTimeout(): int
{
  $raw = getenv("ISMD5_FLEET_RELEASE_DRAIN_SECONDS");
  if ($raw === false || $raw === "" || PHP_SAPI !== "cli" || !function_exists("posix_geteuid") ||
      posix_geteuid() !== 0 || getenv("SSH_ORIGINAL_COMMAND")) {
    return 120;
  }
  if (!preg_match('/^[1-9][0-9]{0,3}$/D', $raw) || (int) $raw < 120 || (int) $raw > 3300) {
    vfError("invalid_drain_timeout");
  }
  return (int) $raw;
}

function vfDrainDiagnostic($counts): void
{
  if (!is_array($counts)) return;
  $safe = [];
  foreach (["http", "jobs", "cron", "addons", "background", "outbox"] as $key) {
    $value = $counts[$key] ?? null;
    if (!is_int($value) || $value < 0 || $value > 10000000) return;
    $safe[$key] = $value;
  }
  fwrite(STDERR, "FLEET_DRAIN_COUNTS " . json_encode($safe) . PHP_EOL);
}

/** Stop accepting work and wait for the application to prove its in-flight work has completed. */
function vfDrainContainer(string $name, string $sha): array
{
  vfSha($sha);
  if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/D', $name)) {
    vfError("invalid_container");
  }
  $timeout = vfDrainTimeout();
  vfExec(["docker", "kill", "--signal=SIGUSR2", $name]);
  $deadline = microtime(true) + $timeout;
  $nextDiagnostic = 0;
  do {
    $report = vfDrainReport($name);
    $fresh = ($report["sha"] ?? "") === $sha && ($report["at"] ?? 0) > 1000 * (time() - 5);
    if ($fresh && $timeout > 120 && microtime(true) >= $nextDiagnostic) {
      vfDrainDiagnostic($report["counts"] ?? null);
      $nextDiagnostic = microtime(true) + 30;
    }
    if (!empty($report["complete"]) && $fresh) {
      return ["drained" => true, "counts" => $report["counts"], "at" => gmdate("c")];
    }
    usleep(500000);
  } while (microtime(true) < $deadline);
  vfError("drain_timeout");
}

/** Two-way identity checks use scratch records in the application's own stores. */
function vfDependencyProbe(string $container, array $input): array
{
  if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/D', $container)) {
    vfError("invalid_container");
  }
  $result = json_decode(
    vfExec(
      ["docker", "exec", "-i", $container, "node", "scripts/vps-shared-probe.js"],
      20,
      json_encode($input, JSON_UNESCAPED_SLASHES),
    ),
    true,
  );
  if (!is_array($result)) {
    vfError("shared_dependency_probe_failed");
  }
  if (isset($result["error"])) {
    $code = $result["error"]["code"] ?? "shared_dependency_probe_failed";
    vfError(preg_match('/^[a-z_]{3,100}$/D', $code) ? $code : "shared_dependency_probe_failed");
  }
  return $result;
}

/** Cooperate with the existing host budget when that helper is installed. */
function vfCapacity(string $action, string $operation, string $node, int $bytes = 0): array
{
  vfId($operation);
  vfId($node);
  $helper = "/www/server/app-update/admin-operations-agent.php";
  if (!is_file($helper)) {
    return ["sharedBudget" => false];
  }
  require_once $helper;
  $input = [
    "id" => substr(hash("sha256", "vps-operation:" . $operation), 0, 32),
    "owner" => substr(hash("sha256", "vps-node:" . $node), 0, 32),
  ];
  if ($action === "reserve") {
    $input += ["purpose" => "build", "diskBytes" => $bytes, "memoryBytes" => 0, "ttlSeconds" => 1800];
  }
  if (!in_array($action, ["reserve", "release"], true)) {
    vfError("invalid_capacity_action");
  }
  return aoDispatch("capacity-" . $action, $input);
}
