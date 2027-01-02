<?php
declare(strict_types=1);
require_once __DIR__ . "/vps-primary-state.php";
function vpEditorSolo(array $profile): void
{
  if (!empty($profile["nodes"])) {
    vfError("editor_local_requires_single_primary");
  }
}
function vpPrimaryProbeSha(array $profile, array $runtime): string
{
  $binding = $profile["editorLocal"] ?? null;
  if ($binding === null) {
    return $profile["primarySha"] ?? $runtime["release"]["sha"];
  }
  return is_array($binding) && empty($profile["nodes"]) && vpEditorRuntimeMatches($runtime, $binding)
    ? $binding["sha"] : ($profile["primarySha"] ?? "");
}
function vpPrimaryReady(array $runtime): array
{
  $app = $runtime["app"];
  $port = vpHttpPort($runtime);
  $container = vfPrivateReadiness($app["Config"] ?? []) ? $app["Id"] : null;
  if ($container !== null && !vpRoutingListener($port)) vfError("node_not_ready");
  return vfReady($port, $runtime["release"]["sha"], $container);
}
function vpRoutingListener(int $port): bool
{
  $connection = @fsockopen("127.0.0.1", $port, $errno, $message, 0.3);
  if (!is_resource($connection)) return false;
  fclose($connection);
  return true;
}
function vpReadinessHandle(string $id, array $node): CurlHandle
{
  $port = vfPort((int) $node["port"]);
  $curl = curl_init("http://127.0.0.1:" . $port . "/api/system/ready");
  curl_setopt_array($curl, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT_MS => 1800,
    CURLOPT_CONNECTTIMEOUT_MS => 500,
    CURLOPT_PROXY => "",
  ]);
  if (!empty($node["privateReadiness"])) {
    curl_setopt($curl, CURLOPT_UNIX_SOCKET_PATH, vpRoot() . "/peers/" . vfId($id) . "/ready.sock");
  }
  return $curl;
}
function vpCheckPeer(string $id, array $node, string $sha): void
{
  $curl = vpReadinessHandle($id, $node);
  $body = json_decode((string) curl_exec($curl), true);
  $reason = vfReadinessReason(curl_getinfo($curl, CURLINFO_HTTP_CODE), $body, $sha);
  if ($reason !== null || (!empty($node["privateReadiness"]) && !vpRoutingListener((int) $node["port"]))) {
    vfError("node_not_ready");
  }
}
function vpAwaitProbes(CurlMultiHandle $multi): void
{
  do {
    $status = curl_multi_exec($multi, $running);
    if ($running) {
      curl_multi_select($multi, 0.1);
    }
  } while ($running && $status === CURLM_OK);
}
function vpProbes(array $profile, ?array $runtime = null): array
{
  if (!function_exists("curl_multi_init")) {
    vfError("php_curl_required");
  }
  $multi = curl_multi_init();
  $handles = [];
  $nodes = $profile["nodes"] ?? [];
  $runtime ??= vpRuntime();
  $primaryPort = vpHttpPort($runtime);
  $privatePrimary = vfPrivateReadiness($runtime["app"]["Config"] ?? []);
  $nodes["primary"] = [
    "id" => "primary",
    "port" => $primaryPort,
    "sha" => vpPrimaryProbeSha($profile, $runtime),
    "excluded" => $profile["primaryExcluded"] ?? false,
    "role" => "app",
  ];
  foreach ($nodes as $id => $node) {
    if ($id === "primary" && $privatePrimary) continue;
    $curl = vpReadinessHandle($id, $node);
    curl_multi_add_handle($multi, $curl);
    $handles[$id] = $curl;
  }
  $primary = $privatePrimary ? vfPrivateReadinessResponse($runtime["app"]["Id"]) : [];
  vpAwaitProbes($multi);
  $result = [];
  $storagePort = (int) ($profile["ports"]["storage"] ?? 47049);
  $storageReady = vpRoutingListener($storagePort);
  foreach ($nodes as $id => $node) {
    $private = $id === "primary" ? $privatePrimary : !empty($node["privateReadiness"]);
    if (isset($handles[$id])) {
      $curl = $handles[$id];
      $response = ["status" => curl_getinfo($curl, CURLINFO_HTTP_CODE),
        "body" => json_decode((string) curl_multi_getcontent($curl), true)];
      curl_multi_remove_handle($multi, $curl);
    } else {
      $response = $primary;
    }
    $reason = vfReadinessReason((int) ($response["status"] ?? 0), $response["body"] ?? null, $node["sha"] ?? null);
    // The socket proves the app response. The public upstream must still have a listener.
    if ($reason === null && $private && !vpRoutingListener((int) $node["port"])) {
      $reason = "routing_listener_unreachable";
    }
    if ($reason === null && $id !== "primary" && !$storageReady) $reason = "storage_listener_unreachable";
    $healthy = $reason === null;
    $result[$id] = array_merge($node, [
      "healthy" => $healthy,
      "ready" => $healthy && empty($node["excluded"]) && ($node["role"] ?? "app") === "app",
      "readinessReason" => $reason,
      "measuredAt" => gmdate("c"),
    ]);
  }
  curl_multi_close($multi);
  if (!empty($profile["traffic"])) {
    if ($profile["traffic"]["until"] > time() && !empty($result["primary"]["ready"])) {
      $result["primary"]["traffic"] = $profile["traffic"];
    } else {
      $result["primary"]["ready"] = false;
    }
  }
  if (!empty($profile["promotedSha"])) {
    foreach ($result as $id => &$node) {
      if ($id !== "primary" && $node["sha"] !== $profile["promotedSha"]) $node["ready"] = false;
    }
    unset($node);
  }
  return $result;
}
function vpRoutingNodes(array $nodes): array
{
  foreach ($nodes as &$node) unset($node["measuredAt"], $node["readinessReason"]);
  return $nodes;
}
function vpNginxErrorPageMap(): string
{
  return <<<'NGINX'
map $uri $qvf_error_prefix {
    ~^/(?:api(?:/|$)|socket[.]io/) /_ismd5/api-error-;
    default /_ismd5/http-error-;
}
NGINX;
}
// The proxy runs its own nginx.conf, independent of the public vhost.
// Installation verifies njs out of band. Never invoke a package manager from a probe or a request.
function vpNginxUpdateConfig(): array
{
  $options = vpOptions();
  $module = "/usr/lib/nginx/modules/ngx_http_js_module.so";
  if (!is_file($module)) $module = "/usr/lib64/nginx/modules/ngx_http_js_module.so";
  if ($options["nginx"] === "/www/server/nginx/sbin/nginx") {
    $module = "/www/server/nginx/modules/ngx_http_js_module.so";
  }
  $paths = $options["productionUpdateNjs"] ?? [
    "module" => $module,
    "script" => "/etc/nginx/ismd5-production-update.mjs",
  ];
  foreach (["module", "script"] as $name) {
    $path = $paths[$name] ?? null;
    if (!is_string($path) || !preg_match('~^/[a-zA-Z0-9_/.-]+$~D', $path) || str_contains($path, "..") ||
        !is_file($path) || !is_readable($path)) {
      // Never fall back to an existence-only check.
      return ["", 'set $ismd5_update_active 0;'];
    }
  }
  return [
    "load_module {$paths['module']};\n",
    "js_import ismd5_update from {$paths['script']};\n" .
      'js_set $ismd5_update_active ismd5_update.active;',
  ];
}
function vpNginxErrorPages(string $updateConfig): string
{
  $repository = vpOptions()["repository"];
  if (!is_string($repository) || !preg_match('~^/[a-zA-Z0-9_/.-]+$~D', $repository)) {
    vfError("invalid_repository_path");
  }
  $config = $updateConfig . "\n" . str_replace("@repository@", $repository, <<<'NGINX'
set $ismd5_update_root @repository@;
location = /_ismd5/production-update {
    internal;
    alias @repository@/deploy/error-pages/updating.html;
    default_type text/html;
    charset utf-8;
    add_header Cache-Control "private, no-store" always;
    add_header X-Production-Update "1" always;
    add_header Retry-After "20" always;
    add_header Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" always;
}
NGINX) . "\n";
  foreach ([
    502 => "Máy chủ ứng dụng tạm thời không phản hồi",
    503 => "Dịch vụ tạm thời không khả dụng",
    504 => "Máy chủ phản hồi quá chậm",
  ] as $code => $message) {
    $json = json_encode(
      ["status" => false, "code" => $code, "message" => $message, "messageKey" => null, "data" => null],
      JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR,
    );
    // Prefer the Admin publication. The packaged default is independent of the app.
    $config .= strtr(<<<'NGINX'
error_page @code@ ${qvf_error_prefix}@code@;
location = /_ismd5/http-error-@code@ {
    internal;
    if ($ismd5_update_active = 1) { rewrite ^ /_ismd5/production-update last; }
    root @repository@;
    default_type text/html;
    charset utf-8;
    try_files /error-pages/@code@.html /deploy/error-pages/@code@.html =@code@;
    add_header Cache-Control "no-store, max-age=0" always;
    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
}
location = /_ismd5/api-error-@code@ {
    internal;
    default_type application/json;
    add_header Cache-Control "no-store" always;
    return @code@ '@json@';
}
NGINX, ["@repository@" => $repository, "@code@" => (string) $code, "@json@" => $json]) . "\n";
  }
  return $config;
}
function vpTrafficPlan(): ?array
{
  $raw = getenv("ISMD5_TRAFFIC_PLAN");
  if (!$raw || getenv("SSH_ORIGINAL_COMMAND")) return null;
  $p = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
  if (!in_array($p["mode"] ?? "", ["green", "canary"], true)
      || !in_array($p["cohort"] ?? "", ["admin", "pilot"], true)
      || !is_int($p["seconds"] ?? null) || $p["seconds"] < 10 || $p["seconds"] > 180
      || !is_int($p["samples"] ?? null) || $p["samples"] < 1 || $p["samples"] > 10000
      || vfSha($p["target"] ?? "") === vfSha($p["baseline"] ?? "")) vfError("invalid_traffic_plan");
  return $p;
}

