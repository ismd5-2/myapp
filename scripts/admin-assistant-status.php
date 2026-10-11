<?php
declare(strict_types=1);

/** Fixed read-only host inventory. No request parameters or arbitrary commands. */
function adminAssistantHostStatus(): array
{
    $raw = command(['timeout', '6', 'docker', 'ps', '-a', '--format', '{{json .}}']);
    $containers = [];
    foreach (array_slice(explode("\n", $raw), 0, 30) as $line) {
        $item = json_decode($line, true);
        if (!is_array($item)) continue;
        $containers[] = [
            'name' => substr((string) ($item['Names'] ?? ''), 0, 200),
            'image' => substr((string) ($item['Image'] ?? ''), 0, 200),
            'state' => substr((string) ($item['State'] ?? ''), 0, 30),
            'status' => substr((string) ($item['Status'] ?? ''), 0, 200)
        ];
    }
    return ['status' => 'observed', 'collectedAt' => gmdate('c'), 'containers' => $containers, 'limit' => 30];
}
