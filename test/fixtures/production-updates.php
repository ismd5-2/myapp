<?php
declare(strict_types=1);

require __DIR__ . '/../../scripts/production-provision.php';

function must(bool $condition): void
{
    if (!$condition) throw new RuntimeException('production_update_assertion_failed');
}

$sha = str_repeat('a', 40);
$request = str_repeat('b', 24);
$run = [
    'id' => 124, 'run_attempt' => 2, 'repository' => ['id' => PRODUCTION_REPOSITORY_ID],
    'path' => '.github/workflows/deploy.yml', 'head_branch' => 'main', 'event' => 'workflow_dispatch',
    'display_title' => 'Deploy ' . $sha . ' · admin · ' . $request,
    'head_sha' => str_repeat('b', 40), 'status' => 'in_progress', 'conclusion' => null,
];
$status = productionRun($run, 'deploy', PRODUCTION_REPOSITORY);
must($status['sha'] === $sha && $status['correlation'] === $request && $status['attempt'] === 2);
must(productionRun(array_replace($run, ['repository' => ['id' => 9]]), 'deploy', PRODUCTION_REPOSITORY) === null);
must(productionRun(array_replace($run, ['head_branch' => 'test']), 'deploy', PRODUCTION_REPOSITORY) === null);
$reservation = ['correlation' => $request, 'sha' => $sha, 'repository' => PRODUCTION_REPOSITORY, 'requested' => time()];
must(productionPending($reservation, [$status]) === null);
must(productionPending($reservation, [])['status'] === 'requested');
must(productionPending(array_replace($reservation, ['requested' => time() - 900]), [])['status'] === 'dispatch_not_found');
must(productionPending(array_replace($reservation, ['repository' => 'isrsa/myapp']), []) === null);

$profile = 'QUANGIT_PROD_0123456789ABCDEF_';
$candidate = ['candidate' => $profile, 'sha' => $sha];
$connection = array_replace($run, [
    'display_title' => 'Connection check ' . $profile . ' ' . $sha,
    'head_sha' => $sha, 'path' => '.github/workflows/production-connection-check.yml',
]);
must(productionConnectionRun($candidate, fn () => [$connection])['id'] === 124);
must(productionConnectionRun($candidate, fn () => [array_replace($connection, ['head_sha' => str_repeat('b', 40)])]) === null);
must(productionRepoPath(PRODUCTION_REPOSITORY) === '/repos/issha3/myapp');
try {
    productionRepoPath('other/myapp');
    throw new LogicException('Unapproved repository accepted');
} catch (ProductionUpdateFailure $error) {
    must($error->step === 'verify_repository' && $error->reason === 'repository_not_approved');
}
must(productionGithubReason(new RuntimeException('private diagnostic', 403)) === 'github_permission_denied');
must(productionGithubReason(new RuntimeException('private diagnostic', 404)) === 'github_resource_not_found');
echo "production update assertions passed\n";