function vpBlueReady(array $nodes, string $sha): bool
{
  $found = false;
  foreach ($nodes as $id => $node) {
    if ($id === "primary" || empty($node["ready"])) continue;
    if (($node["sha"] ?? "") !== $sha) return false;
    $found = true;
  }
  return $found;
}

// New HTTP and Socket.IO connections share a deterministic cohort. The
// control upstream remains primary-only. Cookies never confer permissions.
function vpTrafficMaps(array $stage, string $root, int $port): string
{
  $percent = $stage["percent"];
  if (!in_array($percent, [0, 5, 10, 25, 50, 100], true)
      || !preg_match('/^[0-9a-f]{16}$/D', $stage["id"])) vfError("invalid_traffic_plan");
  $bucket = $percent === 0 ? "* blue;" : ($percent === 100 ? "* green;" : "$percent% green; * blue;");
  $pilot = !empty($stage["pilot"]) ? "1 green;" : "";
  $id = $stage["id"];
  return "split_clients \"\$qvf_affinity\" \$qvf_bucket { $bucket }\n"
    . "map \$cookie_qvps_preview \$qvf_group { default \$qvf_bucket; $pilot }\n"
    . "map \$cookie_qvps_admin \$qvf_color { default \$qvf_group; 1 green; }\n"
    . "map \$qvf_color \$qvf_http_pool { default ismd5_http; green ismd5_control; }\n"
    . "map \$qvf_color \$qvf_socket_pool { default ismd5_socket; green ismd5_control; }\n"
    . "map \$upstream_addr \$qvf_sample { default 0; 127.0.0.1:$port 1; }\n"
    . "log_format qvf_release '\$qvf_sample \$status \$request_time';\n"
    . 'map "$status:$upstream_http_x_production_update" $qvf_measure { default 1; "503:1" 0; }' . "\n"
    . "access_log $root/release-$id.log qvf_release if=\$qvf_measure;\n";
}

function vpTrafficCounts(string $file): array
{
  $counts = ["greenRequests" => 0, "greenErrors" => 0, "blueRequests" => 0, "blueErrors" => 0];
  $latency = ["blue" => [], "green" => []];
  $stream = fopen($file, "rb");
  if (!$stream) vfError("release_metrics_missing");
  try {
    if (fstat($stream)["size"] > 4194304) vfError("release_metrics_limit");
    while (($line = fgets($stream, 64)) !== false) {
      if (!str_ends_with($line, "\n")) break;
      if (!preg_match('/^([01]) ([1-5][0-9]{2}) ([0-9]+[.][0-9]+)$/', trim($line), $row)) continue;
      $pool = $row[1] === "1" ? "green" : "blue";
      $counts[$pool . "Requests"]++;
      if ((int) $row[2] >= 500) $counts[$pool . "Errors"]++;
      if (count($latency[$pool]) < 10000) $latency[$pool][] = (float) $row[3];
    }
  } finally {
    fclose($stream);
  }
  foreach ($latency as $pool => $values) {
    sort($values, SORT_NUMERIC);
    $counts[$pool . "P95"] = $values ? $values[(int) ceil(count($values) * 0.95) - 1] : null;
  }
  return $counts;
}

function vpCheckTraffic(array $c, int $minimum, bool $both): void
{
  $n = $c["greenRequests"];
  $old = $c["blueRequests"];
  if ($n < $minimum || ($both && $old < $minimum)) vfError("canary_sample_required");
  $rate = $c["greenErrors"] / max(1, $n);
  if ($rate > 0.02 || ($both && ($rate > $c["blueErrors"] / max(1, $old) + 0.01
      || $c["greenP95"] > max(0.25, $c["blueP95"] * 1.5)))) vfError("canary_regression");
}

function vpPromote(array $profile, array $plan): array
{
  $root = vpRoot();
  $canary = $plan["mode"] === "canary";
  $steps = $canary ? [0, 5, 10, 25, 50, 100] : [0, 100];
  $proof = ["target" => $plan["target"], "stages" => 0, "percent" => 0, "greenRequests" => 0,
    "greenErrors" => 0, "blueRequests" => 0, "blueErrors" => 0];
  $files = [];
  try {
    if ($profile["primarySha"] !== $plan["target"]) vfError("invalid_traffic_plan");
    foreach ($steps as $step) {
      $id = bin2hex(random_bytes(8));
      $file = $root . "/release-" . $id . ".log";
      $files[] = $file;
      $profile["traffic"] = ["percent" => $step, "id" => $id, "pilot" => $plan["cohort"] === "pilot",
        "until" => time() + $plan["seconds"] + 45];
      $start = hrtime(true);
      vfWrite($root . "/profile.json", $profile);
      $result = vpTick();
      $proof["switchMs"] = (int) round((hrtime(true) - $start) / 1000000);
      $deadline = hrtime(true) + $plan["seconds"] * 1000000000;
      while (true) {
        if (empty($result["nodes"]["primary"]["ready"]) || !vpBlueReady($result["nodes"], $plan["baseline"])
            || empty($result["nodes"]["primary"]["traffic"])) vfError("node_not_ready");
        $c = vpTrafficCounts($file);
        if ($c["greenErrors"] > 0 && $c["greenRequests"] >= $plan["samples"]
            && $c["greenErrors"] > 0.02 * $c["greenRequests"]) vfError("canary_regression");
        if (hrtime(true) >= $deadline) break;
        sleep(2);
        $result = vpTick();
      }
      vpCheckTraffic($c, $canary ? $plan["samples"] : 0, $canary && $step < 100);
      foreach (["greenRequests", "blueRequests", "greenErrors", "blueErrors"] as $key) $proof[$key] += $c[$key];
      $proof["stages"]++;
      $proof["percent"] = $step;
      vfWrite($root . "/promotion.json", $proof + ["at" => gmdate("c")]);
    }
    unset($profile["traffic"]);
    // Peers rejoin individually only once Fleet verifies the target SHA.
    $profile["promotedSha"] = $plan["target"];
    vfWrite($root . "/profile.json", $profile);
    $result = vpTick();
    if (empty($result["nodes"]["primary"]["ready"])) vfError("node_not_ready");
    return $result + ["promotion" => $proof];
  } catch (Throwable $error) {
    $start = hrtime(true);
    unset($profile["traffic"], $profile["promotedSha"]);
    $profile["primaryExcluded"] = true;
    vfWrite($root . "/profile.json", $profile);
    $back = vpTick();
    if (!vpBlueReady($back["nodes"], $plan["baseline"]) || !empty($back["nodes"]["primary"]["ready"]))
      vfError("fallback_unverified");
    $proof["fallbackMs"] = (int) round((hrtime(true) - $start) / 1000000);
    $proof["failed"] = true;
    vfWrite($root . "/promotion.json", $proof + ["at" => gmdate("c")]);
    throw $error;
  } finally {
    foreach ($files as $file) if (is_file($file)) unlink($file);
  }
}

