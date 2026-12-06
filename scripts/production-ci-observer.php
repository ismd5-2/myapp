<?php
declare(strict_types=1);

require_once __DIR__ . '/production-app.php';

const CI_OBSERVER_VERSION = 1;
const CI_OBSERVER_COMMAND = 'quangit-ci-observer-v1';
const CI_OBSERVER_PERMISSIONS = [
    'metadata' => 'read', 'pull_requests' => 'read', 'contents' => 'read', 'actions' => 'read',
];
const CI_OBSERVER_REQUEST_LIMIT = 120;
const CI_OBSERVER_PAGE_LIMIT = 12;
const CI_OBSERVER_REQUEST_BYTES = 8192;
const CI_OBSERVER_RESPONSE_BYTES = 2097152;
const CI_OBSERVER_TOTAL_BYTES = 16777216;

final class CiObserverFailure extends RuntimeException
{
    public function __construct(public readonly string $stage, public readonly string $reason, int $status = 0,
        public readonly ?int $retryAt = null)
    {
        parent::__construct($reason, $status);
    }

    public function response(): array
    {
        return ['stage' => $this->stage, 'reason' => $this->reason, 'httpStatus' => $this->getCode(),
            'retryAt' => $this->retryAt];
    }
}

function ciObserverDigest(array $data): string
{
    return hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
}

function ciObserverBinding(string $vault, string $directory): array
{
    foreach ([$vault, $directory] as $path) {
        clearstatcache(true, $path);
        if (!is_dir($path) || realpath($path) !== $path || fileowner($path) !== posix_geteuid() ||
            (fileperms($path) & 0077)) {
            throw new CiObserverFailure('context', 'observer_state_unavailable');
        }
    }
    clearstatcache();
    $app = productionAppState($vault);
    $record = productionReadProvision($directory);
    if (isset($app['pending']) || isset($record['activation'])) {
        throw new CiObserverFailure('context', 'activation_reconcile_required', 409);
    }
    if (!is_array($app['active'] ?? null)) throw new CiObserverFailure('context', 'github_app_active_required', 409);
    if (!is_array($record['activeSource'] ?? null) || !is_array($record['activeConnection'] ?? null)) {
        throw new CiObserverFailure('context', 'observer_active_source_required', 409);
    }
    $source = releaseEvidenceSelectSource($record, '');
    $connection = productionProvisionActiveConnection($record);
    $digest = $record['activeConfigDigest'] ?? null;
    if ($source['repositoryId'] < 1 || $connection === null ||
        ($source['revision'] ?? null) !== $connection['revision'] ||
        !is_string($digest) || !preg_match('/^[a-f0-9]{64}$/D', $digest)) {
        throw new CiObserverFailure('context', 'current_source_mismatch', 409);
    }
    $credentials = $app['active'];
    foreach (['appId', 'installationId'] as $field) {
        if (!is_string($credentials[$field] ?? null) || !preg_match('/^[1-9][0-9]{0,15}$/D', $credentials[$field])) {
            throw new CiObserverFailure('context', 'github_app_config_invalid', 409);
        }
    }
    if (!is_string($credentials['privateKeyPem'] ?? null)) {
        throw new CiObserverFailure('context', 'github_app_config_invalid', 409);
    }
    $appRevision = $credentials['appliedRevision'] ?? null;
    if ($appRevision !== null && (!is_int($appRevision) || $appRevision < 1 || $appRevision > $app['revision'])) {
        throw new CiObserverFailure('context', 'github_app_config_invalid', 409);
    }
    if ($source['repositoryId'] !== PRODUCTION_REPOSITORY_ID) {
        $repository = array_replace($source, ['repositoryId' => (string) $source['repositoryId'], 'ownerId' => (string) $source['ownerId']]);
        if (productionRepositoryApproval($repository, $connection['connectionSha'], $credentials, $vault)['status'] !== 'verified') {
            throw new CiObserverFailure('context', 'source_approval_required', 409);
        }
    }
    $policy = [
        'version' => CI_OBSERVER_VERSION, 'repository' => $source['repository'], 'repositoryId' => $source['repositoryId'],
        'ownerId' => $source['ownerId'], 'ownerType' => $source['ownerType'], 'visibility' => $source['visibility'],
        'branch' => 'main', 'appId' => $credentials['appId'], 'installationId' => $credentials['installationId'],
        'permissions' => CI_OBSERVER_PERMISSIONS,
    ];
    $context = $policy + [
        'profile' => $connection['profile'], 'sourceRevision' => $source['revision'], 'appRevision' => $appRevision,
        'connection' => ['sha' => $connection['connectionSha'], 'runId' => $connection['runId'], 'attempt' => $connection['attempt']],
        'policyDigest' => ciObserverDigest($policy),
        'configDigest' => ciObserverDigest([$policy, $connection, $digest, $appRevision, hash('sha256', $credentials['privateKeyPem'])]),
    ];
    return [$context, $credentials];
}

