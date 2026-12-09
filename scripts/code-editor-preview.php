<?php
declare(strict_types=1);

require_once __DIR__ . '/code-editor-publish.php';
require_once __DIR__ . '/admin-operations-agent.php';
require_once __DIR__ . '/admin-operations-source.php';
require_once __DIR__ . '/code-editor-preview-setup.php';

function editorPreviewSettings(): array {
    $config = aoConfig();
    $origin = $config['editorPreviewOrigin'] ?? '';
    $accounts = $config['editorPreviewAccounts'] ?? [];
    if (($config['editorPreviewEnabled'] ?? false) !== true) {
        $managed = editorPreviewManaged();
        if (($managed['origin'] ?? '') === EDITOR_PREVIEW_ORIGIN && is_array($managed['accounts'] ?? null))
            return ['origin' => EDITOR_PREVIEW_ORIGIN, 'accounts' => $managed['accounts'], 'managed' => true];
    }
    if (($config['editorPreviewEnabled'] ?? false) !== true
        || !is_string($origin) || !preg_match('~^https://[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$~D', $origin)
        || !is_array($accounts) || !$accounts) return [];
    return ['origin' => $origin, 'accounts' => $accounts];
}

function editorPreviewPath(string $name): bool {
    return editorPath($name) && !preg_match('~(?:^|/)\.~', $name)
        && preg_match('~^(?:(?:app|server|instrumentation)\.(?:js|mjs|cjs)|'
            . '(?:services|routers|middleware|models)/.+\.(?:js|mjs|cjs)|views/.+\.ejs|'
            . '(?:public|admin-assets)/.+\.(?:css|js|mjs))$~D', $name) === 1;
}

function editorPreviewBackend(array $files): array {
    $hashes = [];
    foreach ($files as $file) {
        $path = $file['path'];
        if (!preg_match('~^(?:views|public|admin-assets)/~D', $path))
            $hashes[$path] = hash('sha256', $file['base64'] ?? 'deleted');
    }
    ksort($hashes);
    return $hashes;
}

function editorPreviewSwitch(string $seed, string $target): void {
    if (!preg_match('/^(?:base|[a-f0-9]{64})$/D', $target)) throw new RuntimeException('preview_invalid_revision');
    $link = $seed . '/next-' . bin2hex(random_bytes(8));
    if (!symlink($target, $link)) throw new RuntimeException('preview_switch_failed');
    if (!rename($link, $seed . '/current')) {
        unlink($link);
        throw new RuntimeException('preview_switch_failed');
    }
}

function editorPreviewApp(array $record): array {
    $name = aoStageNames($record['id'])['app'];
    $app = json_decode(aoCommand(['docker', 'inspect', $name], 25, 262144), true)[0] ?? [];
    if (($app['Config']['Labels']['quangit.operations.stage'] ?? '') !== $record['id']
        || (($app['NetworkSettings']['Networks'] ?? [])[aoStageNames($record['id'])['network']]['IPAddress'] ?? '') !== $record['address']) {
        throw new RuntimeException('preview_identity_changed');
    }
    aoStagePreviewFirewall($record['id'], 'apply');
    return $app;
}

function editorPreviewWait(array $record, string $boot): array {
    $deadline = microtime(true) + (empty($record['revision']) ? 125 : 65);
    do {
        $state = aoStageState($record);
        if ($state['status'] === 'ready' && ($state['health']['data']['preview']['boot'] ?? '') === $boot) return $state;
        if ($state['status'] === 'failed') break;
        usleep(1000000);
    } while (microtime(true) < $deadline);
    throw new RuntimeException('preview_not_ready');
}