function vpNginxConfig(array $nodes): string
{
  $root = vpRoot();
  $port = vfPort((int) vpOptions()["proxyPort"]);
  $stage = $nodes["primary"]["traffic"] ?? null;
  $members = "";
  $available = 0;
  foreach ($nodes as $id => $node) {
    if ($stage && $id === "primary") continue;
    $ready = !empty($node["ready"]);
    if ($ready) {
      $available++;
    }
    $weight = $node["weight"] ?? 10;
    $members .=
      "server 127.0.0.1:" .
      vfPort((int) $node["port"]) .
      " weight=" .
      max(1, min(100, (int) $weight)) .
      ($ready ? "" : " down") .
      ";\n";
  }
  $primary = $nodes["primary"]["port"] ?? 3000;
  $logging = $stage ? "" : "access_log off;";
  $selection = $stage ? vpTrafficMaps($stage, $root, vfPort((int) $primary)) : "map \$cookie_qvps_admin \$qvf_socket_pool { default ismd5_socket; 1 ismd5_control; }\nmap \$cookie_qvps_admin \$qvf_http_pool { default ismd5_http; 1 ismd5_control; }\n";
  $revision = hash("sha256", json_encode($nodes));
  $httpRoute = ($available ? "" : "return 503; ") . "proxy_pass http://\$qvf_http_pool;";
  // Fleet consumes X-Accel-Buffering by default. Forward it for this SSE route so the HTTPS proxy streams too.
  [$modules, $updateConfig] = vpNginxUpdateConfig();
  return $modules . "worker_processes 1;\npid $root/nginx.pid;\nerror_log $root/proxy-error.log warn;\nevents { worker_connections 2048; }\nhttp { $logging\n" . vpNginxErrorPageMap() . "\nmap \$http_upgrade \$qvf_connection { default upgrade; '' ''; }\nmap \$http_x_forwarded_proto \$qvf_scheme { default \$scheme; https https; }\nmap \$cookie_auth_token \$qvf_affinity { '' \$binary_remote_addr; default \$cookie_auth_token; }\n{$selection}upstream ismd5_http { hash \$qvf_affinity consistent;\n$members}\nupstream ismd5_socket { hash \$qvf_affinity consistent;\n$members}\nupstream ismd5_control { server 127.0.0.1:$primary; }\nserver { listen unix:$root/control.sock; location = /membership { return 200 \"$revision\"; } }\nserver { listen 127.0.0.1:$port; server_name _; client_max_body_size 0;\nset_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For; real_ip_recursive on;\nproxy_http_version 1.1; proxy_set_header Host \$http_host; proxy_set_header X-Forwarded-For \$remote_addr; proxy_set_header X-Real-IP \$remote_addr; proxy_set_header X-Forwarded-Proto \$qvf_scheme; proxy_set_header Upgrade \$http_upgrade; proxy_set_header Connection \$qvf_connection; proxy_read_timeout 75s; proxy_send_timeout 75s; proxy_next_upstream off; proxy_request_buffering off; proxy_max_temp_file_size 0;\n" . vpNginxErrorPages($updateConfig) . "\nlocation /socket.io/ { proxy_pass http://\$qvf_socket_pool; }\nlocation ^~ /api/admin/ { proxy_pass http://ismd5_control; }\nlocation ^~ /api/bff/v1/admin { proxy_pass http://ismd5_control; }\nlocation ^~ /admin { proxy_pass http://ismd5_control; }\nlocation = /api/fragments/modal { proxy_pass http://ismd5_control; }\n" .
    "location ~ ^/(?:mcp/(?:zalo|telegram|facebook)/assets|api/admin/core/mcp/facebook/agent)$ { client_max_body_size 14m; client_body_timeout 120s; proxy_request_buffering off; proxy_read_timeout 120s; proxy_send_timeout 120s; $httpRoute }\n" .
    "location = /mcp/zalo/events/wait { proxy_read_timeout 315s; $httpRoute }\n" .
    "location = /mcp/telegram/events/wait { proxy_read_timeout 315s; $httpRoute }\n" .
    "location = /mcp/facebook/events/wait { proxy_read_timeout 315s; $httpRoute }\n" .
    "location = /api/core/v1/notifyvn/events { proxy_pass_header X-Accel-Buffering; $httpRoute }\n" .
    "location / { $httpRoute }\n} }\n";
}
function vpListeners($c)
{
  $master = trim(file_get_contents($c["stateDir"] . "/nginx.pid"));
  if (!ctype_digit($master)) {
    throw new RuntimeException("nginx_pid_invalid");
  }
  $sockets = [];
  $listening = [];
  foreach (["/proc/net/tcp", "/proc/net/tcp6"] as $net) {
    foreach (file($net) ?: [] as $row) {
      $fields = preg_split("/\s+/", trim($row));
      if (($fields[3] ?? "") === "0A") {
        $listening["socket:[" . $fields[9] . "]"] = true;
      }
    }
  }
  foreach (file("/proc/net/unix") ?: [] as $row) {
    $fields = preg_split("/\s+/", trim($row));
    if (($fields[3] ?? "") === "00010000") {
      $listening["socket:[" . $fields[6] . "]"] = true;
    }
  }
  foreach (glob("/proc/" . $master . "/fd/*") ?: [] as $fd) {
    $target = @readlink($fd);
    if ($target && isset($listening[$target])) {
      $sockets[$target] = true;
    }
  }
  $children = trim(@file_get_contents("/proc/" . $master . "/task/" . $master . "/children") ?: "");
  return ["children" => preg_split("/\s+/", $children, -1, PREG_SPLIT_NO_EMPTY), "sockets" => $sockets];
}
function vpReleased($old)
{
  foreach ($old["children"] ?? [] as $pid) {
    foreach (glob("/proc/" . $pid . "/fd/*") ?: [] as $fd) {
      if (isset($old["sockets"][@readlink($fd)])) {
        return false;
      }
    }
  }
  return true;
}

