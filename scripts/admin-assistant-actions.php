<?php
declare(strict_types=1);

/** Fixed TTS target only. Durable receipts prevent duplicate execution after disconnect. */
function adminAssistantRestartTts(string $id, string $sha, string $containerId): array
{
    if (!preg_match('/^[a-f0-9]{24}$/', $id) || !preg_match('/^[a-f0-9]{40}$/', $sha) || !preg_match('/^[a-f0-9]{12}$/', $containerId)) {
        throw new RuntimeException('invalid_assistant_action');
    }
    $dir = STATE_DIR . '/assistant-actions';
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    $lock = fopen($dir . '/tts.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        return ['status' => 'failed', 'code' => 'host_busy'];
    }
    try {
        $file = $dir . '/' . $id . '.json';
        $prior = readJson($file);
        if ($prior) {
            if (($prior['status'] ?? '') === 'running') {
                $prior['status'] = 'unknown';
                $prior['code'] = 'interrupted';
            }
            return $prior;
        }
        if (git(['rev-parse', 'HEAD']) !== $sha) {
            return ['status' => 'failed', 'code' => 'release_changed'];
        }
        $target = 'quangit-kokoro-vi-api';
        $actualId = command(['timeout', '3', 'docker', 'inspect', '--format', '{{.Id}}', $target]);
        if (substr($actualId, 0, 12) !== $containerId) return ['status' => 'failed', 'code' => 'target_changed'];
        $state = json_decode(command(['timeout', '3', 'docker', 'inspect', '--format',
            '{{json .State}}', $target]), true);
        $image = command(['timeout', '3', 'docker', 'inspect', '--format', '{{.Config.Image}}', $target]);
        if (strpos($image, $target . ':') !== 0 || !is_array($state)) {
            return ['status' => 'failed', 'code' => 'target_mismatch'];
        }
        $receipt = ['status' => 'running', 'target' => $target, 'startedAt' => gmdate('c')];
        writeJson($file, $receipt); // Written before mutation, never replay this ID.
        try {
            command(['timeout', '18', 'docker', 'restart', '--time', '5', $target]);
            $after = json_decode(command(['timeout', '3', 'docker', 'inspect', '--format',
                '{{json .State}}', $target]), true);
            $receipt['status'] = ($after['Running'] ?? false) ? 'succeeded' : 'failed';
            $receipt['code'] = 'restart_returned';
            $receipt['state'] = $after['Status'] ?? 'unknown';
            $receipt['health'] = $after['Health']['Status'] ?? 'unknown';
        } catch (Throwable $error) {
            $receipt['status'] = 'unknown';
            $receipt['code'] = 'outcome_unknown';
        }
        $receipt['finishedAt'] = gmdate('c');
        writeJson($file, $receipt);
        return $receipt;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