function editorPreviewSource(array $input): array {
    $base = $input['baseSha'] ?? '';
    $runtime = $input['runtimeSha'] ?? '';
    $digest = $input['runtimeDigest'] ?? '';
    if (!is_string($base) || !preg_match('/^[a-f0-9]{40}$/D', $base) || $base !== aoGit(['rev-parse', 'HEAD'])
        || !is_string($runtime) || !preg_match('/^[a-f0-9]{40}$/D', $runtime) || !is_string($digest))
        throw new RuntimeException('publish_stale');
    if ($runtime === $base && $digest === '') return ['sha' => $base, 'previewRuntimeSha' => $runtime, 'previewRuntimeDigest' => ''];
    if (!preg_match('/^[a-f0-9]{64}$/D', $digest) || !function_exists('updateRuntimeSha'))
        throw new RuntimeException('publish_stale');
    $identity = json_decode(updateRuntimeSha(true), true);
    if (($identity['source'] ?? '') !== 'editor' || ($identity['releaseSha'] ?? '') !== $runtime
        || ($identity['gitBaseSha'] ?? '') !== $base || ($identity['sourceDigest'] ?? '') !== $digest
        || aoGit(['rev-parse', $runtime . '^']) !== $base)
        throw new RuntimeException('publish_stale');
    return ['sha' => $base, 'previewRuntimeSha' => $runtime, 'previewRuntimeDigest' => $digest];
}

function editorPreviewSync(array $record, array $input): array {
    $revision = $input['revision'] ?? '';
    if (!is_string($revision) || !preg_match('/^[a-f0-9]{64}$/D', $revision)) throw new RuntimeException('preview_invalid_revision');
    $files = $input['files'] ?? null;
    if (!is_array($files)) throw new RuntimeException('publish_limit');
    if ($files) $files = editorFiles(['files' => $files], $record['sha']);
    foreach ($files as $file) if (!editorPreviewPath($file['path'])) throw new RuntimeException('publish_path');
    $seed = aoStageBase() . '/' . $record['id'] . '/seed';
    $old = readlink($seed . '/current');
    if (!is_string($old) || !preg_match('/^(?:base|[a-f0-9]{64})$/D', $old) || $old !== ($record['previewTarget'] ?? 'base'))
        throw new RuntimeException('preview_state_changed');
    $currentBoot = $record['previewBoot'] ?? 'base';
    if (($record['revision'] ?? '') === $revision) return editorPreviewWait($record, $currentBoot);
    if (!$files && $old === 'base') {
        $state = editorPreviewWait($record, $currentBoot);
        $state['revision'] = $revision;
        aoWrite(aoState() . '/stage-' . $record['id'] . '.json', $state);
        return $state;
    }
    $candidate = $seed . '/' . $revision;
    if (is_dir($candidate)) aoCommand(['rm', '-rf', '--', $candidate], 6);
    $backend = editorPreviewBackend($files);
    $boot = $backend ? hash('sha256', json_encode($backend, JSON_THROW_ON_ERROR)) : 'base';
    $restart = $boot !== $currentBoot;
    if (empty($record['revision'])) editorPreviewApp($record);
    $receipt = aoState() . '/stage-' . $record['id'] . '.json';
    $switched = false;
    try {
        aoCommand(['cp', '-al', $seed . '/base', $candidate], 20);
        $mask = umask(0022);
        try { editorApply($candidate, $files, true); }
        finally { umask($mask); }
        $check = [];
        foreach ($files as $file) {
            if ($file['base64'] === null) continue;
            if (substr($file['path'], -4) !== '.ejs' &&
                (!$restart || preg_match('~^(?:views|public|admin-assets)/~D', $file['path']))) continue;
            $before = $seed . '/' . $old . '/' . $file['path'];
            $after = $candidate . '/' . $file['path'];
            if (!is_file($before) || hash_file('sha256', $before) !== hash_file('sha256', $after)) $check[] = $file['path'];
        }
        if ($check) {
            // The validator listens only on this private staging network and is
            // deliberately absent from the browser gateway's fixed upstream.
            $payload = json_encode(['revision' => $revision, 'paths' => $check], JSON_THROW_ON_ERROR);
            $context = stream_context_create(['http' => ['method' => 'POST', 'timeout' => 15,
                'header' => "Content-Type: application/json\r\n", 'content' => $payload, 'follow_location' => 0]]);
            $response = @file_get_contents('http://' . $record['address'] . ':3002/check', false, $context, 0, 1024);
            if ($response === false || (json_decode($response, true)['revision'] ?? '') !== $revision)
                throw new RuntimeException('preview_invalid_source');
        }
        $marker = json_encode(['boot' => $boot, 'files' => array_keys($backend)], JSON_THROW_ON_ERROR);
        if (file_put_contents($candidate . '/.preview-node.json', $marker) === false ||
            !chmod($candidate . '/.preview-node.json', 0644)) throw new RuntimeException('preview_state_changed');
        editorPreviewSwitch($seed, $revision);
        $switched = true;
        $state = editorPreviewWait($record, $boot);
        $state['revision'] = $revision;
        $state['previewTarget'] = $revision;
        $state['previewBoot'] = $boot;
        aoWrite($receipt, $state);
    } catch (Throwable $error) {
        if ($switched) {
            try {
                editorPreviewSwitch($seed, $old);
                editorPreviewWait($record, $currentBoot);
            } catch (Throwable $ignored) {
                throw new RuntimeException('preview_recovery_required');
            }
        }
        if (is_dir($candidate)) aoTry(fn() => aoCommand(['rm', '-rf', '--', $candidate], 6));
        if ($old === 'base' && empty($record['revision'])) throw $error;
        throw new RuntimeException('preview_previous_restored', 0, $error);
    }
    if ($old !== 'base' && $old !== $revision) aoTry(fn() => aoCommand(['rm', '-rf', '--', $seed . '/' . $old], 6));
    return $state;
}

