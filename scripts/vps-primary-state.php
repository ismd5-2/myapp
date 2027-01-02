<?php
declare(strict_types=1);
require_once __DIR__ . "/vps-host-common.php";
function vpOptions(): array
{
  $overrides = vfRead(
    defined("VF_PRIMARY_CONFIG_FILE") ? VF_PRIMARY_CONFIG_FILE : "/www/server/app-update/vps-primary.json",
  );
  return array_merge(
    [
      "root" => "/var/lib/" . VF_FLEET . "/primary",
      "container" => "quangitpro-app-1",
      "repository" => "/www/wwwroot/quangit.pro",
      "environment" => "production",
      "proxyPort" => 31080,
      "nginx" => is_executable("/usr/sbin/nginx") ? "/usr/sbin/nginx" : "/usr/bin/nginx",
      "agent" => __DIR__ . "/vps-primary-agent.php",
      "sshPort" => 22,
    ],
    $overrides,
  );
}
function vpRoot(): string
{
  $root = vpOptions()["root"];
  if (!is_string($root) || $root[0] !== "/" || strpos($root, "..") !== false) {
    vfError("invalid_state_root");
  }
  vfDir($root);
  return $root;
}
function vpProfile(): array
{
  return vfRead(vpRoot() . "/profile.json");
}
function vpApp(): array
{
  return json_decode(vfExec(["docker", "inspect", vpOptions()["container"]]), true)[0] ?? [];
}
function vpRuntime(): array
{
  $app = vpApp();
  $image = vfImageInfo($app["Image"]);
  $env = [];
  foreach ($app["Config"]["Env"] ?? [] as $line) {
    $parts = explode("=", $line, 2);
    $env[$parts[0]] = $parts[1] ?? "";
  }
  return [
    "app" => $app,
    "release" => [
      "sha" => vfSha($env["RELEASE_SHA"] ?? null),
      "version" => vfExec([
        "docker",
        "exec",
        vpOptions()["container"],
        "node",
        "-p",
        'require("./package.json").version',
      ]),
      "image" => $image["id"],
      "layers" => $image["layers"],
      "configDigest" => $image["configDigest"],
      "architecture" => $image["architecture"],
      "sizeBytes" => $image["sizeBytes"],
    ],
    "environment" => $env,
  ];
}
function vpEditorRuntimeMatches(array $runtime, array $binding): bool
{
  return ($runtime["release"]["sha"] ?? null) === ($binding["sha"] ?? "")
    && ($runtime["app"]["Image"] ?? null) === ($binding["image"] ?? "")
    && ($runtime["environment"]["SOURCE_EDITOR_BASE_SHA"] ?? null) === ($binding["base"] ?? "")
    && ($runtime["environment"]["SOURCE_EDITOR_DIGEST"] ?? null) === ($binding["digest"] ?? "");
}
function vpEditorBinding(array $runtime, array $journal): array
{
  if (($journal["state"] ?? "") === "transitioning") {
    $editor = $journal["editor"] ?? [];
    $sha = $journal["sha"] ?? "";
    $image = $journal["image"] ?? "";
  } elseif (($journal["state"] ?? "") === "recovery_required") {
    $editor = $journal["previous_editor"] ?? [];
    $sha = $journal["old_runtime_sha"] ?? "";
    $image = $journal["old_images"]["app"] ?? "";
  } else {
    vfError("editor_local_release_invalid");
  }
  $base = $editor["base"] ?? "";
  $digest = $editor["digest"] ?? "";
  if (!is_string($sha) || !is_string($base) || !is_string($digest) || !is_string($image)
      || !preg_match('/^[a-f0-9]{40}$/D', $sha) || !preg_match('/^[a-f0-9]{40}$/D', $base)
      || !preg_match('/^[a-f0-9]{64}$/D', $digest) || !preg_match('/^sha256:[a-f0-9]{64}$/D', $image)
      || ($editor["sha"] ?? "") !== $sha || ($journal["old_sha"] ?? "") !== $base) {
    vfError("editor_local_release_invalid");
  }
  $binding = ["sha" => $sha, "base" => $base, "digest" => $digest, "image" => $image];
  if (!vpEditorRuntimeMatches($runtime, $binding)) {
    vfError("editor_local_release_invalid");
  }
  return $binding;
}
function vpEditorRelease(array $runtime): array
{
  $path = defined("VF_PRIMARY_EDITOR_JOURNAL")
    ? VF_PRIMARY_EDITOR_JOURNAL : "/var/lib/quangit-release/aws-source/state.json";
  $info = @lstat($path);
  if (!$info || $info["uid"] !== 0 || ($info["mode"] & 0170077) !== 0100000) {
    vfError("editor_local_release_invalid");
  }
  $binding = vpEditorBinding($runtime, vfRead($path));
  if (vfExec(["git", "-C", vpOptions()["repository"], "rev-parse", "HEAD"]) !== $binding["base"]) {
    vfError("editor_local_release_invalid");
  }
  return $binding;
}
function vpHttpPort(array $runtime): int
{
  $port = (int) ($runtime["environment"]["PORT"] ?? 3000);
  $mapping = $runtime["app"]["NetworkSettings"]["Ports"][$port . "/tcp"] ?? [];
  return vfPort((int) ($mapping[0]["HostPort"] ?? $port));
}
function vpVerified(string $sha): void
{
  if (vpOptions()["environment"] === "production") {
    require_once __DIR__ . "/verify-release-ci.php";
    $ci = releaseCiStatus($sha);
    if (empty($ci["verified"])) {
      $reason = $ci["reason"] ?? "";
      vfError(in_array($reason, [
        "main_sha_changed", "github_ci_unavailable", "ci_not_passed", "github_app_permissions_missing",
        "public_recovery_source_ci_unverified", "public_recovery_deploy_unverified",
        "public_source_run_unverified", "public_source_context_rejected", "source_approval_required",
      ], true) ? $reason : "exact_release_ci_required");
    }
  }
}
function vpCheckpoint(): array
{
  if (vpOptions()["environment"] !== "production") {
    return ["scope" => "isolated_fixture", "productionBackup" => false];
  }
  $code =
    '(async()=>{const m=require("mongoose");await m.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:10000});await require("./services/config").load();const b=await require("./services/backup").create({pruneAfter:false,reason:"before-managed-fleet"});console.log(JSON.stringify({id:b.id,createdAt:b.createdAt}));await m.disconnect();process.exit(0)})().catch(()=>process.exit(1));';
  $result = json_decode(vfExec(["docker", "exec", "-i", vpOptions()["container"], "node", "-"], 240, $code), true);
  if (empty($result["id"])) {
    vfError("checkpoint_required");
  }
  return $result;
}
function vpStorageLayout(array $runtime): array
{
  $script = <<<'NODE'
  (async()=>{const m=require('mongoose');await m.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:5000});const C=require('./models/Config');const p=await C.findOne({key:'storage_active_target'}).lean();const d=await C.findOne({key:'storage_driver'}).lean();console.log(JSON.stringify({root:require('path').resolve(process.env.STORAGE_ROOT||'/app/public/uploads'),driver:p?.value?.driver||d?.value||'local',generation:Boolean(p?.value?.localGeneration)}));await m.disconnect();process.exit(0)})().catch(()=>process.exit(1));
  NODE;
  $layout = json_decode(vfExec(["docker", "exec", "-i", vpOptions()["container"], "node", "-"], 15, $script), true);
  $fullRoot = array_filter(
    $runtime["app"]["Mounts"] ?? [],
    fn($mount) => ($mount["Destination"] ?? "") === "/app/public/uploads",
  );
  if (
    !$layout ||
    ($layout["root"] ?? "") !== "/app/public/uploads" ||
    (($layout["driver"] ?? "") === "local" && !empty($layout["generation"]) && !$fullRoot)
  ) {
    vfError("shared_storage_profile_unsupported");
  }
  return $layout;
}
function vpPrivatePorts(array $app): array
{
  $ports = ["mongo" => 47017, "redis" => 47379, "storage" => 47049];
  // Dedicated loopback forward containers reach existing services on their current Docker network.
  $network = array_keys($app["NetworkSettings"]["Networks"] ?? [])[0] ?? "";
  if (!preg_match('/^[a-zA-Z0-9_.-]+$/D', $network)) {
    vfError("primary_network_unavailable");
  }
  $hostNetwork = $network === "host";
  foreach (["mongo" => "MONGO_URI", "redis" => "REDIS_URL"] as $name => $key) {
    $raw = [];
    foreach ($app["Config"]["Env"] ?? [] as $line) {
      $pair = explode("=", $line, 2);
      $raw[$pair[0]] = $pair[1] ?? "";
    }
    $url = parse_url($raw[$key] ?? "");
    $host = $url["host"] ?? "";
    $port = (int) ($url["port"] ?? ($name === "mongo" ? 27017 : 6379));
    if (!preg_match('/^[a-zA-Z0-9_.-]+$/D', $host) || $port < 1 || $port > 65535) {
      vfError("shared_endpoint_profile_unsupported");
    }
    $container = VF_FLEET . "-" . $name . "-bridge";
    $exists = vfTry(fn() => json_decode(vfExec(["docker", "inspect", $container]), true)[0]);
    if ($exists["state"] === "available") {
      if (($exists["data"]["Config"]["Labels"][VF_LABEL . "service"] ?? "") !== $name) {
        vfError("unowned_bridge_container");
      }
    } else {
      // Reuse the verified ISMD5 image and built-in Node TCP forwarding; no extra image/secret is needed.
      $script =
        'const net=require("net");net.createServer(c=>{const r=net.connect(' .
        $port .
        "," .
        json_encode($host) .
        ');c.pipe(r);r.pipe(c);c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());c.on("close",()=>r.destroy());r.on("close",()=>c.destroy());}).listen(' .
        ($hostNetwork ? $ports[$name] : 4000) .
        "," .
        json_encode($hostNetwork ? "127.0.0.1" : "0.0.0.0") .
        ");";
      $arguments = [
        "docker",
        "run",
        "-d",
        "--name",
        $container,
        "--label",
        VF_LABEL . "service=" . $name,
        "--restart",
        "unless-stopped",
        "--read-only",
        "--network",
        $network,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--memory=64m",
        "--pids-limit=32",
        "--entrypoint",
        "node",
        $app["Image"],
        "-e",
        $script,
      ];
      if (!$hostNetwork) {
        array_splice($arguments, array_search("--entrypoint", $arguments, true), 0, [
          "--publish",
          "127.0.0.1:" . $ports[$name] . ":4000",
        ]);
      }
      vfExec($arguments);
    }
  }
  return $ports;
}
function vpStorageConfig(array $resources): string
{
  ksort($resources);
  $config =
    "NFS_CORE_PARAM { Protocols = 4; NFS_Port = 47049; Bind_Addr = 127.0.0.1; Enable_NLM = false; Enable_RQUOTA = false; fsid_device = true; }\nNFSv4 { Delegations = false; }\n";
  $exportIds = [
    "site" => 11,
    "avatars" => 12,
    "custom" => 13,
    "addons" => 14,
    "backups" => 15,
    "locales" => 16,
    "error-pages" => 17,
    "probe" => 18,
    "media" => 19,
  ];
  foreach ($resources as $name => $resource) {
    $config .=
      "EXPORT { Export_Id = " .
      $exportIds[$name] .
      "; Path = /exports/" .
      $name .
      "; Pseudo = " .
      $resource["pseudo"] .
      "; Access_Type = RW; Squash = All_Squash; Anonymous_uid = 1000; Anonymous_gid = 1000; Protocols = 4; Transports = TCP; SecType = sys; FSAL { Name = VFS; } CLIENT { Clients = 127.0.0.1; Access_Type = RW; } }" .
      "\n";
  }
  return $config;
}
function vpStorageCapabilities(): array
{
  // Ganesha needs FOWNER to create/chmod squashed UID1000 files.
  // Keep the service unprivileged and grant no unrelated capabilities.
  return ["--cap-drop=ALL", "--cap-add=DAC_READ_SEARCH", "--cap-add=FOWNER", "--cap-add=SETUID", "--cap-add=SETGID"];
}
function vpStorage(array $app, string $cluster): array
{
  $destinations = [
    "/app/public/uploads" => "media",
    "/app/public/uploads/site" => "site",
    "/app/public/uploads/avatars" => "avatars",
    "/app/public/custom" => "custom",
    "/app/addon-data" => "addons",
    "/app/backups" => "backups",
    "/app/locales/runtime" => "locales",
    "/app/nginx-error-pages" => "error-pages",
  ];
  $resources = [];
  foreach ($app["Mounts"] ?? [] as $mount) {
    if (isset($destinations[$mount["Destination"]])) {
      $source = $mount["Source"];
      if (!is_dir($source) || is_link($source) || strpos($source, "\n") !== false) {
        vfError("shared_source_unavailable");
      }
      $name = $destinations[$mount["Destination"]];
      $resources[$name] = [
        "source" => $source,
        "destination" => $mount["Destination"],
        "pseudo" => "/" . VF_BRAND . "/" . $cluster . "/" . $name,
      ];
    }
  }
  foreach (["site", "avatars", "custom", "addons", "backups", "locales"] as $name) {
    if (!isset($resources[$name])) {
      vfError("shared_resource_missing_" . $name);
    }
  }
  $root = vpRoot();
  vfDir($root . "/probe", 0755);
  vfExec(["chown", "1000:1000", $root . "/probe"]);
  $resources["probe"] = [
    "source" => $root . "/probe",
    "destination" => "probe",
    "pseudo" => "/" . VF_BRAND . "/" . $cluster . "/probe",
  ];
  ksort($resources);
  $tag = VF_FLEET . "-storage:" . substr(hash_file("sha256", __DIR__ . "/fleet-storage.Dockerfile"), 0, 16);
  $found = vfTry(fn() => vfExec(["docker", "image", "inspect", $tag, "--format", "{{.Id}}"]));
  if ($found["state"] !== "available") {
    $context = $root . "/storage-build";
    vfDir($context);
    copy(__DIR__ . "/fleet-storage.Dockerfile", $context . "/Dockerfile");
    vfExec(["docker", "build", "--tag", $tag, $context], 600, "", 2097152);
  }
  $image = vfExec(["docker", "image", "inspect", $tag, "--format", "{{.Id}}"]);
  vfImage($image);
  $config = vpStorageConfig($resources);
  // A file bind mount keeps the old inode after an atomic replacement. Recreate the
  // owned service when its complete export contract changes, and leave identical
  // files alone so normal prepare/retry does not interrupt live mounts.
  $contract = hash("sha256", $config . json_encode($resources) . $image . json_encode(vpStorageCapabilities()) . ":credentials-v1");
  if (!is_file($root . "/ganesha.conf") || file_get_contents($root . "/ganesha.conf") !== $config) {
    vfFile($root . "/ganesha.conf", $config);
  }
  vfDir($root . "/ganesha-state", 0755);
  $existing = vfTry(fn() => json_decode(vfExec(["docker", "inspect", VF_FLEET . "-storage"]), true)[0]);
  if (
    $existing["state"] === "available" &&
    ($existing["data"]["Config"]["Labels"][VF_LABEL . "service"] ?? "") !== "storage"
  ) {
    vfError("unowned_storage_container");
  }
  if (
    $existing["state"] === "available" &&
    (($existing["data"]["Image"] ?? "") !== $image ||
      ($existing["data"]["Config"]["Labels"][VF_LABEL . "contract"] ?? "") !== $contract ||
      ($existing["data"]["State"]["Status"] ?? "") !== "running")
  ) {
    vfExec(["docker", "stop", "--time", "10", VF_FLEET . "-storage"], 20);
    vfExec(["docker", "rm", VF_FLEET . "-storage"]);
    $existing = ["state" => "unavailable"];
  }
  if ($existing["state"] !== "available") {
    $args = [
      "docker",
      "run",
      "-d",
      "--name",
      VF_FLEET . "-storage",
      "--label",
      VF_LABEL . "service=storage",
      "--label",
      VF_LABEL . "contract=" . $contract,
      "--restart",
      "unless-stopped",
      "--network",
      "host",
      ...vpStorageCapabilities(),
      "--security-opt=no-new-privileges",
      "--security-opt=seccomp=unconfined",
      "--memory=192m",
      "--pids-limit=128",
      "--log-opt",
      "max-size=10m",
      "--log-opt",
      "max-file=3",
      "--mount",
      "type=bind,src=" . $root . "/ganesha.conf,dst=/etc/ganesha/ganesha.conf,readonly",
      "--mount",
      "type=bind,src=" . $root . "/ganesha-state,dst=/var/lib/nfs",
    ];
    if (is_file("/sys/fs/selinux/enforce") && trim((string) file_get_contents("/sys/fs/selinux/enforce")) === "1") {
      $args[] = "--security-opt=label=disable";
    }
    foreach ($resources as $name => $resource) {
      $args[] = "--mount";
      $args[] = "type=bind,src=" . $resource["source"] . ",dst=/exports/" . $name;
    }
    $args[] = $image;
    vfExec($args, 30);
  }
  $deadline = microtime(true) + 15;
  do {
    $socket = @fsockopen("127.0.0.1", 47049, $errno, $message, 0.3);
    if (is_resource($socket)) {
      fclose($socket);
      return $resources;
    }
    usleep(300000);
  } while (microtime(true) < $deadline);
  vfError("shared_storage_not_ready");
}
function vpPrepare(array $input): array
{
  $profile = vpProfile();
  $runtime = vpRuntime();
  vpVerified($runtime["release"]["sha"]);
  vpStorageLayout($runtime);
  if (!$profile) {
    if (vpOptions()["environment"] === "production" && is_file(__DIR__ . "/load-balancer.json")) {
      require_once __DIR__ . "/load-balancer-agent.php";
      $legacy = lbPanelStatus(__DIR__ . "/load-balancer.json");
      if (!empty($legacy["proxyActive"])) {
        vfError("legacy_controller_active");
      }
    }
    $checkpoint = vpCheckpoint();
    $id = bin2hex(random_bytes(12));
    $ports = vpPrivatePorts($runtime["app"]);
    $resources = vpStorage($runtime["app"], $id);
    $ip = vfExec(["sh", "-c", "ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++)if(\$i==\"src\")print \$(i+1)}'"]);
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
      vfError("primary_address_discovery_failed");
    }
    $profile = [
      "id" => $id,
      "state" => "prepared",
      "environment" => vpOptions()["environment"],
      "machineId" => vfMachine(),
      "address" => $ip,
      "sshPort" => (int) vpOptions()["sshPort"],
      "hostPublicKey" => trim((string) file_get_contents("/etc/ssh/ssh_host_ed25519_key.pub")),
      "ports" => $ports,
      "resources" => $resources,
      "release" => $runtime["release"],
      "checkpoint" => $checkpoint,
      "preparedAt" => gmdate("c"),
      "nodes" => [],
      "ingress" => [],
    ];
    vfWrite(vpRoot() . "/profile.json", $profile);
  }
  foreach ($profile["resources"] ?? [] as $resource) {
    if (($resource["destination"] ?? "") === "probe") {
      continue;
    }
    $matches = array_filter(
      $runtime["app"]["Mounts"] ?? [],
      fn($mount) => ($mount["Destination"] ?? "") === $resource["destination"] &&
        ($mount["Source"] ?? "") === $resource["source"],
    );
    if (!$matches) {
      vfError("shared_resource_changed");
    }
  }
  $profile["ports"] = vpPrivatePorts($runtime["app"]);
  $profile["resources"] = vpStorage($runtime["app"], $profile["id"]);
  vfWrite(vpRoot() . "/profile.json", $profile);
  $allowed = [];
  foreach ($runtime["environment"] as $key => $value) {
    if (
      !preg_match(
        '/^(?:HOST|PORT|RELEASE_SHA|NODE_OPTIONS|HOSTNAME|UPDATE_SSH_PRIVATE_KEY|UPDATE_SSH_HOST|UPDATE_SSH_FINGERPRINT|UPDATE_SSH_PORT|CLUSTER_NODE_LABEL)$/D',
        $key,
      )
    ) {
      $allowed[$key] = $value;
    }
  }
  return array_merge($profile, [
    "environmentValues" => $allowed,
    "release" => $runtime["release"],
    "hostFingerprint" => vfFingerprint(),
    "serverTime" => gmdate("c"),
  ]);
}
function vpForwardIds(string $id, array $node): array
{
  $ids = array_values(
    array_unique(
      array_merge([$node["forwardId"] ?? $id], $node["pendingForwardIds"] ?? [], $node["retiredForwardIds"] ?? []),
    ),
  );
  foreach ($ids as $value) {
    vfId($value);
  }
  return $ids;
}
function vpPeer(array $input): array
{
  $profile = vpProfile();
  if (!$profile) {
    vfError("cluster_not_prepared");
  }
  $id = vfId($input["nodeId"] ?? null);
  $root = vpRoot() . "/peers/" . $id;
  vfDir($root);
  $nodes = $profile["nodes"] ?? [];
  $current = $nodes[$id] ?? [];
  $port = $current["port"] ?? null;
  if (!$port) {
    $used = array_column($nodes, "port");
    for ($p = 34000; $p < 34100; $p++) {
      if (!in_array($p, $used, true)) {
        $port = $p;
        break;
      }
    }
    if (!$port) {
      vfError("fleet_capacity_limit");
    }
  }
  $address = vfAddress($input["address"] ?? null);
  $sshPort = (int) ($input["sshPort"] ?? 22);
  if ($sshPort < 1 || $sshPort > 65535) {
    vfError("invalid_port");
  }
  $remotePort = vfPort($input["httpPort"] ?? 39080);
  if ($remotePort === VF_PEER_READINESS_PORT) vfError("invalid_port");
  $user = vfUser($id);
  $forwardId = vfId($input["forwardId"] ?? $id);
  if (
    $forwardId !== ($current["forwardId"] ?? $id) &&
    (!empty($current["retiredForwardIds"]) || array_diff($current["pendingForwardIds"] ?? [], [$forwardId]))
  ) {
    vfError("previous_host_cleanup_pending");
  }
  $forwardUser = vfUser($forwardId);
  vfForwardUser(
    $forwardUser,
    vfPublic($input["forwardPublicKey"] ?? null),
    array_values($profile["ports"]),
    VF_FLEET . "-data-" . $forwardId,
  );

  if (!empty($input["prepareOnly"])) {
    vfWrite($root . "/pending.json", $input);
    if (!$current) {
      $profile["nodes"][$id] = [
        "id" => $id,
        "port" => $port,
        "remotePort" => $remotePort,
        "address" => $address,
        "excluded" => true,
        "sha" => $input["sha"] ?? $profile["release"]["sha"],
        "role" => $input["role"] ?? "app",
        "forwardId" => $forwardId,
      ];
    }
    if (($current["forwardId"] ?? $id) !== $forwardId) {
      $profile["nodes"][$id]["pendingForwardIds"] = array_values(
        array_unique(array_merge($current["pendingForwardIds"] ?? [], [$forwardId])),
      );
    }
    vfWrite(vpRoot() . "/profile.json", $profile);
    return [
      "forwardUser" => $forwardUser,
      "port" => $port,
      "primary" => $profile["address"],
      "resources" => array_map(fn($r) => array_diff_key($r, ["source" => true]), $profile["resources"]),
      "ports" => $profile["ports"],
    ];
  }
  $private = (string) ($input["httpPrivateKey"] ?? "");
  if (strpos($private, "PRIVATE KEY") === false || strlen($private) > 8192) {
    vfError("invalid_private_key");
  }
  vfFile($root . "/http.key", $private);
  vfFile($root . "/known_hosts", vfKnownHost($address, $sshPort, (string) ($input["hostPublicKey"] ?? "")));
  $ssh =
    "/usr/bin/ssh -N -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o UserKnownHostsFile=" .
    $root .
    "/known_hosts -i " .
    $root .
    "/http.key -p " .
    $sshPort .
    " -L 127.0.0.1:" .
    $port .
    ":127.0.0.1:" .
    $remotePort .
    " -o StreamLocalBindMask=0177 -o StreamLocalBindUnlink=yes -L " .
    $root . "/ready.sock:127.0.0.1:" . VF_PEER_READINESS_PORT .
    " " .
    $user .
    "@" .
    $address;
  vfService(
    VF_FLEET . "-peer-" . $id,
    "[Unit]\nAfter=network-online.target\nWants=network-online.target\n[Service]\nExecStart=$ssh\nRestart=always\nRestartSec=3\n[Install]\nWantedBy=multi-user.target\n",
  );
  $profile["nodes"][$id] = array_merge($current, [
    "id" => $id,
    "port" => $port,
    "remotePort" => $remotePort,
    "address" => $address,
    "excluded" => $current["excluded"] ?? true,
    "sha" => $input["sha"] ?? $profile["release"]["sha"],
    "role" => $input["role"] ?? "app",
    "forwardId" => $forwardId,
    "pendingForwardIds" => array_values(array_diff($current["pendingForwardIds"] ?? [], [$forwardId])),
    "retiredForwardIds" => array_values(
      array_unique(
        array_merge(
          $current["retiredForwardIds"] ?? [],
          ($current["forwardId"] ?? $id) !== $forwardId ? [$current["forwardId"] ?? $id] : [],
        ),
      ),
    ),
  ]);
  vfWrite(vpRoot() . "/profile.json", $profile);
  return [
    "forwardUser" => $forwardUser,
    "port" => $port,
    "primary" => $profile["address"],
    "resources" => array_map(fn($r) => array_diff_key($r, ["source" => true]), $profile["resources"]),
    "ports" => $profile["ports"],
  ];
}
