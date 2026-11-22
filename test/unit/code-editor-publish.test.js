"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24);
const { phpAvailable, skipMessage } = require("../helpers/php");
test("batch snapshots: changed files only, deletions, explicit save and post-submit draft preservation", async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "editor-publish-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const previous = process.env.RELEASE_SHA;
  t.after(() => {
    if (previous === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = previous;
  });
  process.env.RELEASE_SHA = "1".repeat(40);
  const source = path.join(temp, "source");
  await fs.mkdir(path.join(source, "services"), { recursive: true });
  for (const name of ["a", "b", "c"])
    await fs.writeFile(path.join(source, "services/" + name + ".js"), "const " + name + " = 1;\n");
  const editor = createService(path.join(temp, "drafts"));
  await editor.seed(owner, source);
  assert.deepEqual((await editor.publicationSnapshot(owner, source)).files, []);
  const a = await editor.read(owner, "services/a.js"),
    b = await editor.read(owner, "services/b.js");
  await editor.save(owner, { ...a, content: "const a = 2;\n" });
  await editor.remove(owner, { path: b.path, revision: b.revision });
  await editor.create(owner, { path: "services/new.php" });
  const snapshot = await editor.publicationSnapshot(owner, source);
  assert.deepEqual(snapshot.files.map(f => f.path).sort(), ["services/a.js", "services/b.js", "services/new.php"]);
  assert.equal(snapshot.files.find(f => f.path === b.path).base64, null);
  assert.equal(snapshot.files.find(f => f.path.endsWith("new.php")).beforeHash, null);
  assert.equal((await editor.publication(owner)).id, undefined, "saving does not create or submit a release");
  const saved = await editor.read(owner, a.path);
  await editor.save(owner, { ...saved, content: "const a = 3;\n" });
  await editor.publicationComplete(owner, { hashes: snapshot.hashes, result: { mergeSha: "2".repeat(40) } });
  process.env.RELEASE_SHA = "2".repeat(40);
  const pending = await editor.publicationSnapshot(owner, source);
  assert.equal(pending.files.length, 1);
  assert.equal(Buffer.from(pending.files[0].base64, "base64").toString(), "const a = 3;\n");
  assert.equal(
    (await editor.entries(owner)).some(e => e.name.startsWith(".baseline") || e.name.startsWith(".publication")),
    false
  );
  await assert.rejects(editor.read(owner, ".baseline.json"));
});
test("baseline refresh updates untouched drafts, preserves edits, and refuses same-file conflicts before writes", async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "editor-baseline-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const previous = process.env.RELEASE_SHA;
  t.after(() => {
    if (previous === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = previous;
  });
  process.env.RELEASE_SHA = "1".repeat(40);
  const source = path.join(temp, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "a.js"), "const a = 1;");
  await fs.writeFile(path.join(source, "b.js"), "const b = 1;");
  const editor = createService(path.join(temp, "drafts"));
  await editor.seed(owner, source);
  const a = await editor.read(owner, "a.js");
  await editor.save(owner, { ...a, content: "const a = 2;" });
  await fs.writeFile(path.join(source, "b.js"), "const b = 2;");
  process.env.RELEASE_SHA = "2".repeat(40);
  const rebased = await editor.publicationSnapshot(owner, source);
  assert.equal(rebased.baseSha, "2".repeat(40));
  assert.deepEqual(
    rebased.files.map(f => f.path),
    ["a.js"]
  );
  assert.equal((await editor.read(owner, "b.js")).content, "const b = 2;");
  await fs.writeFile(path.join(source, "a.js"), "const a = 5;");
  await fs.writeFile(path.join(source, "b.js"), "const b = 5;");
  process.env.RELEASE_SHA = "3".repeat(40);
  await assert.rejects(editor.publicationSnapshot(owner, source), e => e.message === "code_editor.publish_stale");
  assert.equal(
    (await editor.read(owner, "b.js")).content,
    "const b = 2;",
    "conflicts are checked before refreshing any file"
  );
  assert.equal((await editor.read(owner, "a.js")).content, "const a = 2;");
  const reset = await editor.source(owner, { path: "a.js" }, source);
  assert.equal(reset.content, "const a = 5;");
  assert.equal((await editor.history(owner, "a.js")).length, 2);
  assert.deepEqual((await editor.publicationSnapshot(owner, source)).files, []);
  await assert.rejects(editor.source(owner, { path: ".env" }, source));
});
test("publisher contract: explicit revision, no source in public state, fixed SSH commands", () => {
  const publisher = require("../../services/codeEditorPublish");
  const updates = require("../../services/systemUpdates");
  const snapshot = { baseSha: "a".repeat(40), files: [{ path: "a.js", base64: "YQ==" }] };
  assert.notEqual(publisher.revision(snapshot), publisher.revision({ ...snapshot, files: [] }));
  assert.deepEqual(publisher.publicState({ id: "id", hashes: { secret: "hash" }, result: { status: "ci" } }), {
    id: "id",
    status: "ci"
  });
  assert.equal(updates.allowed("editor-publish " + "a".repeat(24) + " " + "b".repeat(40)), true);
  assert.equal(updates.allowed("editor-status " + "a".repeat(24)), true);
  assert.equal(updates.allowed("editor-apply " + "a".repeat(24) + " " + "b".repeat(40)), true);
  assert.equal(updates.allowed("editor-log " + "a".repeat(24) + " build 0"), true);
  assert.equal(updates.allowed("editor-log " + "a".repeat(24) + " ../build 0"), false);
  for (const invalid of [
    "editor-publish ../escape x",
    "editor-status a;id",
    "editor-publish " + "a".repeat(24) + " main"
  ])
    assert.equal(updates.allowed(invalid), false);
});
test(
  "host validation: scope, exact before hash, secret/limits, complete CI and exact structured runtime SHA",
  { skip: !phpAvailable && skipMessage },
  () => {
    const script = `require 'scripts/code-editor-publish.php';
function check($v) { if (!$v) throw new Exception('assertion'); }
function reject($f) { try { $f(); } catch (RuntimeException $e) { return; } throw new Exception('expected rejection'); }
check(editorPath('services/addons/test.php'));
check(editorPath('README.md'));
foreach (['../a.js','services/../a.js','/a.js','.env','scripts/update-agent.php','.github/workflows/ci.yml','android/a.js','node_modules/a.js'] as $p) check(!editorPath($p));
$f = ['files'=>[['path'=>'services/a.js','beforeHash'=>str_repeat('a',64),'base64'=>base64_encode('const a = 1;')]]];
check(count(editorFiles($f)) === 1);
$large=$f; $large['files'][0]['base64']=base64_encode(str_repeat('x', 3*1024*1024));
reject(fn()=>editorFiles($large));
$large['unlimited']=true; check(count(editorFiles($large)) === 1);
$many=['files'=>[]]; for($i=0;$i<101;$i++) $many['files'][]=['path'=>'services/file'.$i.'.js','beforeHash'=>null,'base64'=>base64_encode('x')];
reject(fn()=>editorFiles($many));
$many['unlimited']=true; check(count(editorFiles($many)) === 101);
$size=3*1024*1024;
check(strlen(editorCommand([PHP_BINARY,'-r','echo str_repeat("x", '.$size.');'], getcwd(), 10, null, 0)) === $size);
check(strlen(editorCommand([PHP_BINARY,'-r','echo str_repeat("x", '.$size.');'], getcwd(), 10)) === 2097152);

$bad=$f; $bad['files'][0]['beforeHash']='main'; reject(fn()=>editorFiles($bad));
$bad=$f; $bad['files'][0]['base64']=base64_encode('-----BEGIN RSA PRIVATE KEY-----'); reject(fn()=>editorFiles($bad));
$bad=$f; $bad['files'][]=$bad['files'][0]; reject(fn()=>editorFiles($bad));
$bad=$f; $bad['files'][0]['base64']='!invalid'; reject(fn()=>editorFiles($bad));
$sha=str_repeat('a',40);
$run=['id'=>1,'head_sha'=>$sha,'event'=>'pull_request','path'=>'.github/workflows/ci.yml','status'=>'completed','conclusion'=>'success'];
check(editorChecks(['total_count'=>1,'workflow_runs'=>[$run]],$sha)['ready']);
check(!editorChecks(['total_count'=>0,'workflow_runs'=>[]],$sha)['ready']);
$bad=$run; $bad['conclusion']='skipped'; reject(fn()=>editorChecks(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
$bad=$run; $bad['path']='.github/workflows/other.yml'; $bad['conclusion']='failure';
reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$bad]],$sha));
reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run]],$sha));
$deploy=['id'=>10,'head_sha'=>$sha,'head_branch'=>'main','status'=>'completed','conclusion'=>'skipped'];
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$deploy]],$sha));
$cancelled=$deploy; $cancelled['conclusion']='cancelled';
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$cancelled]],$sha));
$active=$deploy; $active['id']=11; $active['status']='in_progress'; $active['conclusion']=null;
check(!editorDeployment(['total_count'=>2,'workflow_runs'=>[$deploy,$active]],$sha));
$good=$active; $good['status']='completed'; $good['conclusion']='success';
check(editorDeployment(['total_count'=>2,'workflow_runs'=>[$deploy,$good]],$sha));
$deploy['id']=12;
check(editorDeployment(['total_count'=>2,'workflow_runs'=>[$good,$deploy]],$sha));
$bad=$good; $bad['conclusion']='failure';
reject(fn()=>editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
$bad=$good; $bad['head_sha']=str_repeat('b',40);
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
$bad=$good; $bad['head_branch']='other';
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
reject(fn()=>editorDeployment(['total_count'=>2,'workflow_runs'=>[$good]],$sha));
$ready=['ready'=>true,'release'=>['releaseSha'=>$sha]]; $health=['status'=>'ok','release'=>['releaseSha'=>$sha]];
check(editorReady($ready,$health,$sha));
$health['release']['releaseSha']=str_repeat('b',40); check(!editorReady($ready,$health,$sha));
$temp = sys_get_temp_dir().'/editor-host-'.bin2hex(random_bytes(6));
mkdir($temp,0700);
define('STATE_DIR', $temp);
$id=str_repeat('d',24);
$result=editorStart($id,$sha,json_encode(['files'=>[['path'=>'.env','beforeHash'=>null,'base64'=>base64_encode('fake')]]]));
check($result['status']==='failed' && $result['code']==='publish_path');
check(editorStatus($id)===$result);
check(editorStart($id,$sha,'{}')===$result);
check(!is_file(editorDir().'/'.$id.'.input'));
$log=editorDir().'/'.$id.'.checks.log';
file_put_contents($log, "Fixture failed in services/example.js:5\nAuthorization: Bearer fake\n" . str_repeat("fixture line\n", 45));
$page=editorLogPage($id,'checks',0);
check(str_contains($page['lines'][0],'services/example.js:5') && $page['lines'][1]==='[redacted]');
check(count($page['lines'])===40 && $page['next']===40 && editorLogPage($id,'checks',40)['next']===null);
reject(fn()=>editorLogPage($id,'../checks',0));
unlink($log);
$tree=$temp.'/tree'; $outside=$temp.'/outside'; mkdir($tree); mkdir($outside);
mkdir($tree.'/services'); symlink($outside,$tree.'/services/link');
reject(fn()=>editorApply($tree,[['path'=>'services/link/new/file.js','beforeHash'=>null,'base64'=>base64_encode('fake')]]));
check(!file_exists($outside.'/new'));
unlink($tree.'/services/link'); rmdir($tree.'/services'); rmdir($tree); rmdir($outside);
unlink(editorDir().'/'.$id.'.json'); unlink(editorDir().'/submit.lock'); rmdir(editorDir()); rmdir($temp);
check(editorFailure(['status'=>'pushing'],new RuntimeException('github_evidence_unavailable',403))['status']==='failed');
check(editorFailure(['status'=>'merging'],new RuntimeException('github_evidence_unavailable',401))['status']==='failed');
check(editorFailure(['status'=>'merging'],new RuntimeException('github_evidence_unavailable'))['status']==='unknown');
echo "HOST_CONTRACT_PASS";
`;
    assert.match(
      execFileSync("php", ["-r", script], { cwd: path.resolve(__dirname, "../.."), encoding: "utf8" }),
      /HOST_CONTRACT_PASS/
    );
  }
);