function editorPreview(string $id, string $action, array $input): array {
    if (in_array($action, ['provision-check', 'provision-status', 'provision'], true)) return editorPreviewSetup($action, $input);
    $id = aoToken($id);
    $settings = editorPreviewSettings();
    $account = $input['account'] ?? '';
    $owner = aoToken($input['owner'] ?? null);
    if (!$settings || !is_string($account) || !in_array($account, $settings['accounts'], true))
        return ['enabled' => false];
    if ($action === 'config') return ['enabled' => true, 'origin' => $settings['origin']];
    return aoStageGuard($id, function () use ($settings, $id, $owner, $action, $input) {
        $receipt = aoState() . '/stage-' . $id . '.json';
        $record = aoRead($receipt);
        if ($record && (($record['owner'] ?? '') !== $owner || ($record['previewOrigin'] ?? '') !== $settings['origin']))
            throw new RuntimeException('staging_owner');
        if ($action === 'start') {
            $source = editorPreviewSource($input);
            $lock = fopen(aoState() . '/editor-preview.lock', 'c');
            if (!$lock || !flock($lock, LOCK_EX)) throw new RuntimeException('staging_lock');
            try {
                foreach (glob(aoState() . '/stage-*.json') ?: [] as $file) {
                    $other = aoRead($file);
                    if (!empty($other['previewOrigin']) && ($other['id'] ?? '') !== $id
                        && ($other['status'] ?? '') !== 'stopped') throw new RuntimeException('preview_capacity');
                }
                $pins = !empty($settings['managed']) ? editorPreviewPins($source['sha']) : [];
                $record = aoStageStart(['id' => $id, 'owner' => $owner, 'sha' => $source['sha'], 'ttlSeconds' => 1800], $settings['origin'], $pins);
                if (isset($record['previewRuntimeSha']) && ($record['previewRuntimeSha'] !== $source['previewRuntimeSha']
                    || $record['previewRuntimeDigest'] !== $source['previewRuntimeDigest']))
                    throw new RuntimeException('publish_stale');
                $record = array_merge($record, $source);
                aoWrite($receipt, $record);
            } finally {
                flock($lock, LOCK_UN); fclose($lock);
            }
        } elseif (!$record) {
            return ['enabled' => true, 'status' => 'stopped'];
        }
        if ($action === 'stop') {
            $record['expiresAtUnix'] = time();
            aoWrite($receipt, $record);
            $record = aoStageStop($record);
        }
        elseif ($action === 'state') $record = aoStageState($record);
        elseif (in_array($action, ['start', 'sync'], true)) {
            if (($record['expiresAtUnix'] ?? 0) <= time() || $record['status'] === 'stopped') throw new RuntimeException('preview_expired');
            if (($input['baseSha'] ?? '') !== $record['sha']
                || ($input['runtimeSha'] ?? '') !== ($record['previewRuntimeSha'] ?? '')
                || ($input['runtimeDigest'] ?? '') !== ($record['previewRuntimeDigest'] ?? ''))
                throw new RuntimeException('publish_stale');
            $record = editorPreviewSync($record, $input);
        } else throw new RuntimeException('command_not_allowed');

        return array_intersect_key($record, array_flip(['id', 'sha', 'status', 'expiresAtUnix', 'address', 'revision']))
            + ['enabled' => true, 'origin' => $settings['origin']];
    });
}