function ciObserverDesired(string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE): array
{
    try {
        [$context] = ciObserverBinding($vault, $directory);
        return ['available' => true] + ciObserverPick($context,
            'repository repositoryId ownerId ownerType visibility appId installationId appRevision sourceRevision configDigest');
    } catch (CiObserverFailure|ProductionUpdateFailure $error) {
        return ['available' => false, 'reason' => $error->reason];
    }
}

function ciObserverGithubFailure(int $status, array $headers, int $now): CiObserverFailure
{
    $rateLimited = $status === 429 || ($status === 403 &&
        (isset($headers['retry-after']) || ($headers['x-ratelimit-remaining'] ?? null) === '0'));
    $retryAt = null;
    if ($rateLimited) {
        $retry = $headers['retry-after'] ?? '';
        if (preg_match('/^[0-9]{1,9}$/D', $retry)) $retryAt = $now + (int) $retry;
        elseif ($retry !== '') $retryAt = strtotime($retry) ?: null;
        $reset = $headers['x-ratelimit-reset'] ?? '';
        if (($headers['x-ratelimit-remaining'] ?? null) === '0' && preg_match('/^[0-9]{1,11}$/D', $reset)) {
            $retryAt = max($retryAt ?? 0, (int) $reset);
        }
        $retryAt = max($now + 1, $retryAt ?? ($now + 60));
    }
    $reason = match (true) {
        $rateLimited => 'github_rate_limited',
        in_array($status, [301, 302, 303, 307, 308], true) => 'repository_moved',
        $status === 404 => 'github_not_found_or_not_granted',
        default => productionGithubReason(new RuntimeException('', $status)),
    };
    return new CiObserverFailure('github', $reason, $status, $retryAt);
}

/** Fixed GitHub origin, HTTPS only, no redirects, and one combined time and byte budget for a session. */
function ciObserverGithubTransport(int $deadline): Closure
{
    $calls = 0;
    $bytes = 0;
    return static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($deadline, &$calls, &$bytes): array {
        $time = min(8000, (int) floor(($deadline - hrtime(true)) / 1000000));
        $limit = min(CI_OBSERVER_RESPONSE_BYTES, CI_OBSERVER_TOTAL_BYTES - $bytes);
        if (++$calls > CI_OBSERVER_REQUEST_LIMIT || $time < 1 || $limit < 1) {
            throw new CiObserverFailure('github', 'observer_budget_exhausted');
        }
        if (!function_exists('curl_init')) throw new CiObserverFailure('github', 'observer_curl_unavailable');
        $raw = '';
        $headers = [];
        $sizeExceeded = false;
        $handle = curl_init(productionGithubEndpoint($path));
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_TIMEOUT_MS => $time,
            CURLOPT_CONNECTTIMEOUT_MS => min(4000, $time), CURLOPT_HTTPHEADER => [
                'Accept: application/vnd.github+json', 'User-Agent: QuangIT-CI-Observer',
                'Authorization: Bearer ' . $token, 'X-GitHub-Api-Version: 2022-11-28', 'Content-Type: application/json',
            ],
            CURLOPT_WRITEFUNCTION => static function ($handle, string $data) use (&$raw, &$sizeExceeded, $limit): int {
                if (strlen($raw) + strlen($data) > $limit) {
                    $sizeExceeded = true;
                    return 0;
                }
                $raw .= $data;
                return strlen($data);
            },
            CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$headers): int {
                if (str_starts_with($line, 'HTTP/')) $headers = [];
                elseif (preg_match('/^(link|retry-after|x-ratelimit-remaining|x-ratelimit-reset)\s*:(.*)$/i', trim($line), $match)) {
                    $key = strtolower($match[1]);
                    $headers[$key] = isset($headers[$key]) ? $headers[$key] . ',' . trim($match[2]) : trim($match[2]);
                }
                return strlen($line);
            },
        ]);
        if ($body !== null) curl_setopt($handle, CURLOPT_POSTFIELDS, json_encode($body, JSON_THROW_ON_ERROR));
        $ok = curl_exec($handle);
        $errno = curl_errno($handle);
        $status = curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        $bytes += strlen($raw);
        if ($sizeExceeded) throw new CiObserverFailure('github', 'observer_response_too_large');
        if ($ok === false) {
            $reason = match ($errno) {
                CURLE_OPERATION_TIMEDOUT => 'github_timeout',
                CURLE_PEER_FAILED_VERIFICATION, CURLE_SSL_CONNECT_ERROR, CURLE_SSL_CACERT_BADFILE => 'github_tls_failed',
                default => 'github_unreachable',
            };
            throw new CiObserverFailure('github', $reason);
        }
        if ($status < 200 || $status >= 300) throw ciObserverGithubFailure($status, $headers, time());
        $data = json_decode($raw, true, 32);
        if (!is_array($data) || ($data === [] && str_starts_with(ltrim($raw), '{'))) throw new CiObserverFailure('github', 'github_invalid_response', $status);
        return [$data, preg_match('/;\s*rel="next"/i', $headers['link'] ?? '') === 1];
    };
}

