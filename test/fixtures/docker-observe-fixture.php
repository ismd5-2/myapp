<?php
// Safe deterministic fixture: no host Docker access.
$id = str_repeat('a', 64);
function command(array $args): string
{
    global $id;
    if (($args[3] ?? '') === 'inspect') {
        return $id . '|sha256:' . str_repeat('b', 64) . '|3|json-file|' . json_encode([
            'Status' => 'running', 'Running' => true, 'Health' => ['Status' => 'healthy']
        ]);
    }
    if (($args[3] ?? '') === 'stats') {
        return json_encode(['ID' => substr($id, 0, 12), 'CPUPerc' => '2.50%',
            'MemUsage' => '10MiB / 1GiB']);
    }
    throw new RuntimeException('unsafe_fixture_command');
}
require __DIR__ . '/../../scripts/docker-observe.php';
echo json_encode(dockerObserveDetail($id), JSON_THROW_ON_ERROR);
