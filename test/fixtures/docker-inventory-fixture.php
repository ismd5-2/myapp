<?php
/** Isolated fake Docker output: NEVER touches Docker or production containers. */
function command(array $args): string
{
    if (array_slice($args, 0, 3) !== ['timeout', '12', 'docker']) throw new RuntimeException('unsafe_command');
    if ($args[3] === 'ps') {
        $lines = [];
        for ($i = 0; $i < 135; $i++) {
            $name = $i === 0 ? 'quangitpro-app-1' : ($i === 1 ? 'quangitpro-addon-permissions-1' : ($i === 2 ? 'quangit-n8-mongo' : 'fixture-' . $i));
            $labels = $i === 2 ? 'com.docker.compose.project=n8-test,com.docker.compose.service=mongo,private=SECRET_NOT_FOR_UI'
                : 'com.docker.compose.project=quangitpro,com.docker.compose.service=app,private=SECRET_NOT_FOR_UI';
            $lines[] = json_encode([
                'ID' => str_pad(dechex($i + 1), 64, '0', STR_PAD_LEFT),
                'Names' => $name,
                'Image' => 'fixture:1',
                'State' => $i === 1 ? 'exited' : 'running',
                'Status' => $i === 1 ? 'Exited (0)' : 'Up 1 hour',
                'Ports' => '127.0.0.1:8080->80/tcp',
                'Labels' => $labels,
                'Env' => 'SECRET_NOT_FOR_UI'
            ]);
        }
        return implode("\n", $lines);
    }
    if ($args[3] === 'inspect') {
        return implode("\n", array_map(function ($id): string {
            $i = hexdec($id) - 1;
            return json_encode([
                'Status' => $i === 1 ? 'exited' : 'running',
                'Running' => $i !== 1,
                'StartedAt' => gmdate('Y-m-d\TH:i:s\Z', time() - 3600),
                'ExitCode' => 0,
                'Health' => $i === 0 ? ['Status' => 'healthy'] : null
            ]);
        }, array_slice($args, 6)));
    }
    throw new RuntimeException('unsafe_docker_operation');
}

require __DIR__ . '/../../scripts/docker-inventory.php';
echo json_encode(dockerInventoryHost((int) ($argv[1] ?? 0)), JSON_THROW_ON_ERROR);