function ciObserverPick(array $row, string $fields): array
{
    return array_intersect_key($row, array_flip(explode(' ', $fields)));
}

function ciObserverObject(mixed $row): array
{
    if (!is_array($row) || array_is_list($row)) throw new CiObserverFailure('github', 'github_invalid_response');
    return $row;
}

function ciObserverList(mixed $rows, callable $map): array
{
    if (!is_array($rows) || !array_is_list($rows)) throw new CiObserverFailure('github', 'github_invalid_response');
    return array_map(static fn ($row) => $map(ciObserverObject($row)), $rows);
}

function ciObserverPr(array $row): array
{
    $pr = ciObserverPick($row, 'number state draft changed_files');
    $pr['user'] = ciObserverPick(ciObserverObject($row['user'] ?? null), 'id login type');
    $pr['labels'] = ciObserverList($row['labels'] ?? null, static fn (array $label) => ciObserverPick($label, 'name'));
    foreach (['head', 'base'] as $side) {
        $ref = ciObserverObject($row[$side] ?? null);
        $pr[$side] = ciObserverPick($ref, 'ref sha');
        $pr[$side]['repo'] = ($ref['repo'] ?? null) === null ? null :
            ciObserverPick(ciObserverObject($ref['repo']), 'id full_name private');
    }
    return $pr;
}

function ciObserverRun(array $row): array
{
    $run = ciObserverPick($row, 'id run_attempt path event head_sha head_branch display_title status conclusion');
    foreach (['repository', 'head_repository'] as $field) {
        if (isset($row[$field])) $run[$field] = ciObserverPick(ciObserverObject($row[$field]), 'id');
    }
    return $run;
}

function ciObserverJob(array $row): array
{
    return ciObserverPick($row, 'id name run_id run_attempt status conclusion') + [
        'steps' => ciObserverList($row['steps'] ?? [], static fn (array $step) => ciObserverPick($step, 'name conclusion')),
    ];
}

function ciObserverFields(array $request, array $fields): void
{
    if (count($request) !== count($fields) + 1 || array_diff($fields, array_keys($request)) !== []) {
        throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
    }
}

function ciObserverId(mixed $id): int
{
    if (!is_int($id) || $id < 1 || $id > 9007199254740991) {
        throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
    }
    return $id;
}

function ciObserverSha(mixed $sha): string
{
    if (!is_string($sha) || !productionSha($sha)) throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
    return $sha;
}

