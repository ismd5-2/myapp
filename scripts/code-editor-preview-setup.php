<?php
declare(strict_types=1);

// The host and the web container must provision the same reviewed DNS zone.
function editorPreviewTarget(string $file): array {
    $target = !is_link($file) && is_file($file) ? json_decode((string)file_get_contents($file, false, null, 0, 4097), true) : null;
    $zone = $target['zoneName'] ?? '';
    $origin = $target['managedOrigin'] ?? '';
    $host = is_string($origin) ? substr($origin, 8) : '';
    if (!is_string($zone) || !is_string($origin) || !str_starts_with($origin, 'https://') ||
        strlen($host) > 253 || !preg_match('~^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$~D', $host) ||
        !str_contains($zone, '.') || !str_ends_with($host, '.' . $zone) ||
        ($target['adminOrigin'] ?? null) !== 'https://' . $zone) throw new RuntimeException('preview_setup_host');
    return $target;
}
$previewTarget = editorPreviewTarget((defined('APP_DIR') ? APP_DIR : dirname(__DIR__)) . '/ops/code-editor-preview-target.json');
define('EDITOR_PREVIEW_DOMAIN', substr($previewTarget['managedOrigin'], 8));
define('EDITOR_PREVIEW_ORIGIN', $previewTarget['managedOrigin']);
define('EDITOR_PREVIEW_ADMIN_ORIGIN', $previewTarget['adminOrigin']);
unset($previewTarget);
const EDITOR_PREVIEW_MARKER = '# Managed by ISMD5 Code Editor Preview';
define('EDITOR_PREVIEW_NAMESPACE', is_file('/etc/nginx/conf.d/quangit-code-editor-preview.conf') ? 'quangit' : 'ismd5');
define('EDITOR_PREVIEW_VHOST', '/etc/nginx/conf.d/' . EDITOR_PREVIEW_NAMESPACE . '-code-editor-preview.conf');
define('EDITOR_PREVIEW_WEBROOT', '/var/lib/' . EDITOR_PREVIEW_NAMESPACE . '-code-editor-acme');
define('EDITOR_PREVIEW_CERT', '/etc/letsencrypt/live/' . EDITOR_PREVIEW_DOMAIN);

function editorPreviewManaged(): array {
    return aoRead(aoState() . '/editor-preview-managed.json');
}

function editorPreviewPins(string $sha): array {
    $containers = aoCommand(['docker', 'ps', '-q', '--filter', 'label=com.docker.compose.project=quangitpro',
        '--filter', 'label=com.docker.compose.service=app', '--filter', 'health=healthy'], 10);
    if (!preg_match('/^[a-f0-9]{12,64}$/D', $containers)) throw new RuntimeException('preview_setup_runtime');
    $running = json_decode(aoCommand(['docker', 'inspect', $containers, '--format', '{{json .Image}}'], 10), true);
    $identity = json_decode(updateRuntimeSha(true), true);
    if (!is_string($running) || !preg_match('/^sha256:[a-f0-9]{64}$/D', $running)
        || ($identity['gitBaseSha'] ?? $identity['releaseSha'] ?? '') !== $sha)
        throw new RuntimeException('preview_setup_runtime');
    $digest = aoLockDigest(aoCommand(['docker', 'exec', $containers, 'cat', '/app/package-lock.json'], 15, 4194304));
    if ($digest !== aoLockDigest(aoGitFile($sha, 'package-lock.json', true)['content']))
        throw new RuntimeException('preview_setup_runtime');
    return ['stagingImage' => $running, 'stagingLockSha256' => $digest];
}

function editorPreviewOwn(string $file): void {
    if (is_link($file) || (file_exists($file) && (!is_file($file) || fileowner($file) !== 0
        || !preg_match('/^# Managed by (?:ISMD5|QuangIT) Code Editor Preview$/m', (string) file_get_contents($file, false, null, 0, 100)))))
        throw new RuntimeException('preview_setup_conflict');
}

