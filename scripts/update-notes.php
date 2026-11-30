<?php
declare(strict_types=1);

// Read only immutable Git objects. The caller supplies its existing Git command runner.
function updateChangeSummary(string $baseline, string $target, callable $git): array
{
    $result = ['baselineSha' => $baseline, 'targetSha' => $target, 'fromVersion' => '',
        'toVersion' => '', 'source' => 'unavailable', 'items' => [], 'commitCount' => null,
        'truncated' => false];
    if (!preg_match('/^[a-f0-9]{40}$/D', $baseline) || !preg_match('/^[a-f0-9]{40}$/D', $target)) return $result;
    try {
        if ($git(['merge-base', $baseline, $target]) !== $baseline) return $result;
        foreach (['fromVersion' => $baseline, 'toVersion' => $target] as $key => $sha) {
            $package = json_decode($git(['show', $sha . ':package.json']), true);
            $version = $package['version'] ?? '';
            $result[$key] = is_string($version) && preg_match('/^[0-9A-Za-z.+-]{1,64}$/D', $version) ? $version : '';
        }
        $range = $baseline . '..' . $target;
        $count = $git(['rev-list', '--count', $range]);
        if (!ctype_digit($count)) return $result;
        $result['commitCount'] = (int) $count;
        if ($baseline === $target) return array_replace($result, ['source' => 'none']);
        $diff = $git(['diff', '--no-ext-diff', '--no-textconv', '--unified=0', $baseline, $target, '--', 'CHANGELOG.md']);
        $items = [];
        foreach (preg_split('/\R/u', $diff) ?: [] as $line) {
            if (preg_match('/^\+[-*] +(.+)$/u', $line, $match)) $items[] = $match[1];
        }
        $source = 'changelog';
        if (!$items) {
            $source = 'commits';
            $items = preg_split('/\R/u', $git(['log', '--first-parent', '--format=%s', '-n', '21', $range])) ?: [];
        }
        $items = array_values(array_unique(array_filter(array_map(static function (string $text): string {
            $text = trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $text) ?? '');
            // Preserve UTF-8 boundaries without depending on mbstring on the host.
            preg_match('/^.{0,600}/us', $text, $match);
            return ($match[0] ?? '') . (strlen($text) > strlen($match[0] ?? '') ? '…' : '');
        }, $items))));
        return array_replace($result, ['source' => $source, 'items' => array_slice($items, 0, 12),
            'truncated' => count($items) > 12]);
    } catch (Throwable) {
        return $result;
    }
}