function ciObserverOperation(string $branch, array $request): array
{
    switch ($request['op'] ?? null) {
        case 'pull':
            ciObserverFields($request, ['number']);
            return ['/pulls/' . ciObserverId($request['number']), 'object', 'ciObserverPr'];
        case 'pulls':
            ciObserverFields($request, []);
            return ['/pulls?state=open&base=' . rawurlencode($branch), 'list', 'ciObserverPr'];
        case 'pull-files':
            ciObserverFields($request, ['number']);
            return ['/pulls/' . ciObserverId($request['number']) . '/files?', 'list',
                static fn (array $row) => ciObserverPick($row, 'filename previous_filename')];
        case 'run':
            ciObserverFields($request, ['id']);
            return ['/actions/runs/' . ciObserverId($request['id']), 'object', 'ciObserverRun'];
        case 'exact-runs':
        case 'fast-runs':
            ciObserverFields($request, ['sha']);
            $path = $request['op'] === 'fast-runs' ? '/actions/workflows/ci.yml/runs' : '/actions/runs';
            return [$path . '?event=pull_request&head_sha=' . ciObserverSha($request['sha']), 'workflow_runs', 'ciObserverRun'];
        case 'lab-runs':
            ciObserverFields($request, ['branch']);
            $ref = $request['branch'];
            if (!is_string($ref) || !preg_match('/^[^\x00-\x20\x7f]{1,255}$/D', $ref)) {
                throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
            }
            return ['/actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&branch=' . rawurlencode($ref),
                'workflow_runs', 'ciObserverRun'];
        case 'full-runs':
            ciObserverFields($request, []);
            return ['/actions/workflows/full-ci.yml/runs?event=workflow_dispatch&branch=' . rawurlencode($branch),
                'workflow_runs', 'ciObserverRun'];
        case 'attempt-jobs':
            ciObserverFields($request, ['id', 'attempt']);
            return ['/actions/runs/' . ciObserverId($request['id']) . '/attempts/' . ciObserverId($request['attempt']) . '/jobs?',
                'jobs', 'ciObserverJob'];
        case 'locale':
            ciObserverFields($request, ['file', 'sha']);
            $file = $request['file'];
            if (!is_string($file) || !preg_match('~^locales/[a-zA-Z0-9_-]{1,40}\.json$~D', $file)) {
                throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
            }
            return ['/contents/' . $file . '?ref=' . ciObserverSha($request['sha']), 'object',
                static function (array $row) use ($file): array {
                    if (($row['path'] ?? null) !== $file || ($row['type'] ?? null) !== 'file' ||
                        ($row['encoding'] ?? null) !== 'base64' || !is_string($row['content'] ?? null) ||
                        base64_decode($row['content'], true) === false) {
                        throw new CiObserverFailure('github', 'github_invalid_response');
                    }
                    return ['content' => $row['content']];
                }];
    }
    throw new CiObserverFailure('protocol', 'observer_operation_denied', 422);
}

final class CiObserverSession
{
    private array $context;
    private array $credentials;
    private string $token = '';
    private int $expiresAt = 0;
    private bool $refreshed = false;
    private bool $opened = false;
    private bool $finished = false;

    public function __construct(private readonly Closure $request, private readonly Closure $binding, private readonly Closure $now)
    {
    }

    private function fence(): void
    {
        [$current] = ($this->binding)();
        if ($current['configDigest'] !== $this->context['configDigest']) {
            throw new CiObserverFailure('context', 'observer_context_changed', 409);
        }
    }

    private function issueToken(): void
    {
        $scope = productionAppTokenScope($this->context['repositoryId'], CI_OBSERVER_PERMISSIONS);
        $response = productionAppTokenResponse($this->credentials, $scope,
            fn (...$args) => ($this->request)(...$args)[0]);
        $expiresAt = $response['expires_at'] ?? null;
        $expiry = is_string($expiresAt) && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/D', $expiresAt)
            ? strtotime($expiresAt) : false;
        if ($expiry === false || $expiry <= ($this->now)() + 15) {
            throw new CiObserverFailure('installation', 'observer_token_expiry_invalid');
        }
        $token = productionInstallationTokenFromResponse($response);
        if (array_key_exists('repositories', $response)) {
            $ids = ciObserverList($response['repositories'], static fn (array $repo) => $repo['id'] ?? null);
            if ($ids !== [$this->context['repositoryId']]) {
                throw new CiObserverFailure('installation', 'github_app_installation_mismatch', 409);
            }
        }
        $this->token = $token;
        $this->expiresAt = $expiry;
    }

    private function refresh(): void
    {
        if ($this->refreshed) throw new CiObserverFailure('installation', 'github_token_invalid', 401);
        $this->refreshed = true;
        $this->fence();
        $this->issueToken();
    }

    private function read(string $path): array
    {
        if ($this->expiresAt <= ($this->now)() + 15) $this->refresh();
        try {
            return ($this->request)('observe_github', $this->token, 'GET', $path);
        } catch (CiObserverFailure $error) {
            if ($error->getCode() !== 401) throw $error;
            $this->refresh();
            return ($this->request)('observe_github', $this->token, 'GET', $path);
        }
    }

