<?php
declare(strict_types=1);

require __DIR__ . '/../../scripts/production-provision.php';

function must(bool $condition): void
{
    if (!$condition) throw new RuntimeException('production_update_assertion_failed');
}

putenv('UPDATE_GITHUB_REPOSITORY=issha3/myapp');
must(productionRepository() === 'issha3/myapp');
putenv('UPDATE_GITHUB_REPOSITORY');

$sha = str_repeat('a', 40);
$request = str_repeat('b', 24);
$run = [
    'id' => 124, 'run_attempt' => 2, 'repository' => ['id' => PRODUCTION_REPOSITORY_ID],
    'path' => '.github/workflows/deploy.yml', 'head_branch' => 'main', 'event' => 'workflow_dispatch',
    'display_title' => 'Deploy ' . $sha . ' · admin · ' . $request,
    'head_sha' => str_repeat('b', 40), 'status' => 'in_progress', 'conclusion' => null,
    'created_at' => '2026-01-01T12:00:00Z', 'run_started_at' => '2026-01-01T12:01:00Z',
];
$status = productionRun($run, 'deploy', 'issmd5/myapp');
must($status['sha'] === $sha && $status['correlation'] === $request && $status['attempt'] === 2);
must($status['startedAt'] === $run['run_started_at']);
must(productionRun(array_replace($run, ['repository' => ['id' => 9]]), 'deploy', 'issmd5/myapp') === null);
must(productionRun(array_replace($run, ['head_branch' => 'test']), 'deploy', 'issmd5/myapp') === null);
$reservation = ['correlation' => $request, 'sha' => $sha, 'repository' => 'issmd5/myapp', 'requested' => time()];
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
must(productionRepoPath('issmd5/myapp') === '/repos/issmd5/myapp');
$candidate = ['id' => PRODUCTION_REPOSITORY_ID, 'private' => true, 'default_branch' => 'main', 'full_name' => 'issmd5/myapp'];
productionRequireRepository($candidate, 'issmd5/myapp');
$renamed = array_replace($candidate, ['full_name' => 'new-owner/renamed']);
must(productionRepoPath('new-owner/renamed') === '/repos/new-owner/renamed');
productionRequireRepository($renamed, 'new-owner/renamed');
foreach ([
    [['id' => 9], 'repository_id_mismatch'],
    [['private' => false], 'repository_not_private'],
    [['full_name' => 'old-owner/myapp'], 'repository_name_mismatch'],
    [['default_branch' => 'develop'], 'repository_default_branch_mismatch'],
] as [$change, $reason]) {
    try {
        productionRequireRepository(array_replace($candidate, $change), 'issmd5/myapp');
        throw new LogicException('Wrong production repository accepted');
    } catch (ProductionUpdateFailure $error) {
        must($error->step === 'verify_repository' && $error->reason === $reason);
    }
}
try {
    productionRepoPath('other/myapp?private=true');
    throw new LogicException('Unapproved repository accepted');
} catch (ProductionUpdateFailure $error) {
    must($error->step === 'verify_repository' && $error->reason === 'invalid_repository');
}
must(productionGithubReason(new RuntimeException('private diagnostic', 403)) === 'github_permission_denied');
must(productionGithubReason(new RuntimeException('private diagnostic', 404)) === 'github_resource_not_found');

$legacy = 'ghs_' . str_repeat('a', 36);
$stateless = 'ghs_123456_' . str_repeat('a', 24) . '.' . str_repeat('b', 350) . '.' . str_repeat('c', 171);
must(strlen($stateless) > 512);
must(productionInstallationTokenFromResponse(['token' => $legacy]) === $legacy);
must(productionInstallationTokenFromResponse(['token' => $stateless]) === $stateless);
foreach ([[], ['token' => 123], ['token' => ''], ['token' => 'with space'], ['token' => $legacy . "\r\nX-Test: value"]] as $response) {
    try {
        productionInstallationTokenFromResponse($response);
        throw new LogicException('Invalid installation token accepted');
    } catch (ProductionUpdateFailure $error) {
        must($error->step === 'connect_github_app' && $error->reason === 'github_invalid_response');
    }
}
// Both read and dispatch tokens must retain Contents: read for branch/SHA checks.
must(productionReleasePermissions('read') === ['actions' => 'read', 'contents' => 'read']);
must(productionReleasePermissions('write') === ['actions' => 'write', 'contents' => 'read']);
try {
    productionReleasePermissions('admin');
    throw new LogicException('Invalid release scope accepted');
} catch (InvalidArgumentException $error) {
    must($error->getMessage() === 'invalid_release_actions_access');
}
echo "production update assertions passed\n";
