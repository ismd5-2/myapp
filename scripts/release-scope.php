<?php
declare(strict_types=1);

// These Operations CI blobs are reviewed test-only revisions (including #479).
// Other workflow revisions go through the release gate until their contract is reviewed.
const RELEASE_SCOPE_OPERATIONS_CI = [
    '0b72ae23e6f258eee3a650cb9132bcdf2056eea5', '69bc16ccd13077882c402a626ddaad7699788946',
];
const RELEASE_SCOPE_RUNTIME_DOCS = [
    'ADMIN_AI_ASSISTANT_V2.md', 'CORE_CACHE.md', 'ADDON_EXTERNAL_API.md', 'ADDONS.md',
    'VPS_LIFECYCLE_AUTOMATION.md', 'CI_POLICY.md', 'ADMIN_EMAIL_BATCHES.md',
    'DATABASE_HEALTH.md', 'ADMIN_AI_ASSISTANT.md', 'DOCKER_ADMIN_OPERATIONS.md', 'RECOVERY_CENTER.md',
];
// These files run in the GHCR evidence, admission or lab workflows. They
// require their independent workflow contract and do not rebuild AWS source.
const RELEASE_SCOPE_INDEPENDENT_PIPELINE = [
    '.github/workflows/portable-build-ghcr.yml', '.github/workflows/ghcr-release-evidence.yml',
    '.github/workflows/ghcr-production-certificate.yml', '.github/workflows/ghcr-production-admission.yml',
    'scripts/ci/portable-builder-bootstrap.sh', 'scripts/ci/ghcr-lab-deploy-rollback.sh',
    'scripts/ci/ghcr-compose-override.sh', 'scripts/ci/ghcr-pull-verified.sh', 'scripts/ci/ghcr-release-gate.sh',
    'scripts/ci/ghcr-rollback-source.sh', 'scripts/ci/ghcr-legacy-pull.sh',
    'scripts/ci/ghcr-run-context.sh', 'scripts/ci/ghcr-cross-digest-rollback.sh', 'scripts/ci/ghcr-production-preflight.sh',
    'scripts/ci/ghcr-independent-production-gate.sh', 'scripts/ci/ghcr-app-worker-rollback-lab.sh',
    'scripts/ci/ghcr-source-to-digest-cutover-lab.sh', 'scripts/ci/ghcr-production-plan.sh',
    'scripts/ci/ghcr-production-compose-contract.cjs', 'scripts/ci/ghcr-production-admission-gate.sh',
    'scripts/ci/ghcr-local-rollback-override.sh', 'scripts/ci/ghcr-transition-model.cjs',
    'scripts/ci/ghcr-activation-transaction.cjs',
    // Deploy Production applies the pinned mode guard before invoking the AWS source controller.
    'scripts/ci/ghcr-production-mode-guard.sh',
];
// The Docker build files are part of the reviewed docs/test exclusion contract.
const RELEASE_SCOPE_DOCKER_CONTRACT = [
    // Shared VPN gateway changes only the capability label. Build exclusions are unchanged.
    ['0fbc3f39af05402dbd7d2ab72bc3155ee4f67473', 'c90be925de66ec6bb4d2ded193ab38cbb36a761c'],
    // The verified Messenger Go binary adds no documentation or test inputs.
    ['db3572e7e75ae04bdb3bd2e82c51a5bd6d30d9d4', 'c90be925de66ec6bb4d2ded193ab38cbb36a761c'],
    // Messenger installs the pinned Python runtime. Test and docs exclusions and shipped runbooks are unchanged.
    ['83a1273ed54f1393c1e215fe25b101933f8cac66', 'c90be925de66ec6bb4d2ded193ab38cbb36a761c'],
    // Only exclude generated gateway files at the root. Packaged defaults in deploy/ are retained.
    ['e3f578344e863c0730a7b56bbc41e6ef5dfb215a', 'c90be925de66ec6bb4d2ded193ab38cbb36a761c'],
    // VPN adds runtime packages and a capability label without changing docs or test exclusions.
    ['e3f578344e863c0730a7b56bbc41e6ef5dfb215a', 'efeb333b71b8ef4524a9488595d56825268c1545'],
    // Embedded Soketi adds only ops/soketi runtime inputs. The docs and test exclusions stay identical.
    ['5780c5b028c7951d1c02ba459f080c427d055cc2', 'efeb333b71b8ef4524a9488595d56825268c1545'],
    // Realtime adds a node-owned socket directory, excluding local state and nested dependencies.
    ['29ce2d60f468b6cd50c9764d2c1d00a4a2d36794', 'efeb333b71b8ef4524a9488595d56825268c1545'],
    // Separate install inputs and exclude local tooling. Runtime runbooks stay unchanged.
    ['91ec37b41842a81c8a5870febc09ecf1d48fd314', 'a799a06549bff0f926d95f124619dc752c44845a'],
    // The assistant image also ships the recovery and queue review runbook.
    ['7490d8983156c8d13db9005449489aebc50da581', 'ef1371cf973a0e126fbe5adb1eab683fe1f72870'],
    // The assistant image also ships the Docker operations runbook.
    ['7490d8983156c8d13db9005449489aebc50da581', '690e4833411bfe5471bf282f452080d895e62e56'],
    // Same build inputs, new product label.
    ['7490d8983156c8d13db9005449489aebc50da581', 'edceca4161d93a94042f0b8da94bc3b76633a184'],
    ['8a68445b62d3aed0e5f778b1a73bd4f0547923e7', 'edceca4161d93a94042f0b8da94bc3b76633a184'],
    // Same build exclusions and a private-readiness capability label in the image.
    ['7150a5899602286bea9820354289d2d318054820', 'edceca4161d93a94042f0b8da94bc3b76633a184'],
];
const RELEASE_SCOPE_FILE_LIMIT = 5000;
const RELEASE_SCOPE_PREVIEW_LIMIT = 40;

