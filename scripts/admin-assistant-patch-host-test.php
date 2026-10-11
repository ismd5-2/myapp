<?php
declare(strict_types=1);
require __DIR__ . '/admin-assistant-patch.php';
function checkPatch(bool $value): void { if (!$value) throw new RuntimeException('assertion_failed'); }
checkPatch(patchPathAllowed('services/notes.js'));
foreach (['../services/notes.js','services/auth.js','services/secretCrypto.js','routers/index.js','deploy.sh','.github/workflows/ci.yml'] as $path) checkPatch(!patchPathAllowed($path));
$before = "module.exports = 1;\n";
$good = ['files' => [['path' => 'services/notes.js', 'beforeHash' => hash('sha256', $before), 'content' => "module.exports = 2;\n"]]];
checkPatch(patchValidate($good, static function () use ($before): string { return $before; }) === $good);
foreach (['wrong_hash', 'duplicate', 'traversal', 'large', 'secret', 'extra'] as $case) {
    $bad = $good;
    if ($case === 'wrong_hash') $bad['files'][0]['beforeHash'] = str_repeat('0',64);
    if ($case === 'duplicate') $bad['files'][] = $bad['files'][0];
    if ($case === 'traversal') $bad['files'][0]['path'] = '../services/notes.js';
    if ($case === 'large') $bad['files'][0]['content'] = str_repeat('x',48001);
    if ($case === 'secret') $bad['files'][0]['content'] = '-----BEGIN PRIVATE KEY-----';
    if ($case === 'extra') $bad['command'] = 'id';
    try { patchValidate($bad, static function () use ($before): string { return $before; }); throw new RuntimeException('accepted_bad_patch'); }
    catch (RuntimeException $e) { checkPatch($e->getMessage() !== 'accepted_bad_patch'); }
}
foreach (['../receipt', str_repeat('a',23), str_repeat('a',24) . ';id'] as $id) {
    try { patchId($id); throw new RuntimeException('accepted_bad_id'); }
    catch (RuntimeException $e) { checkPatch($e->getMessage() !== 'accepted_bad_id'); }
}
echo "PASS: host path, exact bytes, schema, bounds, secrets, duplicate and receipt-id checks\n";
