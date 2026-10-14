<?php
// Fake inspect response, fake docker executable injected by isolated unit test PATH.
$id = str_repeat('a', 64);
function command(array $args): string
{
    global $id;
    if (($args[3] ?? '') === 'inspect')
        return $id . '|sha256:' . str_repeat('b', 64) . '|0|json-file|' .
            json_encode(['Status' => 'running']);
    throw new RuntimeException('unexpected_command');
}
require __DIR__ . '/../../scripts/docker-observe.php';
echo json_encode(dockerObserveLogs($id, 100, 0), JSON_THROW_ON_ERROR);