function releaseScopeSha(string $sha): bool
{
    return preg_match('/^[a-f0-9]{40}$/D', $sha) === 1;
}

function releaseScopeGit(string $root, array $args, int $limit = 2097152, int $timeout = 5): array
{
    $process = proc_open(['/usr/bin/timeout', '--kill-after=2', (string) $timeout, 'git',
        '--no-replace-objects', '-C', $root, ...$args],
        [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    if (!is_resource($process)) return [1, ''];
    $output = stream_get_contents($pipes[1], $limit + 1);
    fclose($pipes[1]);
    $status = proc_close($process);
    return is_string($output) && strlen($output) <= $limit ? [$status, $output] : [1, ''];
}

function releaseScopePolicy(): string
{
    return hash_file('sha256', __FILE__);
}

function releaseScopePath(string $path, string $oldMode, string $newMode, string $oldOid, string $newOid): string
{
    if (in_array('160000', [$oldMode, $newMode], true) || in_array('120000', [$oldMode, $newMode], true) ||
        preg_match('/[\x00-\x1f\x7f]/', $path)) return 'UNKNOWN';
    if (str_starts_with($path, 'migrations/')) return 'DB_MIGRATION';
    if (in_array($path, ['docker-compose.yml', 'deploy/mongo-init.js'], true)) return 'DATA_PLANE';
    if ($path === '.github/workflows/operations-ci.yml' && $oldMode === '100644' && $newMode === '100644' &&
        in_array($oldOid, RELEASE_SCOPE_OPERATIONS_CI, true) && in_array($newOid, RELEASE_SCOPE_OPERATIONS_CI, true)) {
        return 'CI_ONLY';
    }
    if (in_array($path, RELEASE_SCOPE_INDEPENDENT_PIPELINE, true)) return 'INDEPENDENT_PIPELINE';
    if (str_starts_with($path, '.github/') || str_starts_with($path, 'deploy/') ||
        str_starts_with($path, 'standalone-installer/') || str_starts_with($path, 'ops/production/') ||
        str_starts_with($path, 'scripts/ci/') || in_array($path, ['Dockerfile', '.dockerignore', 'deploy.sh'], true)) {
        return 'INFRA_DEPLOY';
    }
    if (str_starts_with($path, 'config/') || $path === '.env.example') return 'RUNTIME_CONFIG';
    // Docker excludes tests and docs except for the assistant's shipped runbooks.
    if (str_starts_with($path, 'test/')) return 'TEST_ONLY';
    if (preg_match('~^docs/[^/]+\.md$~D', $path) &&
        !in_array(basename($path), RELEASE_SCOPE_RUNTIME_DOCS, true)) return 'DOCS_ONLY';
    // The Dockerfile copies the source tree. Treat all other ordinary files as release inputs.
    return 'APP_RUNTIME';
}

function releaseScopeDockerContract(string $root, string $baseline, string $target): bool
{
    $refs = [];
    foreach ([$baseline, $target] as $revision) {
        foreach (['Dockerfile', '.dockerignore'] as $path) {
            $refs[] = $revision . ':' . $path;
        }
    }
    [$status, $objects] = releaseScopeGit($root, ['rev-parse', ...$refs]);
    if ($status !== 0) return false;
    $ids = explode("\n", trim($objects));
    $contract = array_slice($ids, 0, 2);
    return in_array($contract, RELEASE_SCOPE_DOCKER_CONTRACT, true) && $ids === [...$contract, ...$contract];
}

function releaseVersionOnly(string $root, string $path, string $old, string $new): bool
{
    $pair = [];
    foreach ([$old, $new] as $oid) {
        [$status, $data] = releaseScopeGit($root, ['cat-file', 'blob', $oid]);
        if ($status !== 0) return false;
        $value = json_decode($data);
        if (!is_object($value) || !is_string($value->version ?? null)) return false;
        if ($path === 'package-lock.json') {
            if (($value->packages->{''}->version ?? null) !== $value->version) return false;
            unset($value->packages->{''}->version);
        }
        unset($value->version);
        $pair[] = json_encode($value);
    }
    return $pair[0] !== false && $pair[0] === $pair[1];
}

function releaseScopeAnalyze(string $root, string $baseline, string $target, int $repositoryId, int $offset = 0,
    ?array $table = null, ?int $approvedRepositoryId = null): array
{
    if ($approvedRepositoryId === null) {
        $evidence = __DIR__ . '/verify-release-evidence.php';
        // The isolated AWS controller is staged before host helpers are replaced.
        // Use the installed source resolver, never a library from the target checkout.
        if (!file_exists($evidence) && !is_link($evidence) && PHP_SAPI === 'cli' &&
            realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) {
            $evidence = '/www/server/app-update/verify-release-evidence.php';
            if (is_link($evidence) || !is_file($evidence) || fileowner($evidence) !== posix_geteuid() ||
                (fileperms($evidence) & 0022)) $evidence = null;
        }
        if ($evidence !== null && is_file($evidence) && !is_link($evidence)) {
            require_once $evidence;
            $approvedRepositoryId = releaseEvidenceSource()['repositoryId'];
        }
    }
    $result = [
        'version' => 1, 'repositoryId' => $repositoryId, 'environment' => 'production',
        'baselineSha' => $baseline, 'targetSha' => $target, 'policyVersion' => releaseScopePolicy(),
        'state' => 'UNKNOWN', 'reason' => 'invalid_release_identity', 'complete' => false,
        'ahead' => null, 'behind' => null, 'counts' => null, 'files' => [], 'offset' => $offset,
        'requiredActions' => [],
    ];
    $size = $table['limit'] ?? RELEASE_SCOPE_PREVIEW_LIMIT;
    $search = $table['q'] ?? '';
    if ($repositoryId < 1 || $repositoryId !== $approvedRepositoryId || !releaseScopeSha($baseline) || !releaseScopeSha($target) ||
        $offset < 0 || ($table === null && ($offset >= RELEASE_SCOPE_FILE_LIMIT || $offset % RELEASE_SCOPE_PREVIEW_LIMIT !== 0)) ||
        !is_int($size) || $size < 1 || $size > 100 || !is_string($search) || strlen($search) > 400) return $result;
    $result['reason'] = 'git_history_unavailable';
    foreach (array_unique([$baseline, $target]) as $sha) {
        if (releaseScopeGit($root, ['cat-file', '-t', $sha]) !== [0, "commit\n"]) return $result;
    }
    if ($baseline !== $target) {
        // Git 2.43 has no global --no-lazy-fetch option. Refuse partial clones
        // rather than invoking a hidden remote fetch during diff.
        if (releaseScopeGit($root, ['config', '--get-regexp', '^remote\..*\.promisor$'])[0] !== 1) return $result;
        if (releaseScopeGit($root, ['rev-parse', '--is-shallow-repository']) !== [0, "false\n"]) return $result;
        [$status, $range] = releaseScopeGit($root, ['rev-list', '--left-right', '--count', $baseline . '...' . $target]);
        if ($status !== 0 || !preg_match('/^(\d+)\s+(\d+)$/D', trim($range), $counts)) return $result;
        $result['behind'] = (int) $counts[1];
        $result['ahead'] = (int) $counts[2];
        [$status] = releaseScopeGit($root, ['merge-base', '--is-ancestor', $baseline, $target]);
        if ($status === 1) return array_replace($result, ['state' => 'BLOCKED', 'reason' => 'diverged_history']);
        if ($status !== 0) return $result;
    } else {
        $result['ahead'] = $result['behind'] = 0;
    }

    // Direct tree comparison, with renames represented as a delete and an add.
    [$status, $raw] = releaseScopeGit($root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev',
        '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', $baseline, $target, '--']);
    $result['reason'] = 'git_diff_unavailable';
    if ($status !== 0 || ($raw !== '' && !str_ends_with($raw, "\0"))) return $result;
    $entries = $raw === '' ? [] : explode("\0", substr($raw, 0, -1));
    if (count($entries) % 2 || count($entries) > RELEASE_SCOPE_FILE_LIMIT * 2) return $result;
    $counts = [];
    $matched = 0;
    $groups = [];
    $dockerContract = null;
    $result['applicationFixInputs'] = 0;
    for ($i = 0; $i < count($entries); $i += 2) {
        if (!preg_match('/^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([ADMT])$/D',
            $entries[$i], $match) || $entries[$i + 1] === '') return $result;
        [, $oldMode, $newMode, $oldOid, $newOid, $change] = $match;
        $path = $entries[$i + 1];
        $scope = releaseScopePath($path, $oldMode, $newMode, $oldOid, $newOid);
        if (in_array($scope, ['DOCS_ONLY', 'TEST_ONLY'], true)) {
            $dockerContract ??= releaseScopeDockerContract($root, $baseline, $target);
            if (!$dockerContract) $scope = 'APP_RUNTIME';
        }
        // Supplementary classification must never remove a release gate.
        $group = match (true) {
            $scope === 'DB_MIGRATION' => 'migration',
            in_array($scope, ['DATA_PLANE', 'INFRA_DEPLOY', 'RUNTIME_CONFIG', 'UNKNOWN'], true),
            str_starts_with($path, 'scripts/') => 'infrastructure',
            $scope !== 'APP_RUNTIME' => 'nonRuntime',
            in_array($path, ['package.json', 'package-lock.json'], true) &&
                releaseVersionOnly($root, $path, $oldOid, $newOid) => 'version',
            in_array($path, ['package.json', 'package-lock.json', '.npmrc'], true) => 'dependencies',
            preg_match('~^(admin-assets|public|locales|views)/~', $path) === 1 => 'frontend',
            default => 'backend',
        };
        // Conservative retry signal only. Never use this subset to skip release admission.
        if (in_array($group, ['migration', 'dependencies', 'frontend', 'backend'], true) &&
            !preg_match('~^(?:android/|docs/|test/|\.github/|[^/]+\.md$)~i', $path)) {
            $result['applicationFixInputs']++;
        }
        $groups[$group] = ($groups[$group] ?? 0) + 1;
        $counts[$scope] = ($counts[$scope] ?? 0) + 1;
        $path = preg_replace('/[\x01-\x1f\x7f]/', '?', substr($path, 0, 200));
        $path = preg_replace('/[\x{202a}-\x{202e}\x{2066}-\x{2069}]/u', '?', $path) ?? '[invalid path]';
        if ($search !== '' && stripos($path . ' ' . $change . ' ' . $scope, $search) === false) continue;
        if ($matched++ >= $offset && count($result['files']) < $size)
            $result['files'][] = ['path' => $path, 'change' => $change, 'scope' => $scope];
    }
    $result['groups'] = (object) $groups;
    $result['counts'] = (object) $counts;
    $result['fileCount'] = intdiv(count($entries), 2);
    if ($table !== null) $result['matched'] = $matched;
    $result['runtimeFileCount'] = array_sum(array_intersect_key($counts,
        array_flip(['APP_RUNTIME', 'DB_MIGRATION', 'RUNTIME_CONFIG', 'INFRA_DEPLOY', 'DATA_PLANE'])));
    $result['complete'] = true;
    $result['analysisHash'] = hash('sha256', implode("\0", [(string) $repositoryId, $result['environment'],
        $baseline, $target, $result['policyVersion'], $raw]));
    if (isset($counts['UNKNOWN'])) {
        return array_replace($result, ['state' => 'BLOCKED', 'reason' => 'unsupported_git_entry',
            'requiredActions' => ['review_scope']]);
    }
    if (isset($counts['DATA_PLANE'])) {
        return array_replace($result, ['state' => 'BLOCKED', 'reason' => 'production_compose_admission_required',
            'requiredActions' => ['review_data_plane']]);
    }
    $independent = isset($counts['INDEPENDENT_PIPELINE']) ? ['independent_pipeline'] : [];
    if ($result['runtimeFileCount'] > 0) {
        return array_replace($result, ['state' => 'UPDATE_AVAILABLE', 'reason' => 'release_inputs_changed',
            'requiredActions' => [...(isset($counts['DB_MIGRATION']) ? ['release', 'migration_preflight', 'backup'] : ['release']),
                ...$independent]]);
    }
    return array_replace($result, ['state' => $baseline === $target ? 'UP_TO_DATE' : 'NO_APP_CHANGES',
        'reason' => $baseline === $target ? 'exact_runtime' : ($raw === '' ? 'equivalent_tree' :
            ($independent ? 'independent_pipeline_changes' : 'non_runtime_changes')),
        'requiredActions' => $independent]);
}

function releaseScopeRuntime(string $baseline, string $hostHelpers): array
{
    $evidence = ['sourceSha' => $baseline, 'deployedSha' => null, 'verifiedAt' => null,
        'state' => 'UNKNOWN', 'reason' => 'runtime_evidence_unavailable', 'nodes' => []];
    if (!releaseScopeSha($baseline)) return $evidence;
    try {
        require_once $hostHelpers . '/vps-primary-agent.php';
        $runtime = vpRuntime();
        $app = $runtime['app'];
        $sha = $runtime['release']['sha'];
        $profile = vpProfile();
        $activeFleet = !empty($profile['ingressActive']);
        if ($activeFleet && empty($profile['proxyStarted'])) {
            return array_replace($evidence, ['state' => 'DRIFT', 'reason' => 'fleet_runtime_drift']);
        }
        $probes = vpProbes($profile, $runtime);
        $primary = $probes['primary'] ?? [];
        if (empty($primary['ready']) || $sha !== ($primary['sha'] ?? '') ||
            ($app['State']['Health']['Status'] ?? '') !== 'healthy') {
            if (isset($primary['readinessReason'])) $evidence['nodes']['primary'] = [
                'expectedSha' => $primary['sha'], 'observedSha' => null, 'healthy' => false,
                'readinessReason' => $primary['readinessReason']];
            return array_replace($evidence, ['state' => 'DRIFT', 'reason' => 'primary_runtime_unhealthy']);
        }
        $evidence['deployedSha'] = $sha;
        $evidence['image'] = $runtime['release']['image'];
        $evidence['nodes']['primary'] = ['expectedSha' => $primary['sha'], 'observedSha' => $sha, 'healthy' => true];
        if ($sha !== $baseline || !empty($runtime['environment']['SOURCE_EDITOR_DIGEST'])) {
            return array_replace($evidence, ['state' => 'DRIFT', 'reason' => 'release_identity_mismatch']);
        }
        if (explode('.', gethostname() ?: '')[0] === 'ip-172-31-31-107') {
            $worker = json_decode(vfExec(['docker', 'inspect', 'quangitpro-vps-manager-1'], 4), true)[0] ?? [];
            if (($worker['Image'] ?? null) !== $evidence['image'] ||
                !in_array('RELEASE_SHA=' . $sha, $worker['Config']['Env'] ?? [], true) ||
                ($worker['State']['Health']['Status'] ?? '') !== 'healthy') {
                return array_replace($evidence, ['state' => 'DRIFT', 'reason' => 'worker_runtime_drift']);
            }
        }
        $allReady = true;
        foreach ($activeFleet ? array_slice($probes, 0, 30, true) : [] as $id => $node) {
            if ($id === 'primary' || ($node['role'] ?? 'app') !== 'app' || !empty($node['excluded'])) continue;
            $expected = $node['sha'] ?? '';
            $ready = !empty($node['ready']);
            $evidence['nodes'][$id] = ['expectedSha' => $expected, 'observedSha' => $ready ? $expected : null,
                'healthy' => $ready];
            if (isset($node['readinessReason'])) $evidence['nodes'][$id]['readinessReason'] = $node['readinessReason'];
            $allReady = $allReady && $ready && $expected === $sha;
        }
        if (!$allReady || ($activeFleet && count($probes) > 30)) {
            return array_replace($evidence, ['state' => 'DRIFT', 'reason' => 'fleet_runtime_drift']);
        }
        // A healthy but drained primary is insufficient proof of restored routing.
        $evidence['recoveryRouted'] = !$profile || (empty($profile['primaryExcluded']) &&
            empty($profile['traffic']) && empty($profile['promotedSha']) &&
            ($profile['primarySha'] ?? null) === $sha && (!$activeFleet || !empty($profile['proxyStarted'])));
        // Fence observations that overlap replacement of the primary container or profile.
        if ($profile !== vpProfile() || ($app['Id'] ?? '') !== (vpApp()['Id'] ?? null)) return $evidence;
        return array_replace($evidence, ['state' => 'VERIFIED', 'reason' => null, 'verifiedAt' => gmdate('c')]);
    } catch (Throwable) {
        return $evidence;
    }
}

if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) {
    $mode = $argv[1] ?? '';
    $result = match ($mode) {
        'analyze' => releaseScopeAnalyze($argv[2], $argv[3], $argv[4], (int) $argv[5], (int) ($argv[6] ?? 0)),
        'observe' => releaseScopeRuntime($argv[2], '/www/server/app-update'),
        default => null,
    };
    if ($result === null) exit(2);
    echo json_encode($result, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
}