function editorPreviewPut(string $file, string $content, int $mode = 0644): void {
    $new = tempnam(dirname($file), '.ismd5-preview-');
    if ($new === false) throw new RuntimeException('preview_setup_host');
    try {
        if (!chmod($new, $mode) || file_put_contents($new, $content) === false || !rename($new, $file))
            throw new RuntimeException('preview_setup_host');
    } finally {
        if (is_file($new)) unlink($new);
    }
}

function editorPreviewNginx(string $content): void {
    $old = is_file(EDITOR_PREVIEW_VHOST) ? file_get_contents(EDITOR_PREVIEW_VHOST) : null;
    if ($old === $content) return;
    editorPreviewPut(EDITOR_PREVIEW_VHOST, $content);
    try {
        aoCommand(['nginx', '-t'], 10);
        aoCommand(['systemctl', 'reload', 'nginx'], 12);
    } catch (Throwable $error) {
        if ($old === null) unlink(EDITOR_PREVIEW_VHOST);
        elseif (is_string($old)) editorPreviewPut(EDITOR_PREVIEW_VHOST, $old);
        aoTry(fn() => aoCommand(['systemctl', 'reload', 'nginx'], 12));
        throw new RuntimeException('preview_setup_nginx');
    }
}

function editorPreviewSetup(string $action, array $input): array {
    $account = $input['account'] ?? '';
    if (!is_string($account) || !preg_match('/^[a-f0-9]{24}$/D', $account)
        || ($input['origin'] ?? '') !== EDITOR_PREVIEW_ORIGIN || !function_exists('updateRuntimeSha'))
        throw new RuntimeException('preview_setup_forbidden');
    $job = $input['job'] ?? '';
    $attempt = $input['attempt'] ?? 0;
    if ($action !== 'provision-check' && (!is_string($job) || !preg_match('/^[a-f0-9]{24}$/D', $job)
        || !is_int($attempt) || $attempt < 1 || $attempt > 10))
        throw new RuntimeException('preview_setup_forbidden');
    $file = aoState() . '/editor-preview-setup-progress.json';
    if ($action === 'provision-status') {
        $receipt = aoRead($file);
        return ($receipt['job'] ?? '') === $job && ($receipt['account'] ?? '') === $account
            && ($receipt['attempt'] ?? 0) === $attempt
            ? array_intersect_key($receipt, array_flip(['step', 'error'])) : [];
    }
    $lock = fopen(aoState() . '/editor-preview-setup.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('preview_setup_busy');
    $step = 'host';
    $report = function (string $next, string $error = '') use ($action, $file, $job, $account, $attempt, &$step): void {
        $step = $next;
        if ($action === 'provision') aoWrite($file, compact('job', 'account', 'attempt', 'step', 'error'));
    };
    try {
        return editorPreviewConfigure($action, $account, $report);
    } catch (Throwable $error) {
        $message = $error->getMessage();
        $code = preg_match('/^preview_setup_(?:conflict|https|nginx|runtime|host|images|certificate|gateway|access)$/D', $message)
            ? $message : 'preview_setup_' . $step;
        $report($step, $code);
        throw new RuntimeException($code);
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function editorPreviewConfigure(string $action, string $account, callable $report): array {
    $gateway = '/etc/systemd/system/' . EDITOR_PREVIEW_NAMESPACE . '-code-editor-preview-gateway.service';
    $reaper = '/etc/systemd/system/' . EDITOR_PREVIEW_NAMESPACE . '-code-editor-preview-reaper';
    $env = '/etc/' . EDITOR_PREVIEW_NAMESPACE . '/code-editor-preview.env';
    $renewal = '/etc/letsencrypt/renewal-hooks/deploy/' . EDITOR_PREVIEW_NAMESPACE . '-code-editor-preview';
    foreach ([EDITOR_PREVIEW_VHOST, $env, $gateway, $reaper . '.service', $reaper . '.timer', $renewal] as $file)
        editorPreviewOwn($file);
    $nginx = aoCommand(['nginx', '-T'], 12, 2097152);
    $expected = preg_quote(EDITOR_PREVIEW_DOMAIN, '~');
    preg_match_all('~^[ \t]*server_name[ \t]+[^;]*\b' . $expected . '(?=[\s;])[^;]*;~m', $nginx, $servers);
    if (count($servers[0]) > (is_file(EDITOR_PREVIEW_VHOST) ? 2 : 0)
        || (is_dir(EDITOR_PREVIEW_CERT) && !is_file(EDITOR_PREVIEW_VHOST)))
        throw new RuntimeException('preview_setup_conflict');
    if (!is_executable('/usr/bin/node') || !is_executable('/usr/bin/certbot') ||
        !is_dir(dirname(EDITOR_PREVIEW_VHOST)) || !is_file(RUNTIME_DIR . '/code-editor-preview-gateway.cjs'))
        throw new RuntimeException('preview_setup_host');
    aoCommand(['systemctl', 'is-active', 'certbot.timer'], 5);
    $sha = aoGit(['rev-parse', 'HEAD']);
    editorPreviewPins($sha);
    if ($action === 'provision-check') return ['ready' => true];

    if (is_link(EDITOR_PREVIEW_WEBROOT)) throw new RuntimeException('preview_setup_conflict');
    if (!is_dir(EDITOR_PREVIEW_WEBROOT) && !mkdir(EDITOR_PREVIEW_WEBROOT, 0755))
        throw new RuntimeException('preview_setup_host');
    $http = EDITOR_PREVIEW_MARKER . "\nserver {\n    listen 80;\n    server_name " . EDITOR_PREVIEW_DOMAIN . ";\n"
        . "    location ^~ /.well-known/acme-challenge/ { root " . EDITOR_PREVIEW_WEBROOT . "; }\n"
        . "    location / { return 404; }\n}\n";
    $template = static fn(string $file): string => aoGitFile($sha, 'deploy/' . $file, true)['content'] ?? '';
    $report('images');
    foreach (['mongo:7', 'redis:8-alpine'] as $image) {
        if (aoTry(fn() => aoCommand(['docker', 'image', 'inspect', $image, '--format', '{{.Id}}'], 8))['state'] !== 'available')
            aoCommand(['docker', 'pull', $image], 45);
    }
    $report('certificate');
    $cert = EDITOR_PREVIEW_CERT . '/fullchain.pem';
    $hasCertificate = is_file($cert) && aoTry(fn() =>
        aoCommand(['openssl', 'x509', '-in', $cert, '-noout', '-checkend', '86400'], 8))['state'] === 'available';
    if (!is_file($cert)) editorPreviewNginx($http);
    if (!$hasCertificate) {
        editorPreviewAcmeReachable();
        aoCommand(['/usr/bin/certbot', 'certonly', '--webroot', '-w', EDITOR_PREVIEW_WEBROOT,
            '--non-interactive', '--agree-tos', '--register-unsafely-without-email', '--cert-name',
            EDITOR_PREVIEW_DOMAIN, '-d', EDITOR_PREVIEW_DOMAIN, '--keep-until-expiring'], 95);
    }
    aoCommand(['openssl', 'x509', '-in', $cert, '-noout', '-checkend', '86400'], 8);
    $report('gateway');
    if (!is_dir(dirname($env)) && !mkdir(dirname($env), 0755)) throw new RuntimeException('preview_setup_gateway');
    if (!is_dir(dirname($renewal)) && !mkdir(dirname($renewal), 0755, true)) throw new RuntimeException('preview_setup_host');
    editorPreviewPut($env, EDITOR_PREVIEW_MARKER . "\nEDITOR_PREVIEW_ADMIN_ORIGIN=" . EDITOR_PREVIEW_ADMIN_ORIGIN . "\n"
        . 'EDITOR_PREVIEW_ORIGIN=' . EDITOR_PREVIEW_ORIGIN . "\n", 0600);
    foreach ([$gateway, $reaper . '.service', $reaper . '.timer'] as $destination) {
        $templateName = preg_replace('/^quangit-/', 'ismd5-', basename($destination));
        $body = $template($templateName . '.example');
        if (EDITOR_PREVIEW_NAMESPACE !== 'ismd5') $body = str_replace('ismd5', EDITOR_PREVIEW_NAMESPACE, $body);
        if ($body === '') throw new RuntimeException('preview_setup_host');
        editorPreviewPut($destination, EDITOR_PREVIEW_MARKER . "\n" . $body);
    }
    $tls = $template('nginx.code-editor-preview.conf.example');
    if ($tls === '' || strpos($tls, 'editor-preview.example.com') === false)
        throw new RuntimeException('preview_setup_host');
    aoCommand(['systemctl', 'daemon-reload'], 12);
    aoCommand(['systemctl', 'enable', '--now', basename($gateway), basename($reaper) . '.timer'], 15);
    editorPreviewNginx($http . str_replace('editor-preview.example.com', EDITOR_PREVIEW_DOMAIN, $tls));
    editorPreviewPut($renewal, "#!/bin/sh\n" . EDITOR_PREVIEW_MARKER . "\n"
        . '[ "$RENEWED_LINEAGE" = "' . EDITOR_PREVIEW_CERT . '" ] || exit 0' . "\nnginx -t && systemctl reload nginx\n", 0755);
    $report('https');
    editorPreviewVerifyHttps(['--resolve', EDITOR_PREVIEW_DOMAIN . ':443:127.0.0.1']);
    editorPreviewVerifyHttps([]);
    $report('access');
    $managed = editorPreviewManaged();
    $accounts = array_unique(array_merge($managed['accounts'] ?? [], [$account]));
    aoWrite(aoState() . '/editor-preview-managed.json', ['origin' => EDITOR_PREVIEW_ORIGIN, 'accounts' => array_values($accounts)]);
    return ['ready' => true];
}

function editorPreviewVerifyHttps(array $connection): void {
    $command = array_merge(['curl', '--noproxy', '*', '--max-time', '5', '-sS', '-D', '-', '-o', '/dev/null'],
        $connection, [EDITOR_PREVIEW_ORIGIN . '/']);
    for ($attempt = 0; $attempt < 4; $attempt++) {
        $result = aoTry(fn() => aoCommand($command, 6));
        $headers = $result['data'] ?? '';
        if (preg_match('~^HTTP/\S+ 403\b~m', $headers) && preg_match('~^x-(?:ismd5|quangit)-preview: gateway\r?$~mi', $headers)
            && preg_match('~^cache-control: [^\r\n]*\bno-store\b~mi', $headers)) return;
        if ($attempt < 3) sleep(2);
    }
    throw new RuntimeException('preview_setup_https');
}

function editorPreviewAcmeReachable(): void {
    $directory = EDITOR_PREVIEW_WEBROOT . '/.well-known/acme-challenge';
    if (!is_dir($directory) && !mkdir($directory, 0755, true)) throw new RuntimeException('preview_setup_https');
    if (realpath($directory) !== $directory) throw new RuntimeException('preview_setup_conflict');
    $name = bin2hex(random_bytes(16));
    $body = bin2hex(random_bytes(16));
    $file = $directory . '/' . $name;
    editorPreviewPut($file, $body);
    try {
        $response = aoCommand(['curl', '--noproxy', '*', '--max-time', '8', '-fsS',
            'http://' . EDITOR_PREVIEW_DOMAIN . '/.well-known/acme-challenge/' . $name], 10);
        if ($response !== $body) throw new RuntimeException('preview_setup_https');
    } finally {
        unlink($file);
    }
}
