<?php
declare(strict_types=1);
require_once __DIR__ . "/vps-host-common.php";
function vnConfig(): array
{
  return vfRead(defined("VF_NODE_CONFIG_FILE") ? VF_NODE_CONFIG_FILE : "/www/server/app-update/vps-node.json");
}
function vnRoot(): string
{
  $c = vnConfig();
  $id = vfId($c["nodeId"] ?? null);
  return (defined("VF_NODE_STATE_ROOT") ? VF_NODE_STATE_ROOT : "/var/lib/" . VF_FLEET . "/nodes") . "/" . $id;
}
function vnReady(array $release, ?string $sha = null): array
{
  $container = !empty($release["privateReadiness"]) ? VF_FLEET . "-" . vfId(vnConfig()["nodeId"]) : null;
  return vfReady((int) ($release["port"] ?? 39080), $sha ?? $release["sha"], $container);
}
function vnStatus(): array
{
  $c = vnConfig();
  $root = vnRoot();
  $release = vfRead($root . "/release.json");
  return [
    "nodeId" => $c["nodeId"],
    "machineId" => vfMachine(),
    "fingerprint" => vfFingerprint(),
    "hostPublicKey" => trim((string) file_get_contents("/etc/ssh/ssh_host_ed25519_key.pub")),
    "os" => trim((string) file_get_contents("/etc/os-release")),
    "architecture" => php_uname("m"),
    "docker" => vfTry(fn() => vfExec(["docker", "version", "--format", "{{.Server.Version}}"])),
    "release" => array_diff_key($release, array_flip(["environment"])),
    "ready" => !empty($release["port"])
      ? vfTry(fn() => vnReady($release))
      : ["state" => "not_configured"],
    "mounts" => vfTry(fn() => vfExec(["findmnt", "--json", "-t", "nfs,nfs4"])),
    "network" => vnLinkDiagnostics(),
    "fence" => vfRead($root . "/fence.json")["fence"] ?? 0,
    "updatedAt" => gmdate("c"),
    "helperProtocol" => 2,
    "helperCapabilities" => ["network-diagnostics-v1", "empty-storage-cleanup-v1"],
    "helperVersion" => hash_file("sha256", __FILE__),
  ];
}
function vnLinkDiagnostics(array $ports = ["mongo" => 47017, "redis" => 47379, "storage" => 47049]): array
{
  $config = vnConfig();
  $unit = VF_FLEET . "-link-" . vfId($config["nodeId"] ?? null) . ".service";
  $enrolled = strtotime($config["enrolledAt"] ?? "") ?: 0;
  $listeners = [];
  foreach ($ports as $name => $port) {
    $socket = @fsockopen("127.0.0.1", vfPort($port), $errno, $message, 0.2);
    $listeners[$name] = is_resource($socket);
    if (is_resource($socket)) {
      fclose($socket);
    }
  }
  return [
    "listeners" => $listeners,
    "service" => vfTry(
      fn() => vfExec(["systemctl", "show", $unit, "--property=ActiveState,SubState,ExecMainStatus,Result"], 5),
    ),
    "journal" => vfTry(
      fn() => substr(
        vfExec(["journalctl", "--unit", $unit, "--no-pager", "--output=cat", "--since=-5min", "--lines=8"], 5),
        -1000,
      ),
    ),
    "initialJournal" =>
      $enrolled > 0
        ? vfTry(
          fn() => substr(
            vfExec(
              [
                "journalctl",
                "--unit",
                $unit,
                "--no-pager",
                "--output=cat",
                "--lines=8",
                "--since=@" . $enrolled,
                "--until=@" . ($enrolled + 30),
              ],
              5,
            ),
            -1000,
          ),
        )
        : ["state" => "not_configured"],
  ];
}
function vnWaitForLink(array $ports, int $seconds = 20): void
{
  $unit = VF_FLEET . "-link-" . vfId(vnConfig()["nodeId"] ?? null) . ".service";
  $deadline = microtime(true) + $seconds;
  $since = null;
  do {
    $ready = vfTry(fn() => vfExec(["systemctl", "is-active", $unit], 3))["data"] ?? "";
    foreach ($ports as $port) {
      $socket = @fsockopen("127.0.0.1", vfPort($port), $errno, $message, 0.2);
      if (!is_resource($socket)) {
        $ready = "";
      } else {
        fclose($socket);
      }
    }
    if ($ready === "active") {
      $since = $since ?? microtime(true);
      if (microtime(true) - $since >= 1) {
        return;
      }
    } else {
      $since = null;
    }
    usleep(200000);
  } while (microtime(true) < $deadline);
  throw new VfCommandError(
    "network_tunnel_not_ready",
    (string) json_encode(vnLinkDiagnostics($ports), JSON_UNESCAPED_SLASHES),
  );
}
function vnEnroll(array $input): array
{
  $id = vfId($input["nodeId"] ?? null);
  $old = vnConfig();
  if ($old && ($old["nodeId"] ?? "") !== $id) {
    vfError("host_already_enrolled");
  }
  if (!empty($input["expectedMachineId"]) && $input["expectedMachineId"] !== vfMachine()) {
    vfError("host_identity_changed");
  }
  $key = vfPublic($input["publicKey"] ?? null);
  $root = "/var/lib/" . VF_FLEET . "/nodes/" . $id;
  vfDir($root);
  vfWrite("/www/server/app-update/vps-node.json", [
    "nodeId" => $id,
    "machineId" => vfMachine(),
    "managedBy" => VF_FLEET,
    "enrolledAt" => $old["enrolledAt"] ?? gmdate("c"),
  ]);
  vfAuthKey(
    "/root/.ssh/authorized_keys",
    VF_FLEET . "-control-" . $id,
    'restrict,command="/usr/bin/timeout --signal=TERM --kill-after=5 1200 /usr/bin/php /www/server/app-update/vps-node-agent.php" ' .
      $key,
  );
  return [
    "nodeId" => $id,
    "machineId" => vfMachine(),
    "managedUser" => "root",
    "installed" => ["docker", "compose", "php", "git", "openssh", "nfs-client", "managed-helper"],
    "docker" => vfExec(["docker", "version", "--format", "{{.Server.Version}}"]),
  ];
}
function vnSshBinary(): string
{
  return defined("VF_SSH_BINARY") ? (string) VF_SSH_BINARY : "/usr/bin/ssh";
}
function vnOsReleaseFile(): string
{
  return defined("VF_OS_RELEASE_FILE") ? (string) VF_OS_RELEASE_FILE : "/etc/os-release";
}
function vnSshFamily(): string
{
  $os = [];
  foreach (preg_split("/\R/", (string) file_get_contents(vnOsReleaseFile())) ?: [] as $line) {
    if (preg_match('/^([A-Z_]+)="?(.*?)"?$/D', trim($line), $match)) {
      $os[$match[1]] = $match[2];
    }
  }
  $id = strtolower($os["ID"] ?? "");
  $version = $os["VERSION_ID"] ?? "";
  if (in_array($id . ":" . $version, ["ubuntu:22.04", "ubuntu:24.04", "debian:12", "debian:13"], true)) {
    return "debian";
  }
  if (in_array($id, ["almalinux", "rocky", "centos", "rhel"], true) && str_starts_with($version, "9")) {
    return "rhel";
  }
  return "";
}
function vnInstallSshClient(): void
{
  $family = vnSshFamily();
  if ($family === "") {
    vfError("unsupported_os");
  }
  try {
    if ($family === "debian") {
      vfExec(["/usr/bin/env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "update"], 180);
      vfExec(
        [
          "/usr/bin/env",
          "DEBIAN_FRONTEND=noninteractive",
          "apt-get",
          "install",
          "-y",
          "--no-install-recommends",
          "openssh-client",
        ],
        180,
      );
    } else {
      vfExec(["dnf", "-y", "install", "openssh-clients"], 180);
    }
  } catch (Throwable $e) {
    throw new VfCommandError(
      "ssh_client_install_failed",
      (string) json_encode(
        ["family" => $family, "cause" => substr($e->getMessage(), 0, 120)],
        JSON_UNESCAPED_SLASHES,
      ),
    );
  }
  if (!is_file(vnSshBinary()) && !is_link(vnSshBinary())) {
    throw new VfCommandError(
      "ssh_client_install_failed",
      (string) json_encode(["family" => $family, "cause" => "binary_still_missing"], JSON_UNESCAPED_SLASHES),
    );
  }
}
function vnSshPreflight(): array
{
  $binary = vnSshBinary();
  $checks = [];
  if (!is_file($binary) && !is_link($binary)) {
    vnInstallSshClient();
    $checks["installed"] = true;
  }
  $real = realpath($binary);
  if ($real === false) {
    throw new VfCommandError(
      "ssh_executable_not_found",
      (string) json_encode(["binary" => $binary], JSON_UNESCAPED_SLASHES),
    );
  }
  if ($real !== $binary) {
    $checks["symlink"] = $real;
  }
  if (!is_executable($real)) {
    throw new VfCommandError(
      "ssh_not_executable",
      (string) json_encode(["binary" => $real, "symlink" => $checks["symlink"] ?? null], JSON_UNESCAPED_SLASHES),
    );
  }
  $mount = vfTry(fn() => vfExec(["findmnt", "--noheadings", "--output", "OPTIONS", "--target", $real], 10));
  if (($mount["state"] ?? "") === "available" && preg_match('/(^|,)noexec(,|$)/D', (string) $mount["data"])) {
    throw new VfCommandError(
      "ssh_filesystem_noexec",
      (string) json_encode(["binary" => $real, "options" => $mount["data"]], JSON_UNESCAPED_SLASHES),
    );
  }
  $enforce = vfTry(fn() => vfExec(["getenforce"], 10));
  if (($enforce["data"] ?? "") === "Enforcing") {
    $context = function () use ($real) {
      $out = vfTry(fn() => vfExec(["ls", "-Z", $real], 10));
      return ($out["state"] ?? "") === "available" ? trim((string) $out["data"]) : "";
    };
    $before = $context();
    if ($before !== "" && strpos($before, ":ssh_exec_t:") === false) {
      vfTry(fn() => vfExec(["restorecon", $real], 10));
      $after = $context();
      if ($after === "" || strpos($after, ":ssh_exec_t:") === false) {
        throw new VfCommandError(
          "ssh_selinux_denied",
          (string) json_encode(
            ["binary" => $real, "context" => $after, "enforce" => "Enforcing"],
            JSON_UNESCAPED_SLASHES,
          ),
        );
      }
      $checks["selinuxRelabeled"] = true;
    }
    $checks["selinux"] = "Enforcing";
  }
  // RHEL SELinux transitions the shell to initrc_t, which may execute ssh.
  // Direct init_t -> ssh_exec_t execution is denied even with the right label.
  // Use the same positional-argument launcher in this probe and the link unit.
  $unit = VF_FLEET . "-ssh-preflight-" . bin2hex(random_bytes(8)) . ".service";
  try {
    vfExec(
      [
        "systemd-run",
        "--unit=" . $unit,
        "--pipe",
        "--wait",
        "--collect",
        "/bin/sh",
        "-c",
        'exec "$@"',
        VF_FLEET . "-ssh",
        $real,
        "-V",
      ],
      15,
    );
  } catch (Throwable $e) {
    throw new VfCommandError(
      "ssh_systemd_spawn_failed",
      (string) json_encode(
        [
          "binary" => $real,
          "cause" => substr($e instanceof VfCommandError ? $e->detail : $e->getMessage(), -500),
          "unit" => $unit,
          // systemd-run's summary omits the manager's actual EXEC failure.
          // Read only this invocation, whose sole command is ssh -V.
          "journal" => vfTry(
            fn() => substr(
              vfExec(["journalctl", "--unit", $unit, "--no-pager", "--output=cat", "--lines=8"], 5),
              -1200,
            ),
          ),
        ],
        JSON_UNESCAPED_SLASHES,
      ),
    );
  }
  return ["binary" => $real, "checks" => (object) $checks];
}
function vnLinkUnit(string $command): string
{
  // Restart on failure only, with a bounded restart budget: a tunnel that
  // cannot start must surface as a failed unit instead of restarting forever.
  // systemd needs $$ for a literal $, while sh receives arguments unchanged.
  $launcher = "/bin/sh -c 'exec \"\$\$@\"' " . VF_FLEET . "-ssh ";
  return "[Unit]\nAfter=network-online.target\nWants=network-online.target\nStartLimitIntervalSec=300\nStartLimitBurst=5\n[Service]\nExecStart=$launcher$command\nRestart=on-failure\nRestartSec=3\n[Install]\nWantedBy=multi-user.target\n";
}
function vnNetwork(array $input): array
{
  $root = vnRoot();
  $id = vnConfig()["nodeId"];
  $remote = $input["primary"] ?? [];
  $address = vfAddress($remote["address"] ?? null);
  $port = vfSshPort($remote["port"] ?? 22);
  $user = $remote["forwardUser"] ?? "";
  if (!preg_match('/^qvf[a-f0-9]{20}$/D', $user)) {
    vfError("invalid_forward_user");
  }
  $key = (string) ($input["forwardPrivateKey"] ?? "");
  if (strpos($key, "PRIVATE KEY") === false || strlen($key) > 8192) {
    vfError("invalid_private_key");
  }
  vfFile($root . "/forward.key", $key);
  vfFile($root . "/known_hosts", vfKnownHost($address, $port, (string) ($remote["hostPublicKey"] ?? "")));
  $ports = $input["ports"] ?? [];
  foreach (["mongo", "redis", "storage"] as $name) {
    vfPort($ports[$name] ?? null);
  }
  $ssh =
    "/usr/bin/ssh -N -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o UserKnownHostsFile=" .
    $root .
    "/known_hosts -i " .
    $root .
    "/forward.key -p " .
    $port;
  foreach ($ports as $name => $target) {
    if (!in_array($name, ["mongo", "redis", "storage"], true)) {
      vfError("invalid_forward_port");
    }
    $ssh .= " -L 127.0.0.1:" . vfPort($target) . ":127.0.0.1:" . vfPort($target);
  }
  // The tunnel service cannot start without a runnable ssh client. Check
  // the binary (and repair it when possible) before creating the unit, so a
  // broken client fails here with a specific cause instead of looping the
  // service forever.
  $preflight = vnSshPreflight();
  vfService(VF_FLEET . "-link-" . $id, vnLinkUnit($ssh . " " . $user . "@" . $address));
  try {
    vnWaitForLink($ports);
  } catch (Throwable $e) {
    // A failed install must not leave a tunnel service restarting forever.
    // The next attempt recreates and enables the unit from scratch.
    vfTry(fn() => vfExec(["systemctl", "disable", "--now", VF_FLEET . "-link-" . $id . ".service"]));
    throw $e;
  }
  $httpPort = vfPort($input["httpPort"] ?? null);
  if ($httpPort === VF_PEER_READINESS_PORT) vfError("invalid_port");
  vfForwardUser(vfUser($id), vfPublic($input["httpPublicKey"] ?? null), [$httpPort, VF_PEER_READINESS_PORT], VF_FLEET . "-http-" . $id);
  $resources = $input["resources"] ?? [];
  if (!$resources || count($resources) > 12) {
    vfError("shared_resources_required");
  }
  $fstab = (string) file_get_contents("/etc/fstab");
  $begin = "# BEGIN " . VF_FLEET . "-" . $id;
  $end = "# END " . VF_FLEET . "-" . $id;
  $fstab = preg_replace('/\n' . preg_quote($begin, "/") . '\n[\s\S]*?' . preg_quote($end, "/") . '\n/', "\n", $fstab);
  $rows = [];
  $mounts = [];
  foreach ($resources as $name => $spec) {
    if (!preg_match('/^[a-z][a-z0-9-]{1,30}$/D', $name)) {
      vfError("invalid_resource");
    }
    $pseudo = $spec["pseudo"] ?? "";
    if (!preg_match('~^/(?:ismd5|quangit)/[a-f0-9]{24}/[a-z-]+$~D', $pseudo)) {
      vfError("invalid_export");
    }
    $local = $root . "/shared/" . $name;
    vfDir($local, 0755);
    $source = "127.0.0.1:" . $pseudo;
    $options =
      "vers=4.1,port=" .
      $ports["storage"] .
      ",proto=tcp,hard,timeo=30,retrans=2,_netdev,nofail,x-systemd.requires=" . VF_FLEET . "-link-" .
      $id .
      ".service,x-systemd.mount-timeout=30";
    $rows[] = $source . " " . $local . " nfs4 " . $options . " 0 0";
    $present = vfTry(fn() => vfExec(["findmnt", "--noheadings", "--output", "SOURCE", "--target", $local]));
    if (($present["data"] ?? "") !== $source) {
      try {
        vfExec(
          [
            "mount",
            "--verbose",
            "-t",
            "nfs4",
            "-o",
            "vers=4.1,port=" . $ports["storage"] . ",proto=tcp,hard,timeo=30,retrans=2",
            $source,
            $local,
          ],
          45,
        );
      } catch (VfCommandError $e) {
        throw new VfCommandError(
          "network_storage_mount_failed",
          (string) json_encode(
            [
              "resource" => $name,
              "causeCode" => $e->getMessage(),
              "mountDetail" => substr($e->detail, -700),
              "network" => vnLinkDiagnostics($ports),
            ],
            JSON_UNESCAPED_SLASHES,
          ),
        );
      }
    }
    $mounts[$name] = [
      "source" => $source,
      "path" => $local,
      "destination" => $spec["destination"] ?? "",
      "shared" => true,
    ];
    vfWrite($root . "/mounts.json", $mounts);
  }
  vfFile("/etc/fstab", rtrim($fstab) . "\n$begin\n" . implode("\n", $rows) . "\n$end\n", 0644);
  vfWrite($root . "/mounts.json", $mounts);
  return [
    "network" => "managed_ssh_loopback",
    "sshPreflight" => $preflight,
    "mounts" => array_keys($mounts),
    "primary" => $address,
    "httpPort" => $httpPort,
  ];
}
function vnConfigure(array $input): array
{
  $root = vnRoot();
  $env = $input["environment"] ?? [];
  if (!is_array($env) || count($env) > 240) {
    vfError("invalid_environment");
  }
  $required = ["APP_URL", "JWT_SECRET", "TOTP_ENCRYPTION_KEY", "MONGO_URI", "REDIS_URL", "RELEASE_SHA"];
  foreach ($required as $key) {
    if (empty($env[$key])) {
      vfError("runtime_configuration_incomplete");
    }
  }
  vfSha($env["RELEASE_SHA"]);
  $port = vfPort($input["port"] ?? null);
  $rows = [];
  foreach ($env as $key => $value) {
    if (
      !preg_match('/^[A-Z][A-Z0-9_]{0,80}$/D', (string) $key) ||
      !is_string($value) ||
      preg_match('/[\r\n\x00]/', $value)
    ) {
      vfError("unsupported_environment_value");
    }
    $rows[] = $key . "=" . $value;
  }
  $current = vfRead($root . "/release.json");
  if ($current && is_file($root . "/runtime.env") && !is_file($root . "/previous.env")) {
    if (!copy($root . "/runtime.env", $root . "/previous.env")) {
      vfError("rollback_checkpoint_failed");
    }
  }
  vfFile($root . "/runtime.env", implode("\n", $rows) . "\n");
  vfWrite($root . "/desired.json", [
    "sha" => $env["RELEASE_SHA"],
    "port" => $port,
    "role" => $input["role"] ?? "app",
    "memoryBytes" => max(268435456, min(2147483648, (int) ($input["memoryBytes"] ?? 402653184))),
    "cpus" => max(0.25, min(4, (float) ($input["cpus"] ?? 0.75))),
  ]);
  return ["configured" => true, "sha" => $env["RELEASE_SHA"], "secretValuesReturned" => false];
}
function vnCapacity(array $input): array
{
  vnReleaseCapacity();
  $sha = vfSha($input["sha"] ?? null);
  foreach (["layers", "configDigest"] as $field) {
    if (!preg_match('/^[a-f0-9]{64}$/D', $input[$field] ?? "")) {
      vfError("invalid_artifact_digest");
    }
  }
  $bytes = $input["sizeBytes"] ?? null;
  if (!is_int($bytes) || $bytes < 1 || $bytes > 10737418240) {
    vfError("invalid_artifact_size");
  }
  $directory = vfExec(["docker", "info", "--format", "{{.DockerRootDir}}"]);
  $free = disk_free_space($directory);
  if ($free === false || $free < $bytes + 1073741824) {
    vfError("insufficient_disk");
  }
  vfCapacity("reserve", vfId($input["operation"]), vnConfig()["nodeId"], $bytes);
  vfWrite(vnRoot() . "/capacity.json", [
    "operation" => vfId($input["operation"]),
    "sha" => $sha,
    "layers" => $input["layers"],
    "configDigest" => $input["configDigest"],
    "diskBytes" => $bytes,
    "expiresAt" => time() + 1800,
  ]);
  return ["reserved" => true, "diskBytes" => $bytes, "freeBytes" => $free];
}
function vnArtifact(array $input): array
{
  $root = vnRoot();
  $sha = vfSha($input["sha"] ?? null);
  $tag = VF_FLEET . ":" . $sha;
  $owned = vfTry(
    fn() => vfExec([
      "docker",
      "image",
      "inspect",
      VF_FLEET . "-node-" . vnConfig()["nodeId"] . ":" . $sha,
      "--format",
      "{{.Id}}",
    ]),
  );
  if ($owned["state"] === "available") {
    $image = vfImageInfo($owned["data"]);
    if (
      $image["sha"] === $sha &&
      $image["layers"] === ($input["layers"] ?? "") &&
      $image["configDigest"] === ($input["configDigest"] ?? "")
    ) {
      vfWrite($root . "/artifact.json", [
        "image" => $image["id"],
        "sha" => $sha,
        "layers" => $image["layers"],
        "sizeBytes" => $image["sizeBytes"],
      ]);
      vnReleaseCapacity();
      return vfRead($root . "/artifact.json");
    }
  }
  $inspect = vfTry(fn() => json_decode(vfExec(["docker", "image", "inspect", $tag]), true)[0]);
  if ($inspect["state"] !== "available") {
    vfError("artifact_not_loaded");
  }
  $image = vfImageInfo($inspect["data"]["Id"]);
  if (
    $image["sha"] !== $sha ||
    $image["layers"] !== ($input["layers"] ?? "") ||
    $image["configDigest"] !== ($input["configDigest"] ?? "")
  ) {
    vfError("artifact_content_mismatch");
  }
  vfExec(["docker", "image", "tag", $image["id"], VF_FLEET . "-node-" . vnConfig()["nodeId"] . ":" . $sha]);
  vfTry(fn() => vfExec(["docker", "image", "rm", $tag]));
  vfWrite($root . "/artifact.json", [
    "image" => $image["id"],
    "sha" => $sha,
    "layers" => $image["layers"],
    "sizeBytes" => $image["sizeBytes"],
  ]);
  vnReleaseCapacity();
  return vfRead($root . "/artifact.json");
}

function vnReleaseCapacity(): array
{
  $file = vnRoot() . "/capacity.json";
  $reservation = vfRead($file);
  if (!$reservation) {
    return ["released" => true];
  }
  $result = vfCapacity("release", vfId($reservation["operation"] ?? null), vnConfig()["nodeId"]);
  @unlink($file);
  return $result;
}

/** Install only the helper bundled in the already verified immutable artifact. */
function vnHelperUpdate(array $input): array
{
  $artifact = vfRead(vnRoot() . "/artifact.json");
  $sha = vfSha($input["sha"] ?? null);
  if (($artifact["sha"] ?? "") !== $sha) {
    vfError("desired_artifact_mismatch");
  }
  $image = vfImageInfo(vfImage($artifact["image"] ?? null));
  if (
    $image["sha"] !== $sha ||
    $image["layers"] !== ($input["layers"] ?? "") ||
    $image["configDigest"] !== ($input["configDigest"] ?? "")
  ) {
    vfError("artifact_content_mismatch");
  }
  $versions = "/www/server/app-update/vps-node-versions";
  vfDir($versions);
  $staging = $versions . "/.install-" . bin2hex(random_bytes(8));
  vfDir($staging);
  $container = VF_FLEET . "-helper-" . vnConfig()["nodeId"];
  $created = false;
  try {
    $old = vfTry(fn() => json_decode(vfExec(["docker", "inspect", $container]), true)[0]);
    if ($old["state"] === "available") {
      if (
        ($old["data"]["Config"]["Labels"][VF_LABEL . "node"] ?? "") !== vnConfig()["nodeId"] ||
        ($old["data"]["Config"]["Entrypoint"] ?? []) !== ["/bin/true"] ||
        !empty($old["data"]["State"]["Running"])
      ) {
        vfError("helper_container_not_owned");
      }
      vfExec(["docker", "rm", $container]);
    }
    vfExec([
      "docker",
      "create",
      "--name",
      $container,
      "--label",
      VF_LABEL . "node=" . vnConfig()["nodeId"],
      "--network=none",
      "--entrypoint=/bin/true",
      $image["id"],
    ]);
    $created = true;
    $digests = [];
    foreach (["vps-host-common.php", "vps-node-agent.php", "admin-operations-agent.php", "nginx-manager-host.py"] as $name) {
      vfExec(["docker", "cp", $container . ":/app/scripts/" . $name, $staging . "/" . $name]);
      $file = $staging . "/" . $name;
      if (!is_file($file) || is_link($file) || filesize($file) > 2097152) {
        vfError("invalid_helper_artifact");
      }
      if (substr($file, -3) === ".py") { vfExec(["python3", "-c", "import ast,sys; ast.parse(open(sys.argv[1]).read())", $file]); } else { vfExec(["php", "-l", $file]); }
      chmod($file, 0600);
      $digests[$name] = hash_file("sha256", $file);
    }
    $version = hash("sha256", json_encode($digests));
    $destination = $versions . "/" . $version;
    if (!is_dir($destination)) {
      vfWrite($staging . "/manifest.json", ["sha" => $sha, "files" => $digests]);
      if (!rename($staging, $destination)) {
        vfError("helper_install_failed");
      }
    } else {
      foreach ($digests as $name => $digest) {
        if (is_link($destination . "/" . $name) || hash_file("sha256", $destination . "/" . $name) !== $digest) {
          vfError("helper_artifact_changed");
        }
      }
    }
    $dispatcher =
      "<?php\ndeclare(strict_types=1);\nrequire '" .
      $destination .
      "/vps-node-agent.php';\n" .
      "try { vnMain(); } catch (Throwable \$e) { echo json_encode(['error'=>['code'=>substr(\$e->getMessage(),0,120),'detail'=>\$e->detail ?? '']]).\"\\n\"; exit(1); }\n";
    vfFile("/www/server/app-update/vps-node-agent.php", $dispatcher);
    return ["updated" => true, "sha" => $sha, "helperVersion" => $version];
  } finally {
    if ($created) {
      vfTry(fn() => vfExec(["docker", "rm", $container]));
    }
    foreach (["vps-host-common.php", "vps-node-agent.php", "admin-operations-agent.php", "nginx-manager-host.py", "manifest.json"] as $name) {
      @unlink($staging . "/" . $name);
    }
    @rmdir($staging);
  }
}

function vnSnapshot(): array
{
  $helper = __DIR__ . "/admin-operations-agent.php";
  if (!is_file($helper)) {
    vfError("metrics_helper_unavailable");
  }
  if (!defined("AO_STATE_DIR")) {
    define("AO_STATE_DIR", vnRoot() . "/metrics");
  }
  require_once $helper;
  // Reuse bounded host telemetry only; no scans, mutations or fencing.
  return array_merge(aoSnapshot(["heavy" => false]), ["fleetNodeId" => vnConfig()["nodeId"]]);
}

function vnMountCheck(): array
{
  $mounts = vfRead(vnRoot() . "/mounts.json");
  if (count($mounts) < 7) {
    vfError("shared_mounts_incomplete");
  }
  foreach ($mounts as $mount) {
    if (strpos($mount["path"], vnRoot() . "/shared/") !== 0 || is_link($mount["path"])) {
      vfError("unowned_mount");
    }
    $source = vfExec(["findmnt", "--noheadings", "--output", "SOURCE", "--target", $mount["path"]]);
    if ($source !== $mount["source"]) {
      vfError("shared_mount_not_verified");
    }
  }
  return ["verified" => true, "mounts" => count($mounts)];
}
function vnAppUnit(): void
{
  $root = vnRoot();
  $id = vnConfig()["nodeId"];
  $name = VF_FLEET . "-" . $id;
  $paths = implode(" ", array_column(vfRead($root . "/mounts.json"), "path"));
  vfService(
    VF_FLEET . "-app-" . $id,
    "[Unit]\nAfter=docker.service " . VF_FLEET . "-link-$id.service\nRequires=docker.service " . VF_FLEET . "-link-$id.service\nRequiresMountsFor=$paths\n[Service]\nType=simple\nExecStartPre=/usr/bin/php /www/server/app-update/vps-node-agent.php --mount-check\nExecStart=/usr/bin/docker start -a $name\nExecStop=/usr/bin/docker stop --time 30 $name\nTimeoutStopSec=40\nRestart=always\nRestartSec=5\n[Install]\nWantedBy=multi-user.target\n",
  );
}
function vnStopApp(): void
{
  $id = vnConfig()["nodeId"];
  if (is_file("/etc/systemd/system/" . VF_FLEET . "-app-" . $id . ".service")) {
    vfExec(["systemctl", "stop", VF_FLEET . "-app-" . $id . ".service"], 50);
  }
}
function vnDataProof(): array
{
  $id = vnConfig()["nodeId"];
  $root = vnRoot();
  if (!vfRead($root . "/mounts.json")) {
    vnLocalStorageGuard();
  }
  $ids = preg_split("/\s+/", vfExec(["docker", "ps", "-aq"]), -1, PREG_SPLIT_NO_EMPTY);
  foreach ($ids as $container) {
    $doc = json_decode(vfExec(["docker", "inspect", $container]), true)[0];
    $owned = ($doc["Config"]["Labels"][VF_LABEL . "node"] ?? "") === $id;
    foreach ($doc["Mounts"] ?? [] as $mount) {
      if (strpos($mount["Source"] ?? "", $root . "/") === 0 && !$owned) {
        vfError("resource_has_other_consumers");
      }
    }
    if ($owned) {
      vnMountCheck();
      $mounted = [];
      foreach ($doc["Mounts"] ?? [] as $actual) {
        foreach (vfRead($root . "/mounts.json") as $expected) {
          if (
            ($actual["Source"] ?? "") === $expected["path"] &&
            ($actual["Destination"] ?? "") === $expected["destination"]
          ) {
            $mounted[] = $actual["Destination"];
          }
        }
      }
      // ISMD5 only writes runtime scratch to /tmp. Persistent data must use the recorded shared mounts.
      $diff = vfExec(["docker", "diff", $container]);
      foreach (preg_split("/\R/", $diff, -1, PREG_SPLIT_NO_EMPTY) as $row) {
        $path = substr($row, 2);
        if ($path === "/tmp" || strpos($path, "/tmp/") === 0) {
          continue;
        }
        if (in_array($path, $mounted, true)) {
          continue;
        }
        if ($path === "/sbin/docker-init" && !empty($doc["HostConfig"]["Init"]) && vnInitProof($container)) {
          continue;
        }
        if ($path === "/sbin" && !empty($doc["HostConfig"]["Init"]) && vnInitProof($container)) {
          continue;
        }
        if (
          $path === "/app" ||
          $path === "/app/public" ||
          $path === "/app/public/uploads" ||
          $path === "/app/locales"
        ) {
          continue;
        }
        vfError("unique_data_requires_backup");
      }
    }
  }
  return ["sharedDataOnly" => true, "checkedAt" => gmdate("c")];
}
function vnInitProof(string $container): bool
{
  $binary = null;
  foreach (["/usr/libexec/docker/docker-init", "/usr/bin/docker-init", "/usr/lib/docker-init"] as $candidate) {
    if (is_file($candidate) && fileowner($candidate) === 0) {
      $binary = $candidate;
      break;
    }
  }
  if ($binary === null) {
    return false;
  }
  $tmp = tempnam(sys_get_temp_dir(), "vps-init-proof-");
  if ($tmp === false) {
    return false;
  }
  try {
    vfExec(["docker", "cp", $container . ":/sbin/docker-init", $tmp]);
    // A stopped container exposes Docker's empty bind-mount placeholder.
    return !is_link($tmp) &&
      is_file($tmp) &&
      (filesize($tmp) === 0 || hash_file("sha256", $tmp) === hash_file("sha256", $binary));
  } finally {
    @unlink($tmp);
  }
}
function vnReceiptKey(array $input): array
{
  $id = vnConfig()["nodeId"];
  $key = vfPublic($input["publicKey"] ?? null);
  vfAuthKey(
    "/root/.ssh/authorized_keys",
    VF_FLEET . "-receipt-" . $id,
    'restrict,command="/usr/bin/php /www/server/app-update/vps-node-agent.php --receipt ' . $id . '" ' . $key,
  );
  return ["registered" => true];
}
function vnReceipt(string $id, string $command): array
{
  vfId($id);
  if (!preg_match('/^(?:ismd5|quangit)-fleet receipt(?:-ack)?$/D', $command)) {
    vfError("command_not_allowed");
  }
  $path = "/var/lib/" . VF_FLEET . "/receipts/" . $id . ".json";
  $receipt = vfRead($path);
  if (!$receipt) {
    vfError("removal_not_verified");
  }
  if (is_dir("/var/lib/" . VF_FLEET . "/nodes/" . $id) || is_file("/www/server/app-update/vps-node.json")) {
    vfError("cleanup_not_complete");
  }
  vfAuthKey("/root/.ssh/authorized_keys", VF_FLEET . "-control-" . $id, "");
  if (str_ends_with($command, " receipt-ack")) {
    vfAuthKey("/root/.ssh/authorized_keys", VF_FLEET . "-receipt-" . $id, "");
    @unlink($path);
    if (!is_file("/www/server/app-update/vps-node.json") && !glob("/var/lib/" . VF_FLEET . "/receipts/*.json")) {
      @unlink("/www/server/app-update/vps-node-agent.php");
      if (!is_file("/www/server/app-update/vps-primary-agent.php")) {
        @unlink("/www/server/app-update/vps-host-common.php");
      }
      foreach (glob("/www/server/app-update/vps-node-versions/*", GLOB_ONLYDIR) ?: [] as $version) {
        if (is_link($version) || !preg_match('/^[a-f0-9]{64}$/D', basename($version))) {
          continue;
        }
        $manifest = vfRead($version . "/manifest.json");
        foreach ($manifest["files"] ?? [] as $name => $digest) {
          if (
            in_array($name, ["vps-host-common.php", "vps-node-agent.php", "admin-operations-agent.php", "nginx-manager-host.py"], true) &&
            !is_link($version . "/" . $name) &&
            is_file($version . "/" . $name) &&
            hash_file("sha256", $version . "/" . $name) === $digest
          ) {
            @unlink($version . "/" . $name);
          }
        }
        @unlink($version . "/manifest.json");
        @rmdir($version);
      }
      @rmdir("/www/server/app-update/vps-node-versions");
    }
  }
  return $receipt;
}
function vnPackageMount(): array
{
  // Mutable addon files stay on NFS; immutable packages are verified replicas
  // hydrated from Mongo into a cache owned by this node.
  $cache = vnRoot() . "/packages";
  if (is_link($cache)) {
    vfError("invalid_package_cache");
  }
  vfDir($cache, 0755);
  vfExec(["chown", "1000:1000", $cache]);
  return ["--mount", "type=bind,src=" . $cache . ",dst=/app/addon-data/packages"];
}
function vnDeploy(array $input): array
{
  $root = vnRoot();
  $id = vnConfig()["nodeId"];
  $desired = vfRead($root . "/desired.json");
  $artifact = vfRead($root . "/artifact.json");
  $sha = vfSha($artifact["sha"] ?? null);
  if (($desired["sha"] ?? "") !== $sha) {
    vfError("desired_artifact_mismatch");
  }
  $image = vfImage($artifact["image"]);
  $name = VF_FLEET . "-" . $id;
  $desired["privateReadiness"] = vfPrivateReadiness(vfImageInfo($image)["config"]);
  $current = vfTry(fn() => json_decode(vfExec(["docker", "inspect", $name]), true)[0]);
  if ($current["state"] === "available") {
    $labels = $current["data"]["Config"]["Labels"] ?? [];
    if (($labels[VF_LABEL . "node"] ?? "") !== $id) {
      vfError("container_not_owned");
    }
    $live = vfTry(fn() => vnReady($desired, $sha));
    if (($current["data"]["Image"] ?? "") === $image && $live["state"] === "available") {
      return ["deployed" => true, "sha" => $sha, "recovered" => true];
    }
    if (($current["data"]["Config"]["Env"] ?? []) && !is_file($root . "/previous.json")) {
      vfWrite($root . "/previous.json", vfRead($root . "/release.json"));
    }
    vnStopApp();
    vfExec(["docker", "stop", "--time", "30", $name], 40);
    vfExec(["docker", "rm", $name]);
  }
  $verified = vnMountCheck();
  $args = [
    "docker",
    "create",
    "--pull=never",
    "--name",
    $name,
    "--label",
    VF_LABEL . "managed=true",
    "--label",
    VF_LABEL . "node=" . $id,
    "--label",
    VF_LABEL . "operation=" . vfId($input["operation"]),
    "--restart",
    "no",
    "--init",
    "--network",
    "host",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit=256",
    "--memory",
    (string) $desired["memoryBytes"],
    "--cpus",
    (string) $desired["cpus"],
    "--log-opt",
    "max-size=10m",
    "--log-opt",
    "max-file=3",
    "--env-file",
    $root . "/runtime.env",
  ];
  if (is_file("/sys/fs/selinux/enforce") && trim((string) file_get_contents("/sys/fs/selinux/enforce")) === "1") {
    $args[] = "--security-opt=label=disable";
  }
  foreach (vfRead($root . "/mounts.json") as $mount) {
    $destination = $mount["destination"];
    if ($destination === "probe") {
      continue;
    }
    if (
      !in_array(
        $destination,
        [
          "/app/public/uploads",
          "/app/public/uploads/site",
          "/app/public/uploads/avatars",
          "/app/public/custom",
          "/app/addon-data",
          "/app/backups",
          "/app/locales/runtime",
          "/app/nginx-error-pages",
        ],
        true,
      )
    ) {
      vfError("invalid_mount_destination");
    }
    $args[] = "--mount";
    $args[] = "type=bind,src=" . $mount["path"] . ",dst=" . $destination;
  }
  array_push($args, ...vnPackageMount());
  array_push($args, $image, "node", "--require=/app/instrumentation.js", "server.js");
  vfExec($args, 60);
  vfWrite(
    $root . "/release.json",
    array_merge($desired, $artifact, ["container" => $name, "deployedAt" => gmdate("c")]),
  );
  vnAppUnit();
  return ["deployed" => true, "sha" => $sha, "port" => $desired["port"]];
}
function vnDrain(): array
{
  $id = vnConfig()["nodeId"];
  $name = VF_FLEET . "-" . $id;
  $record = vfRead(vnRoot() . "/release.json");
  if (!$record) {
    return ["drained" => true, "notRunning" => true];
  }
  $found = vfTry(fn() => json_decode(vfExec(["docker", "inspect", $name]), true)[0]);
  if ($found["state"] !== "available") {
    return ["drained" => true, "notRunning" => true];
  }
  $info = $found["data"];
  if (($info["Config"]["Labels"][VF_LABEL . "node"] ?? "") !== $id) {
    vfError("container_not_owned");
  }
  if (empty($info["State"]["Running"])) {
    return ["drained" => true, "notRunning" => true];
  }
  vfExec(["docker", "kill", "--signal=SIGUSR2", $name]);
  $deadline = microtime(true) + 120;
  do {
    $report = vfDrainReport($name);
    if (
      !empty($report["complete"]) &&
      ($report["sha"] ?? "") === ($record["sha"] ?? "") &&
      ($report["at"] ?? 0) > 1000 * (time() - 5)
    ) {
      return ["drained" => true, "counts" => $report["counts"], "at" => gmdate("c")];
    }
    usleep(500000);
  } while (microtime(true) < $deadline);
  vfError("drain_timeout");
}

function vnVerify(array $input): array
{
  $release = vfRead(vnRoot() . "/release.json");
  $sha = vfSha($input["sha"] ?? null);
  vnReady($release, $sha);
  $mounts = vfRead(vnRoot() . "/mounts.json");
  if (count($mounts) < 7) {
    vfError("shared_mounts_incomplete");
  }
  foreach ($mounts as $mount) {
    $source = vfExec(["findmnt", "--noheadings", "--output", "SOURCE", "--target", $mount["path"]]);
    if ($source !== $mount["source"]) {
      vfError("shared_mount_not_verified");
    }
  }
  $probe = $mounts["probe"]["path"] ?? "";
  if ($probe === "" || !is_dir($probe)) {
    vfError("storage_probe_unavailable");
  }

  $name = $probe . "/" . vfId($input["operation"]) . ".json";
  $proof = vfRead($name);
  $nonce = $input["storageNonce"] ?? null;
  if (!is_string($nonce) || !preg_match('/^[a-f0-9]{64}$/D', $nonce) || ($proof["nonce"] ?? "") !== $nonce) {
    vfError("storage_cross_host_probe_failed");
  }
  $echo = bin2hex(random_bytes(32));
  $dependencies = vfDependencyProbe(VF_FLEET . "-" . vnConfig()["nodeId"], [
    "action" => "verify",
    "operation" => vfId($input["operation"]),
    "nonce" => $nonce,
    "echo" => $echo,
  ]);
  vfWrite($name, ["nonce" => $nonce, "echo" => $echo], 0666);
  return [
    "sharedStateVerified" => true,
    "storageNonce" => $echo,
    "dependencies" => $dependencies,
    "mountsVerified" => count($mounts),
    "checkedAt" => gmdate("c"),
  ];
}

function vnConfirm(): array
{
  $root = vnRoot();
  @unlink($root . "/previous.json");
  @unlink($root . "/previous.env");
  return ["confirmed" => true];
}
function vnRollback(array $input): array
{
  $root = vnRoot();
  $old = vfRead($root . "/previous.json");
  if (!$old || !is_file($root . "/previous.env")) {
    vfError("rollback_checkpoint_missing");
  }
  $image = vfImage($old["image"]);
  vnMountCheck();
  // Read the migration manifest out of the immutable old image, and evaluate against live schema.
  $script =
    'const fs=require("fs"),crypto=require("crypto");console.log(fs.readdirSync("migrations").filter(x=>/^\\d{8}[_-].+\\.js$/.test(x)).sort().map(x=>x.replace(/\\.js$/,"")+" "+crypto.createHash("sha256").update(fs.readFileSync("migrations/"+x)).digest("hex")).join("\n"))';
  $manifest = vfExec([
    "docker",
    "run",
    "--rm",
    "--pull=never",
    "--network",
    "none",
    "--entrypoint",
    "node",
    $image,
    "-e",
    $script,
  ]);
  vfFile($root . "/rollback-migrations.txt", $manifest . "\n", 0644);
  vfExec(
    [
      "docker",
      "run",
      "--rm",
      "--pull=never",
      "--network",
      "host",
      "--env-file",
      $root . "/previous.env",
      "--mount",
      "type=bind,src=" . $root . "/rollback-migrations.txt,dst=/tmp/manifest,readonly",
      "--entrypoint",
      "node",
      $image,
      "scripts/check-migration-rollback.js",
      "/tmp/manifest",
    ],
    30,
  );
  vnDrain();
  vnStopApp();
  vfTry(fn() => vfExec(["docker", "rm", VF_FLEET . "-" . vnConfig()["nodeId"]]));
  copy($root . "/previous.env", $root . "/runtime.env");
  vfWrite($root . "/desired.json", $old);
  vfWrite($root . "/artifact.json", $old);
  $result = vnDeploy($input);
  $restored = vfRead($root . "/release.json");
  $deadline = time() + 90;
  do {
    $ready = vfTry(fn() => vnReady($restored));
    if ($ready["state"] === "available") {
      return ["rolledBack" => true, "release" => $restored];
    }
    usleep(500000);
  } while (time() < $deadline);
  vfError("rollback_not_ready");
}

function vnLocalStorageGuard(): void
{
  $root = vnRoot();
  $mountinfo = file_get_contents(defined("VF_NODE_MOUNTINFO_FILE") ? VF_NODE_MOUNTINFO_FILE : "/proc/self/mountinfo");
  if ($mountinfo === false || trim($mountinfo) === "") {
    vfError("storage_mount_inventory_unavailable");
  }
  foreach (explode("\n", $mountinfo) as $row) {
    $fields = explode(" ", $row);
    $path = preg_replace_callback("/\\\\([0-7]{3})/", fn($m) => chr(octdec($m[1])), $fields[4] ?? "");
    if ($path === $root || strpos($path, $root . "/") === 0) {
      vfError("unrecorded_storage_mount");
    }
  }
  $shared = $root . "/shared";
  if (is_link($shared)) {
    vfError("unique_data_requires_backup");
  }
  if (!is_dir($shared)) {
    return;
  }
  foreach (new FilesystemIterator($shared, FilesystemIterator::SKIP_DOTS) as $entry) {
    if (
      $entry->isLink() ||
      !$entry->isDir() ||
      (new FilesystemIterator($entry->getPathname(), FilesystemIterator::SKIP_DOTS))->valid()
    ) {
      vfError("unique_data_requires_backup");
    }
  }
}
function vnCleanupNetwork(): array
{
  $id = vnConfig()["nodeId"];
  $unit = "/etc/systemd/system/" . VF_FLEET . "-link-" . $id . ".service";
  // Restarting the tunnel stops dependent mount units. Prevent the app's
  // restart policy from racing cleanup and requesting those mounts again.
  vnStopApp();
  // A failed enrollment may have created a link but never mounted any storage.
  // No shared filesystem is needed to inspect and remove that empty installation.
  if (!vfRead(vnRoot() . "/mounts.json")) {
    vnLocalStorageGuard();
    return ["notConfigured" => true, "mounts" => []];
  }
  if (!is_file($unit)) {
    return ["notConfigured" => true];
  }
  $body = (string) file_get_contents($unit);
  $next = preg_replace('/ -L 127\.0\.0\.1:(47017|47379):127\.0\.0\.1:\1/', "", $body);
  if ($next !== $body) {
    vfService(VF_FLEET . "-link-" . $id, $next);
  }
  $deadline = microtime(true) + 15;
  $ready = false;
  do {
    $socket = @fsockopen("127.0.0.1", 47049, $errno, $message, 0.3);
    if (is_resource($socket)) {
      fclose($socket);
      $ready = true;
      break;
    }
    usleep(200000);
  } while (microtime(true) < $deadline);
  if (!$ready) {
    vfError("cleanup_storage_tunnel_not_ready");
  }
  foreach (vfRead(vnRoot() . "/mounts.json") as $mount) {
    if (strpos($mount["path"], vnRoot() . "/shared/") !== 0 || is_link($mount["path"])) {
      vfError("unowned_mount");
    }
    $present = vfTry(fn() => vfExec(["mountpoint", "--quiet", $mount["path"]]));
    if ($present["state"] !== "available") {
      vfExec(
        [
          "mount",
          "-t",
          "nfs4",
          "-o",
          "vers=4.1,port=47049,proto=tcp,hard,timeo=30,retrans=2",
          $mount["source"],
          $mount["path"],
        ],
        45,
      );
    }
  }
  return ["restrictedToStorage" => true];
}
function vnCleanup(array $input): array
{
  $c = vnConfig();
  $id = $c["nodeId"];
  $root = vnRoot();
  if (($input["machineId"] ?? "") !== vfMachine()) {
    vfError("host_identity_changed");
  }
  if (empty($input["routingRemoved"]) || empty($input["sharedDataVerified"])) {
    vfError("decommission_prerequisites_required");
  }
  vnReleaseCapacity();
  $load = vfRead($root . "/image-load.json");
  if ($load) {
    $tag = VF_FLEET . ":" . vfSha($load["sha"] ?? null);
    $loaded = vfTry(fn() => vfImageInfo(vfExec(["docker", "image", "inspect", $tag, "--format", "{{.Id}}"])));
    if ($loaded["state"] === "available") {
      if (
        $loaded["data"]["layers"] !== ($load["layers"] ?? "") ||
        $loaded["data"]["configDigest"] !== ($load["configDigest"] ?? "")
      ) {
        vfError("artifact_content_mismatch");
      }
      vfExec(["docker", "image", "rm", $tag]);
    }
  }
  $proof = vfRead($root . "/cleanup-proof.json");
  if (($proof["operation"] ?? "") !== $input["operation"]) {
    vnDataProof();
    vfWrite($root . "/cleanup-proof.json", ["operation" => $input["operation"], "at" => gmdate("c")]);
  }
  vnStopApp();
  $containers = trim(vfExec(["docker", "ps", "-aq", "--filter", "label=" . VF_LABEL . "node=" . $id]));
  foreach (preg_split("/\s+/", $containers, -1, PREG_SPLIT_NO_EMPTY) as $container) {
    vfExec(["docker", "stop", "--time", "20", $container], 30);
    vfExec(["docker", "rm", $container]);
  }
  foreach (array_reverse(vfRead($root . "/mounts.json")) as $mount) {
    if (strpos($mount["path"], $root . "/shared/") !== 0) {
      vfError("unowned_mount");
    }
    $mounted = vfTry(fn() => vfExec(["mountpoint", "--quiet", $mount["path"]]));
    if ($mounted["state"] === "available") {
      vfExec(["umount", "--", $mount["path"]], 30);
    }
  }
  foreach (vfRead($root . "/mounts.json") as $mount) {
    if (is_dir($mount["path"]) && count(scandir($mount["path"])) > 2) {
      vfError("unique_data_requires_backup");
    }
  }
  vnLocalStorageGuard();
  $file = "/etc/fstab";
  $text = (string) file_get_contents($file);
  $text = preg_replace(
    '/\n# BEGIN ' . VF_FLEET . '-' .
      preg_quote($id, "/") .
      '\n[\s\S]*?# END ' . VF_FLEET . '-' .
      preg_quote($id, "/") .
      '\n/',
    "\n",
    $text,
  );
  vfFile($file, $text, 0644);
  vfTry(fn() => vfExec(["systemctl", "disable", "--now", VF_FLEET . "-app-" . $id . ".service"]));
  @unlink("/etc/systemd/system/" . VF_FLEET . "-app-" . $id . ".service");
  if (is_file("/etc/systemd/system/" . VF_FLEET . "-link-" . $id . ".service")) {
    vfExec(["systemctl", "disable", "--now", VF_FLEET . "-link-" . $id . ".service"]);
  }
  @unlink("/etc/systemd/system/" . VF_FLEET . "-link-" . $id . ".service");
  vfExec(["systemctl", "daemon-reload"]);
  $user = vfUser($id);
  $account = vfTry(fn() => vfExec(["getent", "passwd", $user]));
  $home = explode(":", $account["data"] ?? "")[5] ?? "";
  if ($home !== "") {
    vfAuthKey($home . "/.ssh/authorized_keys", VF_FLEET . "-http-" . $id, "");
  }
  $tags = preg_split(
    "/\R/",
    vfExec(["docker", "image", "ls", "--format", "{{.Repository}}:{{.Tag}}", VF_FLEET . "-node-" . $id]),
    -1,
    PREG_SPLIT_NO_EMPTY,
  );
  foreach ($tags as $tag) {
    if (!preg_match("/^" . VF_FLEET . "-node-" . preg_quote($id, "/") . ':[a-f0-9]{40}$/D', $tag)) {
      vfError("unowned_image_tag");
    }
    vfExec(["docker", "image", "rm", $tag]);
  }
  vfWrite($root . "/removed.json", [
    "id" => $id,
    "machineId" => vfMachine(),
    "at" => gmdate("c"),
    "sharedVolumesDeleted" => false,
  ]);
  return ["cleaned" => true, "remaining" => "control_key_until_revoke", "sharedDataDeleted" => false];
}
function vnRevoke(array $input): array
{
  $id = vnConfig()["nodeId"];
  $root = vnRoot();
  if (!is_file($root . "/removed.json")) {
    vfError("cleanup_not_complete");
  }
  vnLocalStorageGuard();
  $user = vfUser($id);
  vfRemoveForwardUser($id, "http");
  $receipt = [
    "removed" => true,
    "nodeId" => $id,
    "machineId" => vfMachine(),
    "at" => gmdate("c"),
    "sharedDataDeleted" => false,
  ];
  vfDir("/var/lib/" . VF_FLEET . "/receipts");
  vfWrite("/var/lib/" . VF_FLEET . "/receipts/" . $id . ".json", $receipt);
  vfExec(["rm", "-rf", "--", $root]);
  @unlink("/www/server/app-update/vps-node.json");
  vfAuthKey("/root/.ssh/authorized_keys", VF_FLEET . "-control-" . $id, "");
  return ["removed" => true, "nodeId" => $id];
}
function vnMain(): void
{
  if (($GLOBALS["argv"][1] ?? "") === "--receipt") {
    echo json_encode(vnReceipt($GLOBALS["argv"][2] ?? "", trim((string) getenv("SSH_ORIGINAL_COMMAND")))) . "\n";
    return;
  }
  if (!getenv("SSH_ORIGINAL_COMMAND") && ($GLOBALS["argv"][1] ?? "") === "--mount-check") {
    echo json_encode(vnMountCheck()) . "\n";
    return;
  }
  $command = trim((string) (getenv("SSH_ORIGINAL_COMMAND") ?: implode(" ", array_slice($GLOBALS["argv"], 1))));
  if ($command === "enroll" && !getenv("SSH_ORIGINAL_COMMAND")) {
    $input = json_decode((string) file_get_contents("php://stdin"), true);
    echo json_encode(vnEnroll($input ?: [])) . "\n";
    return;
  }
  if (!preg_match('/^(?:ismd5|quangit)-fleet ([a-z-]{3,32})(?: ([a-f0-9]{24}) ([0-9]{1,15}))?$/D', $command, $match)) {
    vfError("command_not_allowed");
  }
  $action = $match[1];
  if ($action === "image-load") {
    $input = ["operation" => vfId($match[2] ?? null), "fence" => (int) ($match[3] ?? 0)];
    vfLocked(vnRoot() . "/operation.lock", function () use ($input) {
      vfFence(vnRoot() . "/fence.json", $input);
      $reservation = vfRead(vnRoot() . "/capacity.json");
      if (($reservation["operation"] ?? "") !== $input["operation"] || ($reservation["expiresAt"] ?? 0) < time()) {
        vfError("artifact_reservation_required");
      }
      vfWrite(vnRoot() . "/image-load.json", $reservation);
      $p = proc_open(
        ["timeout", "900", "docker", "image", "load"],
        [0 => STDIN, 1 => ["file", "/dev/null", "a"], 2 => ["file", "/dev/null", "a"]],
        $pipes,
      );
      if (!is_resource($p) || proc_close($p) !== 0) {
        vfError("image_load_failed");
      }
      vnArtifact(array_merge($input, array_intersect_key($reservation, array_flip(["sha", "layers", "configDigest"]))));
    });
    echo json_encode(["loaded" => true]) . "\n";
    return;
  }
  $raw = file_get_contents("php://stdin", false, null, 0, 196609);
  if (strlen((string) $raw) > 196608) {
    vfError("input_budget");
  }
  $input = json_decode((string) $raw, true);
  if (!is_array($input)) {
    vfError("invalid_input");
  }
  if (in_array($action, ['nginx-snapshot', 'nginx-config', 'nginx-sources', 'nginx-logs', 'nginx-receipt'], true)) {
    vnSnapshot();
    $result = aoNginx($action, $input);
    $result['fleetNodeId'] = vnConfig()['nodeId'];
    $result['identity'] = vfMachine();
    foreach ($result['instances'] ?? [] as $index => $instance) {
      $result['instances'][$index]['capabilities']['service'] = false;
      $result['instances'][$index]['capabilities']['write'] = false;
      $result['instances'][$index]['capabilities']['install'] = false;
      $result['instances'][$index]['reason'] = 'use_existing_controller';
    }
  } elseif ($action === "snapshot") {
    $result = vnSnapshot();
  } elseif ($action === "inspect") {
    $result = vnStatus();
    if (($input["dockerView"] ?? false) === true) {
      $result["dockerView"] = vfTry(function () {
        $raw = vfExec(["docker", "ps", "-a", "--no-trunc", "--last", "101", "--format", "{{.ID}}|{{.Names}}|{{.State}}"], 6, "", 65536);
        $lines = $raw === "" ? [] : explode("\n", $raw);
        $items = [];
        foreach (array_slice($lines, 0, 100) as $line) {
          if (!preg_match('/^([a-f0-9]{64})[|]([a-zA-Z0-9][a-zA-Z0-9_.-]{0,199})[|](created|restarting|running|removing|paused|exited|dead)$/D', $line, $matches)) {
            vfError("invalid_docker_inventory");
          }
          $items[] = array_slice($matches, 1);
        }
        return ["limited" => count($lines) > 100, "items" => $items];
      });
    }
  } else {
    $result = vfLocked(vnRoot() . "/operation.lock", function () use ($action, $input) {
      vfFence(vnRoot() . "/fence.json", $input);
      switch ($action) {
        case "capacity":
          return vnCapacity($input);
        case "capacity-release":
          return vnReleaseCapacity();
        case "network":
          return vnNetwork($input);
        case "cleanup-network":
          return vnCleanupNetwork();
        case "configure":
          return vnConfigure($input);
        case "artifact":
          return vnArtifact($input);
        case "helper-update":
          return vnHelperUpdate($input);
        case "deploy":
          return vnDeploy($input);
        case "drain":
          return vnDrain();
        case "verify":
          return vnVerify($input);
        case "storage-proof":
          return vnDataProof();
        case "receipt-key":
          return vnReceiptKey($input);
        case "rollback":
          return vnRollback($input);
        case "confirm":
          return vnConfirm();
        case "cleanup":
          return vnCleanup($input);
        case "revoke":
          return vnRevoke($input);
        default:
          vfError("action_not_allowed");
      }
    });
  }
  echo json_encode($result, JSON_UNESCAPED_SLASHES) . "\n";
}
if (realpath((string) ($_SERVER["SCRIPT_FILENAME"] ?? "")) === __FILE__) {
  try {
    vnMain();
  } catch (Throwable $e) {
    echo json_encode([
      "error" => ["code" => substr($e->getMessage(), 0, 120), "detail" => isset($e->detail) ? $e->detail : ""],
    ]) . "\n";
    exit(1);
  }
}