    private function verifyRepository(array $installation): array
    {
        [$row] = $this->read('/repositories/' . $this->context['repositoryId']);
        $identity = productionAppRepositoryMetadata($row, $installation);
        if ($identity['blocker'] !== null) throw new CiObserverFailure('repository', $identity['blocker'], 409);
        foreach (['repository', 'repositoryId', 'ownerId', 'ownerType', 'visibility'] as $field) {
            if ((string) $identity[$field] !== (string) $this->context[$field]) {
                throw new CiObserverFailure('repository', 'current_source_mismatch', 409);
            }
        }
        return ciObserverPick($row, 'id full_name visibility private default_branch fork archived disabled') + [
            'owner' => ciObserverPick($row['owner'], 'id login type'),
        ];
    }

    private function installation(): array
    {
        [$app, $installation] = productionAppInstallation($this->credentials,
            fn (...$args) => ($this->request)(...$args)[0]);
        if (($installation['account']['id'] ?? null) !== $this->context['ownerId'] ||
            ($installation['account']['type'] ?? null) !== $this->context['ownerType']) {
            throw new CiObserverFailure('installation', 'github_app_installation_mismatch', 409);
        }
        foreach (CI_OBSERVER_PERMISSIONS as $permission => $level) {
            if (!in_array($installation['permissions'][$permission] ?? null, [$level, 'write'], true)) {
                throw new CiObserverFailure('installation', 'github_permission_missing_' . $permission, 403);
            }
        }
        return [$app, $installation];
    }

    private function bot(array $app): array
    {
        return productionAppBot($app, $this->token, fn ($step, $token, $method, $path) => $this->read($path)[0]);
    }

    public function dispatch(array $request): array
    {
        $op = $request['op'] ?? null;
        if ($this->finished) throw new CiObserverFailure('protocol', 'observer_session_finished', 409);
        if ($op === 'probe') {
            ciObserverFields($request, []);
            if ($this->opened) throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
            $this->finished = true;
            return ['version' => CI_OBSERVER_VERSION, 'authority' => 'observation_only'];
        }
        if ($op === 'open') {
            ciObserverFields($request, ['version', 'passId']);
            if ($this->opened || $request['version'] !== CI_OBSERVER_VERSION || !is_string($request['passId']) ||
                !preg_match('/^[a-f0-9]{32}$/D', $request['passId'])) {
                throw new CiObserverFailure('protocol', 'observer_invalid_arguments', 422);
            }
            [$this->context, $this->credentials] = ($this->binding)();
            [$app, $installation] = $this->installation();
            $this->issueToken();
            $repository = $this->verifyRepository($installation);
            $bot = $this->bot($app);
            $this->fence();
            $this->context['policyDigest'] = ciObserverDigest([$this->context['policyDigest'], $bot]);
            $this->context += $bot + ['verifiedAt' => ($this->now)(), 'passId' => $request['passId']];
            $this->opened = true;
            return ['context' => $this->context, 'repository' => $repository];
        }
        if (!$this->opened) throw new CiObserverFailure('protocol', 'observer_session_required', 409);
        $this->fence();
        if ($op === 'finish') {
            ciObserverFields($request, []);
            [$app, $installation] = $this->installation();
            $this->verifyRepository($installation);
            if ($this->bot($app) !== ciObserverPick($this->context, 'botId botLogin')) {
                throw new CiObserverFailure('installation', 'github_app_installation_mismatch', 409);
            }
            $this->fence();
            $this->finished = true;
            return ['configDigest' => $this->context['configDigest'], 'passId' => $this->context['passId']];
        }
        [$route, $shape, $project] = ciObserverOperation($this->context['branch'], $request);
        $path = productionRepoPath($this->context['repository']) . $route;
        $data = $shape === 'object' ? $project(ciObserverObject($this->read($path)[0])) : $this->catalog($path, $shape, $project);
        $this->fence();
        return ['data' => $data];
    }