function vpApplied(array $nodes, array $old): void
{
  $revision = hash("sha256", json_encode($nodes));
  $deadline = microtime(true) + 8;
  do {
    $answer = vfTry(
      fn() => vfExec(
        [
          "curl",
          "--silent",
          "--fail",
          "--max-time",
          "1",
          "--unix-socket",
          vpRoot() . "/control.sock",
          "http://localhost/membership",
        ],
        2,
      ),
    );
    if (($answer["data"] ?? "") === $revision && vpReleased($old)) {
      return;
    }
    usleep(50000);
  } while (microtime(true) < $deadline);
  vfError("routing_reload_not_verified");
}
// Only the periodic watcher can retain an existing route for one missed probe.
// status.json always contains the raw result, so a second miss cannot reuse the first.
function vpWatchRoutes(array $nodes, array $last, array $profile, array $runtime): array
{
  $routes = vpRoutingNodes($nodes);
  if (!empty($profile["traffic"]) || !empty($profile["editorLocal"]) || empty($profile["ingressActive"]) ||
      empty($last["ingressActive"]) || ($last["state"] ?? null) !== $profile["state"] ||
      ($last["release"]["sha"] ?? null) !== $runtime["release"]["sha"] ||
      ($last["release"]["image"] ?? null) !== $runtime["release"]["image"] ||
      ($profile["primarySha"] ?? null) !== $runtime["release"]["sha"]) {
    return $routes;
  }
  if (!is_array($last["nodes"] ?? null)) return $routes;
  $previous = vpRoutingNodes($last["nodes"]);
  $handles = [];
  $storageReady = null;
  foreach ($nodes as $id => $node) {
    if ($node["readinessReason"] !== "probe_unreachable" || !empty($node["excluded"]) ||
        ($node["role"] ?? "app") !== "app" || empty($previous[$id]["ready"]) ||
        empty($previous[$id]["healthy"]) || !empty($last["nodes"][$id]["readinessReason"]) ||
        (!empty($profile["promotedSha"]) && $node["sha"] !== $profile["promotedSha"])) continue;
    $age = time() - (int) strtotime($last["nodes"][$id]["measuredAt"] ?? "");
    $candidate = array_replace($routes[$id], ["healthy" => true, "ready" => true]);
    if ($age < 0 || $age > 12 || $candidate !== $previous[$id]) continue;
    if ($id !== "primary") {
      $storageReady ??= vpRoutingListener((int) ($profile["ports"]["storage"] ?? 47049));
      if (!$storageReady) continue;
    }

    // Verify the actual loopback upstream independently. Never admit a node from cached health.
    $curl = vpReadinessHandle($id, ["port" => $node["port"]]);
    curl_setopt($curl, CURLOPT_TIMEOUT_MS, 750);
    $handles[$id] = $curl;
  }
  if (!$handles) return $routes;
  // Bound the extra wait across the cluster, including simultaneous peer failures.
  $multi = curl_multi_init();
  foreach ($handles as $curl) curl_multi_add_handle($multi, $curl);
  vpAwaitProbes($multi);
  foreach ($handles as $id => $curl) {
    $body = curl_multi_getcontent($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
    if (curl_errno($curl) === 0 && is_string($body) &&
        vfReadinessReason($status, json_decode($body, true), $nodes[$id]["sha"]) === null) {
      $routes[$id] = $previous[$id];
    }
    curl_multi_remove_handle($multi, $curl);
  }
  curl_multi_close($multi);
  return $routes;
}
function vpTick(bool $watch = false): array
{
  return vfLocked(vpRoot() . "/proxy.lock", fn() => vpTickUnlocked($watch), 10000);
}
function vpTickUnlocked(bool $watch = false): array
{
  $profile = vpProfile();
  if (!$profile || empty($profile["proxyStarted"])) {
    return ["configured" => false, "state" => $profile["state"] ?? "unconfigured"];
  }
  $runtime = vpRuntime();
  $nodes = vpProbes($profile, $runtime);
  $root = vpRoot();
  $last = vfRead($root . "/status.json");
  $before = is_file($root . "/nginx.conf") ? (string) file_get_contents($root . "/nginx.conf") : "";
  // Keep probe diagnostics out of the routing revision.
  $stable = $watch ? vpWatchRoutes($nodes, $last, $profile, $runtime) : vpRoutingNodes($nodes);
  $next = vpNginxConfig($stable);
  if ($next !== $before) {
    vfFile($root . "/nginx.conf", $next);
    try {
      vfExec([vpOptions()["nginx"], "-p", $root . "/", "-c", $root . "/nginx.conf", "-t"]);
      $old = vpListeners(["stateDir" => $root]);
      vfExec([vpOptions()["nginx"], "-p", $root . "/", "-c", $root . "/nginx.conf", "-s", "reload"]);
      vpApplied($stable, $old);
    } catch (Throwable $e) {
      if ($before !== "") {
        vfFile($root . "/nginx.conf", $before);
      }
      throw $e;
    }
  }
  $result = [
    "configured" => true,
    "state" => $profile["state"],
    "nodes" => $nodes,
    "retainedRoutes" => array_keys(array_filter($stable, fn($route, $id) =>
      !empty($route["ready"]) && empty($nodes[$id]["ready"]), ARRAY_FILTER_USE_BOTH)),
    "release" => empty($profile["editorLocal"]) ? $runtime["release"] : ($profile["release"] ?? null),
    "checkedAt" => gmdate("c"),
    "ingressActive" => !empty($profile["ingressActive"]),
  ];
  vfWrite($root . "/status.json", $result);
  foreach ($nodes as $id => $node) {
    $reason = $node["readinessReason"];
    if ($reason !== ($last["nodes"][$id]["readinessReason"] ?? null)) {
      error_log("fleet.readiness node=" . ($id === "primary" ? $id : vfId($id)) . " reason=" . ($reason ?? "ready"));
    }
  }
  return $result;
}
function vpPrepareProxy(): void
{
  $root = vpRoot();
  vfLocked($root . "/proxy.lock", function () use ($root) {
    $probe = vfTry(fn() => vpProbes(vpProfile()));
    // Docker may still be starting. Let the watcher admit nodes after a successful readiness probe.
    $nodes = $probe["data"] ?? [
      "primary" => ["port" => vfRead($root . "/status.json")["nodes"]["primary"]["port"] ?? 3000, "ready" => false],
    ];
    $current = $root . "/nginx.conf";
    $next = vpNginxConfig(vpRoutingNodes($nodes));
    $candidate = $root . "/nginx.prestart.conf";
    try {
      vfFile($candidate, $next);
      vfExec([vpOptions()["nginx"], "-p", $root . "/", "-c", $candidate, "-t"]);
      if (@file_get_contents($current) !== $next && !rename($candidate, $current)) {
        vfError("file_write_failed");
      }
    } finally {
      if (is_file($candidate)) {
        unlink($candidate);
      }
    }
  }, 10000);
}
function vpStartProxy(): void
{
  $profile = vpProfile();
  $root = vpRoot();
  $nginx = vpOptions()["nginx"];
  $agent = vpOptions()["agent"];
  if (!preg_match('~^/[a-zA-Z0-9_/.-]+$~D', $agent)) {
    vfError("invalid_agent_path");
  }
  vpPrepareProxy();
  vfService(
    VF_FLEET . "-proxy",
    "[Unit]\nAfter=network-online.target docker.service\n[Service]\nType=forking\nPIDFile=$root/nginx.pid\nExecStartPre=/usr/bin/php $agent --prepare-proxy\nExecStart=$nginx -p $root/ -c $root/nginx.conf\nExecReload=$nginx -p $root/ -c $root/nginx.conf -s reload\nExecStop=$nginx -p $root/ -c $root/nginx.conf -s quit\nRestart=on-failure\n[Install]\nWantedBy=multi-user.target\n",
  );
  $profile["proxyStarted"] = true;
  vfWrite($root . "/profile.json", $profile);
  vfService(
    VF_FLEET . "-watch",
    "[Unit]\nAfter=" . VF_FLEET . "-proxy.service\n[Service]\nExecStart=/usr/bin/php $agent --watch\nRestart=always\nRestartSec=3\n[Install]\nWantedBy=multi-user.target\n",
  );
}
function vpIngress(bool $activate): array
{
  $profile = vpProfile();
  $runtime = vpRuntime();
  $domain = parse_url($runtime["environment"]["APP_URL"] ?? "", PHP_URL_HOST);
  if (!is_string($domain) || !preg_match('/^[a-zA-Z0-9.-]+$/D', $domain)) {
    vfError("app_origin_required");
  }
  if (vpOptions()["environment"] !== "production") {
    $profile["ingressActive"] = $activate;
    vfWrite(vpRoot() . "/profile.json", $profile);
    return ["fixture" => true, "activated" => $activate];
  }
  $paths = glob("/www/server/panel/vhost/nginx/proxy/" . $domain . "/*.conf") ?: [];
  $changed = [];
  foreach ($paths as $path) {
    $before = (string) file_get_contents($path);
    $from = $activate ? "http://127.0.0.1:3000" : "http://127.0.0.1:" . vpOptions()["proxyPort"];
    $to = $activate ? "http://127.0.0.1:" . vpOptions()["proxyPort"] : "http://127.0.0.1:3000";
    $after = str_replace("proxy_pass " . $from . ";", "proxy_pass " . $to . ";", $before);
    if ($after === $before) {
      continue;
    }
    if (!isset($profile["ingress"][$path])) {
      $profile["ingress"][$path] = ["before" => $before, "sha256" => hash("sha256", $before)];
    }
    vfFile($path, $after, 0644);
    $changed[$path] = $before;
  }
  if (!$changed && empty($profile["ingressActive"]) && $activate) {
    vfError("ingress_profile_not_supported");
  }
  try {
    vfExec([vpOptions()["nginx"], "-t"]);
    vfExec([vpOptions()["nginx"], "-s", "reload"]);
  } catch (Throwable $e) {
    foreach ($changed as $path => $old) {
      vfFile($path, $old, 0644);
    }
    throw $e;
  }
  $profile["ingressActive"] = $activate;
  vfWrite(vpRoot() . "/profile.json", $profile);
  return ["activated" => $activate, "filesChanged" => count($changed)];
}
function vpSharedPrimary(): void
{
  $options = vpOptions();
  if ($options["environment"] !== "production" || empty(vpProfile()["ingressActive"])) {
    return;
  }
  $file = $options["repository"] . "/.env";
  $text = (string) file_get_contents($file);
  $before = $text;
  $values = [
    "STORAGE_SHARED_LOCAL" => "true",
    "CUSTOM_ASSETS_SHARED" => "true",
    "ADDON_SHARED_STORAGE" => "true",
    "REALTIME_DRIVER" => "redis",
    "VPS_FLEET_PRIMARY" => "true",
    "CLUSTER_EXPECTED_NODES" => (string) (1 + count(vpProfile()["nodes"])),
  ];
  foreach ($values as $key => $value) {
    if (preg_match("/^" . preg_quote($key, "/") . "=/m", $text)) {
      $text = preg_replace("/^" . preg_quote($key, "/") . '=[^\r\n]*/m', $key . "=" . $value, $text);
    } else {
      $text = rtrim($text) . "\n" . $key . "=" . $value . "\n";
    }
  }
  if ($text === $before) {
    return;
  }
  if (!is_file(vpRoot() . "/primary.env.before")) {
    vfFile(vpRoot() . "/primary.env.before", $before);
  }
  $remote = array_filter(
    vpProbes(vpProfile()),
    fn($node) => ($node["id"] ?? "") !== "primary" && !empty($node["ready"]),
  );
  if (!$remote && count(vpProfile()["nodes"] ?? []) > 0) {
    vfError("healthy_peer_required");
  }
  $profile = vpProfile();
  $profile["primaryExcluded"] = true;
  vfWrite(vpRoot() . "/profile.json", $profile);
  vpTick();
  $runtime = vpRuntime();
  vfDrainContainer(vpOptions()["container"], $runtime["release"]["sha"]);
  vfFile($file, $text);
  $cwd = getcwd();
  $oldRelease = getenv("RELEASE_SHA");
  // Compose otherwise overrides the verified image's identity with "unknown"
  // when this helper runs outside deploy.sh's exported environment.
  putenv("RELEASE_SHA=" . $runtime["release"]["sha"]);
  chdir($options["repository"]);
  try {
    vfExec(["docker", "compose", "up", "-d", "--no-deps", "--force-recreate", "app"], 120);
    $deadline = time() + 90;
    do {
      $ready = vfTry(fn() => vpPrimaryReady(vpRuntime()));
      if ($ready["state"] === "available") {
        break;
      }
      usleep(500000);
    } while (time() < $deadline);
    if ($ready["state"] !== "available") {
      vfError("primary_shared_configuration_not_ready");
    }
  } catch (Throwable $e) {
    vfFile($file, $before);
    vfTry(fn() => vfExec(["docker", "compose", "up", "-d", "--no-deps", "--force-recreate", "app"], 120));
    throw $e;
  } finally {
    chdir($cwd);
    if ($oldRelease === false) {
      putenv("RELEASE_SHA");
    } else {
      putenv("RELEASE_SHA=" . $oldRelease);
    }
    $profile = vpProfile();
    $profile["primaryExcluded"] = false;
    vfWrite(vpRoot() . "/profile.json", $profile);
    vpTick();
  }
}
function vpMember(array $input): array
{
  $profile = vpProfile();
  $id = vfId($input["nodeId"] ?? null);
  if (!isset($profile["nodes"][$id])) {
    if (in_array($input["membership"] ?? "", ["drain", "leave"], true)) {
      return ["membership" => $input["membership"], "nodeId" => $id, "notConfigured" => true];
    }
    vfError("node_not_registered");
  }
  $action = $input["membership"] ?? "";
  if ($action === "join") {
    $pending = vfRead(vpRoot() . "/peers/" . $id . "/pending.json");
    if ($pending) {
      $pending["prepareOnly"] = false;
      vpPeer($pending);
      $profile = vpProfile();
    }
    $sha = vfSha($input["sha"] ?? null);
    vpVerified($sha);
    $candidate = $profile["nodes"][$id];
    $alreadyPrivate = !empty($candidate["privateReadiness"]);
    $candidate["privateReadiness"] = ($alreadyPrivate && $sha === $candidate["sha"]) ||
      ($input["privateReadiness"] ?? $alreadyPrivate) === true;
    $deadline = time() + 30;
    do {
      $probe = vfTry(fn() => vpCheckPeer($id, $candidate, $sha));
      if ($probe["state"] === "available") {
        break;
      }
      usleep(500000);
    } while (time() < $deadline);
    if ($probe["state"] !== "available") {
      vfError("peer_tunnel_not_ready");
    }
    foreach ($profile["nodes"][$id]["retiredForwardIds"] ?? [] as $retiredId) {
      vfRemoveForwardUser(vfId($retiredId), "data");
    }
    $profile["nodes"][$id]["sha"] = $sha;
    $profile["nodes"][$id]["privateReadiness"] = $candidate["privateReadiness"];
    $profile["nodes"][$id]["suspended"] = false;
    $profile["nodes"][$id]["excluded"] = false;
    $profile["nodes"][$id]["weight"] = 1;
  } elseif ($action === "drain" || $action === "leave") {
    $ready = vpProbes($profile);
    $others = array_filter($ready, fn($node) => ($node["id"] ?? "") !== $id && !empty($node["ready"]));
    if (!$others) {
      vfError("last_ready_node");
    }
    $profile["nodes"][$id]["excluded"] = true;
  } else {
    vfError("invalid_membership_action");
  }
  vfWrite(vpRoot() . "/profile.json", $profile);
  if (empty($profile["proxyStarted"])) {
    vpStartProxy();
  }
  $status = vpTick();
  if ($action === "join") {
    if (empty($profile["ingressActive"])) {
      vpIngress(true);
    }
    vpSharedPrimary();
    // A short canary window checks the exact node endpoint before normal weight.
    for ($i = 0; $i < 3; $i++) {
      vpCheckPeer($id, $profile["nodes"][$id], $profile["nodes"][$id]["sha"]);
      usleep(250000);
    }
    $profile = vpProfile();
    $profile["nodes"][$id]["weight"] = 10;
    $profile["state"] = "active";
    vfWrite(vpRoot() . "/profile.json", $profile);
    $status = vpTick();
  }
  return ["membership" => $action, "nodeId" => $id, "routing" => $status, "at" => gmdate("c")];
}
function vpRevoke(array $input): array
{
  $profile = vpProfile();
  $id = vfId($input["nodeId"] ?? null);
  if (isset($profile["nodes"][$id]) && empty($profile["nodes"][$id]["excluded"])) {
    vfError("routing_must_be_removed");
  }
  if (is_file("/etc/systemd/system/" . VF_FLEET . "-peer-" . $id . ".service")) {
    vfExec(["systemctl", "disable", "--now", VF_FLEET . "-peer-" . $id . ".service"]);
  }
  @unlink("/etc/systemd/system/" . VF_FLEET . "-peer-" . $id . ".service");
  vfAuthKey("/root/.ssh/authorized_keys", VF_FLEET . "-app-" . $id, "");
  foreach (vpForwardIds($id, $profile["nodes"][$id] ?? []) as $forwardId) {
    vfRemoveForwardUser($forwardId, "data");
  }
  unset($profile["nodes"][$id]);
  vfWrite(vpRoot() . "/profile.json", $profile);
  vpSharedPrimary();
  vpTick();
  vfExec(["rm", "-rf", "--", vpRoot() . "/peers/" . $id]);
  return ["revoked" => true, "nodeId" => $id];
}

function vpProbe(array $input): array
{
  $file = vpRoot() . "/probe/" . vfId($input["operation"]) . ".json";
  $action = $input["action"] ?? "";
  if ($action === "clear") {
    @unlink($file);
    return vfDependencyProbe(vpOptions()["container"], ["action" => "clear", "operation" => vfId($input["operation"])]);
  }
  if ($action === "verify") {
    $proof = vfRead($file);
    if (($input["storageNonce"] ?? "") !== ($proof["echo"] ?? null) || empty($proof["echo"])) {
      vfError("storage_cross_host_probe_failed");
    }
    return vfDependencyProbe(vpOptions()["container"], [
      "action" => "confirm",
      "operation" => vfId($input["operation"]),
      "nonce" => $proof["nonce"],
      "echo" => $proof["echo"],
    ]);
  }
  if ($action !== "create") {
    vfError("invalid_probe");
  }
  $nonce = bin2hex(random_bytes(32));
  vfWrite($file, ["nonce" => $nonce, "echo" => null], 0666);
  $dependencies = vfDependencyProbe(vpOptions()["container"], [
    "action" => "create",
    "operation" => vfId($input["operation"]),
    "nonce" => $nonce,
  ]);
  return ["storageNonce" => $nonce, "dependencies" => $dependencies];
}
function vpSuspend(array $input): array
{
  $id = vfId($input["nodeId"] ?? null);
  $profile = vpProfile();
  if (empty($profile["nodes"][$id]["excluded"])) {
    vfError("routing_must_be_removed");
  }
  vfAuthKey("/root/.ssh/authorized_keys", VF_FLEET . "-app-" . $id, "");
  foreach (vpForwardIds($id, $profile["nodes"][$id]) as $forwardId) {
    vfRemoveForwardUser($forwardId, "data");
  }
  $profile["nodes"][$id]["suspended"] = true;
  vfWrite(vpRoot() . "/profile.json", $profile);
  return ["suspended" => true, "nodeId" => $id];
}
function vpCleanupAccess(array $input): array
{
  $id = vfId($input["nodeId"] ?? null);
  $profile = vpProfile();
  $node = $profile["nodes"][$id] ?? null;
  if (!$node) {
    return ["storageOnly" => false, "notConfigured" => true];
  }
  $forwardId = vfId($input["forwardId"] ?? ($node["forwardId"] ?? $id));
  if (!in_array($forwardId, vpForwardIds($id, $node), true)) {
    vfError("forwarding_identity_not_owned");
  }
  if (
    !empty($input["beforeDrain"]) &&
    $forwardId === ($node["forwardId"] ?? $id) &&
    empty($node["suspended"]) &&
    empty($input["retired"])
  ) {
    return ["storageOnly" => false];
  }
  if (empty($node["excluded"]) && !in_array($forwardId, $node["retiredForwardIds"] ?? [], true)) {
    vfError("routing_must_be_removed");
  }
  vfForwardUser(
    vfUser($forwardId),
    vfPublic($input["forwardPublicKey"] ?? null),
    [(int) $profile["ports"]["storage"]],
    VF_FLEET . "-data-" . $forwardId,
  );
  return ["storageOnly" => true];
}
function vpRetired(array $input, bool $pendingOnly = false): array
{
  $id = vfId($input["nodeId"] ?? null);
  $profile = vpProfile();
  $node = $profile["nodes"][$id] ?? [];
  $ids = $pendingOnly ? $node["pendingForwardIds"] ?? [] : [vfId($input["forwardId"] ?? null)];
  foreach ($ids as $forwardId) {
    if (!in_array($forwardId, vpForwardIds($id, $node), true)) {
      $exists = vfTry(fn() => vfExec(["getent", "passwd", vfUser($forwardId)]));
      if ($exists["state"] !== "available") {
        continue;
      }
    }
    if (
      !in_array($forwardId, vpForwardIds($id, $node), true) ||
      ($forwardId === ($node["forwardId"] ?? $id) && empty($node["excluded"]))
    ) {
      vfError("forwarding_identity_not_owned");
    }
    vfRemoveForwardUser($forwardId, "data");
    if (!empty($input["forget"])) {
      foreach (["retiredForwardIds", "pendingForwardIds"] as $field) {
        $profile["nodes"][$id][$field] = array_values(array_diff($profile["nodes"][$id][$field] ?? [], [$forwardId]));
      }
    }
  }
  if (!empty($input["forget"])) {
    vfWrite(vpRoot() . "/profile.json", $profile);
  }
  return ["revoked" => true];
}
function vpPolicy(array $input): array
{
  if (!is_int($input["revision"] ?? null) || !is_bool($input["autoUpdate"] ?? null)) {
    vfError("invalid_policy");
  }
  $old = vfRead(vpRoot() . "/policy.json");
  if (($old["revision"] ?? -1) > $input["revision"]) {
    return $old;
  }
  $value = ["revision" => $input["revision"], "autoUpdate" => $input["autoUpdate"], "at" => gmdate("c")];
  vfWrite(vpRoot() . "/policy.json", $value);
  return $value;
}
function vpDeployGate(bool $editorLocal = false): array
{
  $profile = vpProfile();
  if ($editorLocal) {
    vpEditorSolo($profile);
  }
  $lease = vfRead(vpRoot() . "/lease.json");
  if (($lease["expiresAt"] ?? 0) > time()) {
    vfError("fleet_operation_in_progress");
  }
  if (empty($profile["ingressActive"])) {
    return ["configured" => false];
  }
  // Read current desired policy directly, so disabling updates takes effect before another build.
  $code =
    '(async()=>{const m=require("mongoose");await m.connect(process.env.MONGO_URI);const c=await m.connection.db.collection("vpsclusters").findOne({_id:"fleet"});const busy=await m.connection.db.collection("vpsoperations").findOne({action:"rollout",state:{$in:["queued","running","blocked"]}});console.log(JSON.stringify({autoUpdate:c?c.autoUpdate:true,rolloutBusy:!!busy}));await m.disconnect()})().catch(()=>process.exit(1));';
  $policy = json_decode(vfExec(["docker", "exec", "-i", vpOptions()["container"], "node", "-"], 15, $code), true);
  if (!is_array($policy) || !array_key_exists("autoUpdate", $policy)) {
    vfError("fleet_policy_unavailable");
  }
  if (!$policy["autoUpdate"]) {
    vfError("fleet_auto_update_paused");
  }
  if (!empty($policy["rolloutBusy"])) {
    vfError("fleet_rollout_incomplete");
  }
  if ($plan = vpTrafficPlan()) {
    $nodes = vpProbes($profile);
    if (empty($profile["proxyStarted"]) || !empty($profile["editorLocal"]) ||
        empty($nodes["primary"]["ready"]) || $nodes["primary"]["sha"] !== $plan["baseline"] ||
        !vpBlueReady($nodes, $plan["baseline"])) vfError("healthy_peer_required");
    $peers = array_keys($nodes);
    $peers = array_values(array_diff($peers, ["primary"]));
    foreach ($peers as $id) {
      vfId($id);
      if (empty($nodes[$id]["ready"])) vfError("healthy_peer_required");
    }
    return ["allowed" => true, "parallelReady" => true, "peers" => $peers];
  }
  return ["allowed" => true];
}
function vpVerifyHistoricalRuntime(string $sha): void
{
  require_once __DIR__ . "/verify-release-ci.php";
  $path = "/var/lib/quangit-release/aws-source/state.json";
  $info = @lstat($path);
  if (!$info || $info["uid"] !== 0 || ($info["mode"] & 0170077) !== 0100000 || $info["size"] > 262144) {
    vfError("exact_release_ci_required");
  }
  $journal = json_decode((string) file_get_contents($path, false, null, 0, 262145), true);
  if (($journal["rollback"] ?? false) !== true ||
      !in_array($journal["state"] ?? "", ["transitioning", "recovery_required"], true) ||
      $sha !== ($journal[$journal["state"] === "transitioning" ? "sha" : "old_runtime_sha"] ?? null) ||
      ($journal["backup"]["checksummed"] ?? false) !== true ||
      ($journal["backup"]["filesVerified"] ?? false) !== true ||
      !is_array($journal["rollbackSource"] ?? null)) {
    vfError("exact_release_ci_required");
  }
  try {
    releaseRollbackStatus($sha, $journal["rollbackSource"]);
  } catch (Throwable $error) {
    vfError("exact_release_ci_required");
  }
}

function vpVerifyBackupRecoveryRuntime(string $sha): void
{
  require_once __DIR__ . "/verify-release-ci.php";
  $path = "/var/lib/quangit-release/aws-source/state.json";
  $info = @lstat($path);
  if (!$info || $info["uid"] !== 0 || ($info["mode"] & 0170077) !== 0100000 || $info["size"] > 262144) {
    vfError("exact_release_ci_required");
  }
  $fence = json_decode((string) file_get_contents($path, false, null, 0, 262145), true);
  if (($fence["state"] ?? "") !== "backup_recovery_required" ||
      !preg_match('/^[a-f0-9]{32}$/D', $fence["recoveryJob"] ?? "") ||
      ($fence["recoveryRuntimeSha"] ?? "") !== $sha ||
      empty(releaseBackupRecoveryStatus($sha)["verified"])) {
    vfError("exact_release_ci_required");
  }
}

function vpRelease(string $action, string $mode = ""): array
{
  $profile = vpProfile();
  $plan = vpTrafficPlan();
  if ($plan && (empty($profile["ingressActive"]) || $mode !== "")) vfError("healthy_peer_required");
  // Prepared clusters must follow successful primary deploys before first join.
  if (!$profile || (empty($profile["ingressActive"]) && $action !== "end")) {
    return ["configured" => false];
  }
  if ($action === "begin") {
    vpDeployGate();
    $lease = vfRead(vpRoot() . "/lease.json");
    if (($lease["expiresAt"] ?? 0) > time()) {
      vfError("fleet_operation_in_progress");
    }
    $ready = vpProbes($profile);
    $peers = array_filter($ready, fn($node) => ($node["id"] ?? "") !== "primary" && !empty($node["ready"]));
    if (!$peers && count($profile["nodes"] ?? []) > 0) {
      vfError("healthy_peer_required");
    }
    if ($plan && !vpBlueReady($ready, $plan["baseline"])) vfError("healthy_peer_required");
    unset($profile["traffic"]);
    $profile["primaryExcluded"] = count($peers) > 0;
  } elseif ($action === "end") {
    $runtime = vpRuntime();
    if (!empty($runtime["environment"]["SOURCE_EDITOR_DIGEST"]) || !empty($runtime["environment"]["SOURCE_EDITOR_BASE_SHA"])) {
      vpEditorSolo($profile);
      $profile["editorLocal"] = vpEditorRelease($runtime);
    } else {
      if ($mode === "historical") vpVerifyHistoricalRuntime($runtime["release"]["sha"]);
      elseif ($mode === "backup-recovery") vpVerifyBackupRecoveryRuntime($runtime["release"]["sha"]);
      else vpVerified($runtime["release"]["sha"]);
      unset($profile["editorLocal"]);
      $profile["primarySha"] = $runtime["release"]["sha"];
      $profile["release"] = $runtime["release"];
    }
    vpPrimaryReady($runtime);
    unset($profile["traffic"], $profile["promotedSha"]);
    $profile["primaryExcluded"] = false;
    if ($plan) return vpPromote($profile, $plan);
  } else {
    vfError("invalid_release_hook");
  }
  vfWrite(vpRoot() . "/profile.json", $profile);
  $result = vpTick();
  if ($action === "end" && !empty($profile["editorLocal"]) && !empty($profile["ingressActive"])
      && empty($result["nodes"]["primary"]["ready"])) {
    vfError("editor_local_primary_not_routed");
  }
  if ($action === "begin") {
    if ($plan && (!vpBlueReady($result["nodes"], $plan["baseline"]) ||
        !empty($result["nodes"]["primary"]["ready"]))) vfError("fallback_unverified");
    $runtime = vpRuntime();
    vfDrainContainer(vpOptions()["container"], $runtime["release"]["sha"]);
  }
  return $result;
}

function vpGithub(string $method, string $suffix, array $body = []): array
{
  // The repository is supplied by the host environment. The immutable
  // repository ID is validated elsewhere; here we only accept a well-formed
  // repository so owner transfers do not require code changes.
  $repository = getenv("UPDATE_GITHUB_REPOSITORY") ?: getenv("GITHUB_REPOSITORY") ?: "";
  if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~D', $repository)) {
    vfError("invalid_repository");
  }
  $file = getenv("UPDATE_GITHUB_TOKEN_FILE") ?: "/www/server/app-update/github-token";
  $token = is_file($file) ? trim((string) file_get_contents($file)) : "";
  if ($token === "" || preg_match('/[\r\n]/', $token)) {
    vfError("github_ci_token_missing");
  }
  $headers = "Accept: application/vnd.github+json\r\nUser-Agent: ISMD5-Fleet\r\nAuthorization: Bearer $token\r\nContent-Type: application/json\r\n";
  $options = ["method" => $method, "timeout" => 10, "ignore_errors" => true, "header" => $headers];
  if ($method === "POST") {
    $options["content"] = json_encode($body);
  }
  $context = stream_context_create(["http" => $options, "ssl" => ["verify_peer" => true, "verify_peer_name" => true]]);
  $raw = @file_get_contents(
    "https://api.github.com/repos/" . $repository . "/actions/workflows/deploy.yml/" . $suffix,
    false,
    $context,
  );
  $status = isset($http_response_header[0]) ? (int) explode(" ", $http_response_header[0])[1] : 0;
  if ($status < 200 || $status >= 300) {
    vfError($status === 401 || $status === 403 ? "github_deploy_permission_required" : "github_deploy_unavailable");
  }
  return $raw !== false && $raw !== "" ? (json_decode($raw, true) ?: []) : [];
}
function vpCatchup(): array
{
  $profile = vpProfile();
  $policy = vfRead(vpRoot() . "/policy.json");
  if (vpOptions()["environment"] !== "production" || empty($profile["ingressActive"]) || empty($policy["autoUpdate"])) {
    return ["state" => "paused"];
  }
  return vfLocked(vpRoot() . "/catchup.lock", function () {
    $path = vpRoot() . "/catchup.json";
    $last = vfRead($path);
    if (($last["checkedAt"] ?? 0) > time() - 60) {
      return $last;
    }
    $result = ["checkedAt" => time(), "state" => "checking"];
    try {
      if (!function_exists("fetchMain")) {
        vfError("existing_updater_required");
      }
      fetchMain();
      $target = git(["rev-parse", "origin/main"]);
      vfSha($target);
      $result["sha"] = $target;
      if (($profile = vpProfile()) && ($profile["release"]["sha"] ?? "") === $target) {
        $result["state"] = "current";
      } elseif (!releaseCiStatus($target)["verified"]) {
        $result["state"] = "awaiting_ci";
      } else {
        $runs = vpGithub("GET", "runs?head_sha=" . $target . "&per_page=100");
        $active = array_filter(
          $runs["workflow_runs"] ?? [],
          fn($run) => ($run["head_sha"] ?? "") === $target && !in_array($run["status"] ?? "", ["completed"], true),
        );
        if ($active) {
          $result["state"] = "pipeline_running";
        } elseif (($last["dispatchedAt"] ?? 0) > time() - 900 && ($last["sha"] ?? "") === $target) {
          $result["state"] = "pipeline_retry_cooldown";
        } else {
          vpGithub("POST", "dispatches", ["ref" => "main", "inputs" => ["sha" => $target]]);
          $result["state"] = "pipeline_dispatched";
          $result["dispatchedAt"] = time();
        }
      }
    } catch (Throwable $e) {
      $result["state"] = "blocked";
      $result["code"] = $e->getMessage();
    }
    if (!isset($result["dispatchedAt"]) && ($last["sha"] ?? "") === ($result["sha"] ?? "")) {
      $result["dispatchedAt"] = $last["dispatchedAt"] ?? null;
    }
    vfWrite($path, $result);
    return $result;
  });
}
function vpLease(string $action, array $input): array
{
  return vfLocked(vpRoot() . "/lease.lock", function () use ($action, $input) {
    vfFence(vpRoot() . "/fence.json", $input);
    $old = vfRead(vpRoot() . "/lease.json");
    if ($action === "lease-release") {
      if (!$old || ($old["operation"] ?? "") === $input["operation"]) {
        vfWrite(vpRoot() . "/lease.json", [
          "operation" => $input["operation"],
          "fence" => $input["fence"],
          "expiresAt" => 0,
          "released" => true,
        ]);
      }
      return ["released" => true];
    }
    if (!empty(vpProfile()["editorLocal"])) {
      vfError("editor_local_release_active");
    }
    if (
      !empty($old["released"]) &&
      ($old["operation"] ?? "") === $input["operation"] &&
      ($old["fence"] ?? 0) >= $input["fence"]
    ) {
      vfError("worker_lease_lost");
    }
    if (
      !empty($old["released"]) ||
      ($old["operation"] ?? "") !== $input["operation"] ||
      ($old["fence"] ?? 0) !== $input["fence"]
    ) {
      $deploy = fopen("/tmp/quangit-deploy.lock", "c");
      if (!$deploy || !flock($deploy, LOCK_EX | LOCK_NB)) {
        vfError("primary_deployment_in_progress");
      }
      flock($deploy, LOCK_UN);
      fclose($deploy);
    }
    if (($old["expiresAt"] ?? 0) > time() && ($old["operation"] ?? "") !== $input["operation"]) {
      vfError("fleet_operation_in_progress");
    }
    vfWrite(vpRoot() . "/lease.json", [
      "operation" => $input["operation"],
      "fence" => $input["fence"],
      "expiresAt" => time() + 120,
    ]);
    return ["renewed" => true];
  });
}
function vpDispatch(string $action, array $input): array
{
  if (in_array($action, ["lease-touch", "lease-release"], true)) {
    return vpLease($action, $input);
  }
  if ($action === "status") {
    $cached = vfRead(vpRoot() . "/status.json");
    if ($cached && strtotime($cached["checkedAt"] ?? "") > time() - 10) {
      return $cached;
    }
    return vpTick();
  }
  if ($action === "identity") {
    return ["machineId" => vfMachine()];
  }
  if ($action === "policy") {
    return vfLocked(vpRoot() . "/policy.lock", fn() => vpPolicy($input));
  }
  if ($action === "release-check") {
    $profile = vpProfile();
    $release = $profile["release"] ?? null;
    if ($release) {
      vpVerified($release["sha"]);
    }
    return [
      "release" => $release,
      "catchup" => vpCatchup(),
      "cluster" => array_diff_key($profile, array_flip(["ingress", "resources"])),
    ];
  }
  return vfLocked(vpRoot() . "/operation.lock", function () use ($action, $input) {
    if (in_array($action, ["prepare", "peer"], true) || ($action === "membership" && ($input["membership"] ?? "") === "join")) {
      if (!empty(vpProfile()["editorLocal"])) {
        vfError("editor_local_release_active");
      }
    }
    vfFence(vpRoot() . "/fence.json", $input);
    switch ($action) {
      case "prepare":
        return vpPrepare($input);
      case "helper-artifact":
        return vpHelperArtifact($input);
      case "probe":
        return vpProbe($input);
      case "suspend":
        return vpSuspend($input);
      case "cleanup-access":
        return vpCleanupAccess($input);
      case "suspend-candidate":
        return vpRetired($input, true);
      case "revoke-retired":
        return vpRetired($input);
      case "peer":
        return vpPeer($input);
      case "membership":
        return vpMember($input);
      case "revoke":
        return vpRevoke($input);
      default:
        vfError("action_not_allowed");
    }
  });
}
/** A small helper-only image derived exclusively from the CI-verified running image. */
function vpHelperArtifact(array $input): array
{
  $sha = vfSha($input["sha"] ?? null);
  $runtime = vpRuntime()["release"];
  if ($runtime["sha"] !== $sha || vfImageInfo(vfImage($runtime["image"]))["sha"] !== $sha) {
    vfError("helper_source_release_changed");
  }
  vpVerified($sha);
  $root = vpRoot() . "/helper-artifacts";
  vfDir($root);
  $receiptFile = $root . "/" . $sha . ".json";
  $receipt = vfRead($receiptFile);
  if ($receipt) {
    $image = vfImageInfo(vfImage($receipt["image"] ?? null));
    if (
      ($receipt["sourceImage"] ?? "") !== $runtime["image"] ||
      $image["sha"] !== $sha ||
      $image["layers"] !== ($receipt["layers"] ?? "") ||
      $image["configDigest"] !== ($receipt["configDigest"] ?? "")
    ) {
      vfError("helper_artifact_changed");
    }
    return $receipt;
  }
  $tag = VF_FLEET . "-helper:" . $sha;
  $existing = vfTry(fn() => vfExec(["docker", "image", "inspect", $tag, "--format", "{{.Id}}"]));
  if ($existing["state"] === "available") {
    $partial = vfImageInfo($existing["data"]);
    if (
      ($partial["config"]["Labels"][VF_LABEL . "helper-only"] ?? "") !== "true" ||
      ($partial["config"]["Labels"][VF_LABEL . "source-image"] ?? "") !== $runtime["image"] ||
      $partial["sha"] !== $sha
    ) {
      vfError("helper_artifact_receipt_required");
    }
    // A crash between import and the atomic receipt write can be rebuilt safely.
    // Docker's normal reference checks protect any image still in use.
    vfExec(["docker", "image", "rm", $tag]);
  }
  $staging = $root . "/.build-" . bin2hex(random_bytes(12));
  vfDir($staging . "/app/scripts");
  $container = VF_FLEET . "-helper-export-" . vfId($input["operation"] ?? null);
  $created = false;
  try {
    $old = vfTry(fn() => json_decode(vfExec(["docker", "inspect", $container]), true)[0]);
    if ($old["state"] === "available") {
      if (
        ($old["data"]["Config"]["Labels"][VF_LABEL . "helper-export"] ?? "") !== "true" ||
        ($old["data"]["Image"] ?? "") !== $runtime["image"] ||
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
      "--network=none",
      "--label",
      VF_LABEL . "helper-export=true",
      "--entrypoint=/bin/true",
      vfImage($runtime["image"]),
    ]);
    $created = true;
    $files = [];
    foreach (["vps-host-common.php", "vps-node-agent.php", "admin-operations-agent.php", "nginx-manager-host.py"] as $name) {
      $file = $staging . "/app/scripts/" . $name;
      vfExec(["docker", "cp", $container . ":/app/scripts/" . $name, $file]);
      if (!is_file($file) || is_link($file) || filesize($file) > 2097152) {
        vfError("invalid_helper_artifact");
      }
      if (substr($file, -3) === ".py") { vfExec(["python3", "-c", "import ast,sys; ast.parse(open(sys.argv[1]).read())", $file]); } else { vfExec(["php", "-l", $file]); }
      $files[$name] = hash_file("sha256", $file);
    }
    vfExec(["tar", "--owner=0", "--group=0", "-C", $staging, "-cf", $staging . "/helpers.tar", "app"]);
    $id = trim(
      vfExec(
        [
          "docker",
          "import",
          "--platform=linux/amd64",
          "--change",
          "ENV RELEASE_SHA=" . $sha,
          "--change",
          "USER 0:0",
          "--change",
          "WORKDIR /app",
          "--change",
          "LABEL " . VF_LABEL . "helper-only=true",
          "--change",
          "LABEL " . VF_LABEL . "source-image=" . $runtime["image"],
          $staging . "/helpers.tar",
          $tag,
        ],
        60,
      ),
    );
    $image = vfImageInfo(vfImage($id));
    $receipt = [
      "sha" => $sha,
      "image" => $image["id"],
      "layers" => $image["layers"],
      "configDigest" => $image["configDigest"],
      "sizeBytes" => $image["sizeBytes"],
      "architecture" => $image["architecture"],
      "helperOnly" => true,
      "sourceImage" => $runtime["image"],
      "files" => $files,
    ];
    vfWrite($receiptFile, $receipt);
    return $receipt;
  } finally {
    if ($created) {
      vfTry(fn() => vfExec(["docker", "rm", $container]));
    }
    vfExec(["rm", "-rf", "--", $staging]);
  }
}
function vpMain(): void
{
  $arg = $GLOBALS["argv"][1] ?? "";
  if (!getenv("SSH_ORIGINAL_COMMAND") && $arg === "--prepare-proxy") {
    vpPrepareProxy();
    return;
  }
  if (!getenv("SSH_ORIGINAL_COMMAND") && $arg === "--watch") {
    while (true) {
      try {
        vpTick(true);
      } catch (Throwable $e) {
        vfWrite(vpRoot() . "/watch-error.json", ["code" => $e->getMessage(), "at" => gmdate("c")]);
      }
      sleep(5);
    }
    return;
  }
  if (!getenv("SSH_ORIGINAL_COMMAND") && $arg === "--gate") {
    $mode = $GLOBALS["argv"][2] ?? "";
    if (!in_array($mode, ["", "editor-local"], true)) {
      vfError("command_not_allowed");
    }
    echo json_encode(vfLocked(vpRoot() . "/operation.lock", fn() => vpDeployGate($mode === "editor-local"))) . "\n";
    return;
  }
  if (!getenv("SSH_ORIGINAL_COMMAND") && $arg === "--release") {
    $action = $GLOBALS["argv"][2] ?? "";
    $mode = $GLOBALS["argv"][3] ?? "";
    if ($mode !== "" && (!in_array($mode, ["historical", "backup-recovery"], true)
        || $action !== "end" || posix_geteuid() !== 0)) {
      vfError("command_not_allowed");
    }
    echo json_encode(vfLocked(vpRoot() . "/operation.lock", fn() => vpRelease($action, $mode))) . "\n";
    return;
  }
  $command = trim((string) getenv("SSH_ORIGINAL_COMMAND"));
  if (!preg_match('/^vps-primary ([a-z-]{3,32})$/D', $command, $match)) {
    vfError("command_not_allowed");
  }
  $input = json_decode((string) file_get_contents("php://stdin", false, null, 0, 196609), true);
  if (!is_array($input)) {
    vfError("invalid_input");
  }
  if ($match[1] === "image-export") {
    $sha = vfSha($input["sha"] ?? null);
    $image = vfImageInfo(vfImage($input["image"] ?? null));
    if (
      $image["sha"] !== $sha ||
      $image["layers"] !== ($input["layers"] ?? "") ||
      $image["configDigest"] !== ($input["configDigest"] ?? "")
    ) {
      vfError("artifact_content_mismatch");
    }
    vpVerified($sha);
    if (!empty($input["helperOnly"])) {
      $helper = vpHelperArtifact($input);
      if (
        $helper["image"] !== $image["id"] ||
        $helper["layers"] !== $image["layers"] ||
        $helper["configDigest"] !== $image["configDigest"]
      ) {
        vfError("helper_artifact_changed");
      }
    }
    $tag = VF_FLEET . ":" . $sha;
    vfExec(["docker", "image", "tag", $image["id"], $tag]);
    $p = proc_open(
      ["timeout", "900", "docker", "image", "save", $tag],
      [0 => ["file", "/dev/null", "r"], 1 => STDOUT, 2 => ["file", "/dev/null", "a"]],
      $pipes,
    );
    if (!is_resource($p) || proc_close($p) !== 0) {
      vfError("image_export_failed");
    }
    return;
  }
  echo json_encode(vpDispatch($match[1], $input), JSON_UNESCAPED_SLASHES) . "\n";
}
if (realpath((string) ($_SERVER["SCRIPT_FILENAME"] ?? "")) === __FILE__) {
  try {
    vpMain();
  } catch (Throwable $e) {
    echo json_encode([
      "error" => ["code" => substr($e->getMessage(), 0, 120), "detail" => isset($e->detail) ? $e->detail : ""],
    ]) . "\n";
    exit(1);
  }
}