    private function catalog(string $path, string $shape, callable $project): array
    {
        $separator = str_ends_with($path, '?') ? '' : '&';
        $rows = [];
        $total = null;
        for ($page = 1; $page <= CI_OBSERVER_PAGE_LIMIT; $page++) {
            [$data, $next] = $this->read($path . $separator . 'per_page=30&page=' . $page);
            if ($shape === 'list') $entries = $data;
            else {
                $count = $data['total_count'] ?? null;
                if (!is_int($count) || $count < 0 || ($total !== null && $count !== $total)) {
                    throw new CiObserverFailure('github', 'observer_catalog_incomplete');
                }
                $total = $count;
                $entries = $data[$shape] ?? null;
            }
            $rows = array_merge($rows, ciObserverList($entries, $project));
            if (!$next) {
                if ($total !== null && $total !== count($rows)) {
                    throw new CiObserverFailure('github', 'observer_catalog_incomplete');
                }
                return $shape === 'list' ? $rows : ['total_count' => $total, $shape => $rows];
            }
        }
        throw new CiObserverFailure('github', 'observer_catalog_incomplete');
    }
}

function ciObserverWrite(array $message, int &$remaining): void
{
    $line = json_encode($message, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n";
    if (strlen($line) > min(CI_OBSERVER_RESPONSE_BYTES, $remaining)) {
        throw new CiObserverFailure('protocol', 'observer_response_too_large');
    }
    $remaining -= strlen($line);
    for ($offset = 0; $offset < strlen($line); $offset += $written) {
        $written = fwrite(STDOUT, substr($line, $offset));
        if (!$written) throw new CiObserverFailure('protocol', 'observer_output_failed');
    }
}

function ciObserverServe(CiObserverSession $session, int $deadline, int &$remaining): void
{
    $buffer = '';
    stream_set_blocking(STDIN, false);
    for ($messages = 0; $messages < CI_OBSERVER_REQUEST_LIMIT; $messages++) {
        while (($newline = strpos($buffer, "\n")) === false) {
            if (strlen($buffer) >= CI_OBSERVER_REQUEST_BYTES) {
                throw new CiObserverFailure('protocol', 'observer_request_too_large');
            }
            $time = min(20000000, (int) floor(($deadline - hrtime(true)) / 1000));
            $input = [STDIN];
            $write = $except = null;
            if ($time < 1 || stream_select($input, $write, $except, intdiv($time, 1000000), $time % 1000000) !== 1) {
                throw new CiObserverFailure('protocol', 'observer_timeout');
            }
            $part = fread(STDIN, min(4096, CI_OBSERVER_REQUEST_BYTES - strlen($buffer)));
            if ($part === false || ($part === '' && feof(STDIN))) {
                throw new CiObserverFailure('protocol', 'observer_session_incomplete');
            }
            $buffer .= $part;
        }
        $request = json_decode(substr($buffer, 0, $newline), true, 8);
        $buffer = substr($buffer, $newline + 1);
        if (!is_array($request) || array_is_list($request) || !is_string($request['op'] ?? null)) {
            throw new CiObserverFailure('protocol', 'observer_invalid_request', 422);
        }
        ciObserverWrite(['ok' => true] + $session->dispatch($request), $remaining);
        if (in_array($request['op'], ['finish', 'probe'], true)) return;
    }
    throw new CiObserverFailure('protocol', 'observer_budget_exhausted');
}

function ciObserverMain(): int
{
    $remaining = CI_OBSERVER_TOTAL_BYTES;
    try {
        if (PHP_SAPI !== 'cli' || posix_geteuid() !== 0 || getenv('SSH_ORIGINAL_COMMAND') !== CI_OBSERVER_COMMAND) {
            throw new CiObserverFailure('transport', 'observer_command_denied', 403);
        }
        umask(0077);
        $deadline = hrtime(true) + 175000000000;
        $session = new CiObserverSession(ciObserverGithubTransport($deadline),
            static fn () => ciObserverBinding(PRODUCTION_UPDATE_VAULT, PRODUCTION_UPDATE_STATE), time(...));
        ciObserverServe($session, $deadline, $remaining);
        return 0;
    } catch (Throwable $error) {
        $failure = match (true) {
            $error instanceof CiObserverFailure => $error->response(),
            $error instanceof ProductionUpdateFailure => ['stage' => $error->step, 'reason' => $error->reason,
                'httpStatus' => $error->getCode(), 'retryAt' => null],
            default => ['stage' => 'broker', 'reason' => 'observer_internal_error', 'httpStatus' => 0, 'retryAt' => null],
        };
        try {
            $errorBudget = 1024;
            ciObserverWrite(['ok' => false, 'error' => $failure], $errorBudget);
        } catch (Throwable) {
            // The caller can still detect the failed session from the exit status.
        }
        return 2;
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    ini_set('display_errors', '0');
    ini_set('log_errors', '0');
    exit(ciObserverMain());
}
