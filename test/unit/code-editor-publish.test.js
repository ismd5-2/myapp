"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { createRequire } = require("node:module");
const vm = require("node:vm");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24);
const { phpAvailable, skipMessage } = require("../helpers/php");

test(
  "host streams and redacts editor output before exit, then switches log phases",
  { skip: !phpAvailable && skipMessage },
  async t => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "editor-live-"));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const id = "a".repeat(24);
    const php = path.resolve(__dirname, "../../scripts/code-editor-publish.php");
    const fixture = String.raw`
    require $argv[1];
    define('STATE_DIR', $argv[2]);
    $id = $argv[3];
    $dir = editorDir();
    $command = <<<'CHILD'
    echo "syntax ok\nAuthorization: Bearer test-token\n-----BEGIN PRIVATE KEY-----\nprivate-fixture-body\n";
    flush();
    while (!file_exists($argv[1])) { clearstatcache(); usleep(50000); }
    fwrite(STDERR, "-----END PRIVATE KEY-----\nISMD5_EDITOR_CHECK_PHASE tests\nTest 1 passed\n");
    exit(3);
    CHILD;
    try {
      editorCommand([PHP_BINARY, '-r', $command, STATE_DIR . '/continue'], STATE_DIR, 5, "$dir/$id.checks.log",
        switchPhase: fn ($line) => $line === 'ISMD5_EDITOR_CHECK_PHASE tests' ? "$dir/$id.tests.log" : null);
    } catch (EditorCommandError $error) {
      echo json_encode(['exit' => $error->exitStatus, 'logs' => editorLiveStatus($id)['logs']]);
    }
  `;
    const child = spawn("php", ["-r", fixture, php, temp, id]);
    const finished = once(child, "close");
    let output = "",
      error = "";
    child.stdout.on("data", chunk => (output += chunk));
    child.stderr.on("data", chunk => (error += chunk));
    t.after(() => child.kill());
    const file = path.join(temp, "code-editor", id + ".checks.log");
    let live = "";
    for (let probe = 0; probe < 40 && !live.includes("syntax ok"); probe++) {
      await wait(50);
      live = await fs.readFile(file, "utf8").catch(() => "");
    }
    assert.equal(child.exitCode, null, error);
    assert.match(live, /syntax ok\n\[redacted\]/);
    assert.doesNotMatch(live, /test-token|private-fixture-body/);
    await fs.writeFile(path.join(temp, "continue"), "");
    assert.equal((await finished)[0], 0, error);
    const result = JSON.parse(output);
    assert.equal(result.exit, 3);
    assert.ok(result.logs.tests.lines.includes("Test 1 passed"));
    assert.ok(!result.logs.checks.lines.includes("Test 1 passed"));
  }
);
test("publisher normalizes commit details and keeps them bound to the already-pushed branch on retry", async () => {
  const filename = path.resolve(__dirname, "../../services/codeEditorPublish.js");
  const localRequire = createRequire(filename);
  const repository = "sample-team/widget";
  const snapshot = { baseSha: "a".repeat(40), files: [{ path: "worker.js", base64: "eA==" }] };
  const submissions = [];
  let state = {};
  const module = { exports: {} };
  const dependencies = {
    "./codeEditor": {
      publication: async (_owner, next) => (next ? (state = next) : state),
      publicationSnapshot: async () => snapshot
    },
    "./adminEditorPolicy": { unlimited: () => true },
    "./systemUpdates": {
      readSetup: async () => ({ identity: { configuredName: repository } }),
      run: async (command, input) => {
        submissions.push(JSON.parse(input));
        return { id: command.split(" ")[1], repository, status: "failed", retryable: true };
      }
    }
  };
  vm.runInNewContext(await fs.readFile(filename, "utf8"), {
    module,
    process,
    require: name => dependencies[name] || localRequire(name)
  });
  const publisher = module.exports;
  const revision = publisher.revision(snapshot);
  for (const options of [
    { commitMessage: " " },
    { commitMessage: "two\nlines" },
    { commitMessage: "x".repeat(121) },
    { commitMessage: "Sửa worker", commitDescription: "x".repeat(4001) },
    { commitDescription: "Missing title" },
    { commitMessage: "Title", commitDescription: null }
  ]) {
    await assert.rejects(publisher.publish(owner, revision, options), { statusCode: 400 });
  }
  assert.equal(submissions.length, 0);
  const details = { commitMessage: "Sửa worker", commitDescription: "# Lý do\n\nSửa cách ghi log." };
  const result = await publisher.publish(owner, revision, {
    repository,
    commitMessage: "  " + details.commitMessage + "  ",
    commitDescription: details.commitDescription.replaceAll("\n", "\r\n")
  });
  assert.deepEqual(submissions[0], { files: snapshot.files, unlimited: true, repository, ...details });
  assert.equal(result.commitMessage, undefined);
  assert.deepEqual({ ...(await publisher.changes(owner)).retry }, { repository, ...details });
  await assert.rejects(publisher.publish(owner, revision, { repository, commitMessage: "Title changed" }), {
    statusCode: 409
  });
  assert.equal(submissions.length, 1);
  assert.equal((await publisher.publish(owner, revision, { repository, ...details })).id, result.id);
  assert.deepEqual(submissions[1], { resume: true });
  assert.deepEqual({ ...(await publisher.changes(owner)).retry }, { repository, ...details });
});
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
test("editor transport sends the exact batch for Apply, Check and Push through SSH", async t => {
  const { generateKeyPairSync, createHash } = require("node:crypto");
  const { Server, utils } = require("ssh2");
  const updates = require("../../services/systemUpdates");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "editor-ssh-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  const privateKeyPath = path.join(directory, "key");
  await fs.writeFile(privateKeyPath, privateKey, { mode: 0o600 });
  const received = [];
  const server = new Server({ hostKeys: [privateKey] }, client => {
    client.on("authentication", auth => auth.accept());
    client.on("ready", () => {
      client.on("session", accept => {
        accept().on("exec", (acceptExec, _reject, info) => {
          const stream = acceptExec();
          const chunks = [];
          stream.on("data", chunk => chunks.push(chunk));
          stream.on("end", () => {
            received.push([info.command, Buffer.concat(chunks).toString()]);
            stream.write(JSON.stringify({ status: "queued" }) + "\n");
            stream.exit(0);
            stream.end();
          });
        });
      });
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = {
    UPDATE_SSH_ENABLED: "true",
    UPDATE_SSH_HOST: "127.0.0.1",
    UPDATE_SSH_PORT: String(server.address().port),
    UPDATE_SSH_USER: "editor-test",
    UPDATE_SSH_PRIVATE_KEY: privateKeyPath,
    UPDATE_SSH_FINGERPRINT:
      "SHA256:" +
      createHash("sha256").update(utils.parseKey(privateKey).getPublicSSH()).digest("base64").replace(/=+$/, "")
  };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const id = "d".repeat(24),
    sha = "b".repeat(40);
  for (const mode of ["apply", "check", "publish"]) {
    const command = "editor-" + mode + " " + id + " " + sha;
    const body = JSON.stringify({
      files: [
        { path: "services/example.js", beforeHash: null, base64: Buffer.alloc(192 * 1024, 97).toString("base64") }
      ],
      ...(mode !== "publish" ? { owner, runTests: mode === "check", runtimeSha: sha } : {})
    });
    assert.deepEqual(await updates.run(command, body), { status: "queued" });
    assert.deepEqual(received.at(-1), [command, body]);
  }
  await assert.rejects(updates.run("editor-status " + id, "{}"), { i18nKey: "errors.validation" });
  await assert.rejects(updates.run("editor-apply " + id + " main", "{}"), { i18nKey: "errors.validation" });
  t.mock.method(require("../../services/adminEditorPolicy"), "cap", () => 2);
  await assert.rejects(updates.run("editor-apply " + id + " " + sha, '{"files":[]}'), {
    statusCode: 413,
    i18nKey: "code_editor.release_publish_limit"
  });
  assert.equal(received.length, 3);
});

test(
  "editor push supplies GitHub App credentials only to the exact HTTPS repository",
  { skip: !phpAvailable && skipMessage },
  async t => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "editor-github-push-"));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await fs.writeFile(
      path.join(temp, "git"),
      String.raw`#!/bin/sh
set -eu
for arg in "$@"; do
    case "$arg" in
        *"$ISMD5_EDITOR_GITHUB_TOKEN"*) exit 1 ;;
        credential.helper=!*) helper=$arg ;;
        credential.useHttpPath=true) use_path=$arg ;;
        http.followRedirects=false) redirects_disabled=1 ;;
        push) push=1 ;;
        https://github.com/owner/widget.git) remote=1 ;;
        HEAD:refs/heads/editor/dddddddddddddddddddddddd) branch=1 ;;
    esac
done
[ "$redirects_disabled$push$remote$branch" = 1111 ]
read_credential() {
    printf 'protocol=%s\nhost=%s\npath=%s\n\n' "$1" "$2" "$3" |
        "$EDITOR_TEST_GIT" -c "$helper" -c "$use_path" credential fill
}
credential=$(read_credential https github.com owner/widget.git)
printf '%s\n' "$credential" | grep -qx 'username=x-access-token'
printf '%s\n' "$credential" | grep -qx 'password=ghs_editor_installation_fixture'
if read_credential https github.com owner/elsewhere.git >/dev/null 2>&1; then exit 1; fi
if read_credential https unrelated.invalid owner/widget.git >/dev/null 2>&1; then exit 1; fi
if read_credential http github.com owner/widget.git >/dev/null 2>&1; then exit 1; fi
`,
      { mode: 0o700 }
    );
    const script = `require 'scripts/code-editor-publish.php';
define('STATE_DIR', getenv('EDITOR_TEST_STATE'));
editorPush(STATE_DIR, str_repeat('d', 24), 'owner/widget', 'ghs_editor_installation_fixture');`;
    execFileSync("php", ["-r", script], {
      cwd: path.resolve(__dirname, "../.."),
      env: {
        ...process.env,
        PATH: temp + path.delimiter + process.env.PATH,
        EDITOR_TEST_GIT: git,
        EDITOR_TEST_STATE: temp
      }
    });
    assert.equal(await fs.readFile(path.join(temp, "code-editor", "d".repeat(24) + ".push.log"), "utf8"), "");
  }
);

test(
  "host validation: scope, exact before hash, secret/limits, complete CI and exact structured runtime SHA",
  { skip: !phpAvailable && skipMessage },
  () => {
    const script = `require 'scripts/code-editor-publish.php';
function check($v) { if (!$v) throw new Exception('assertion'); }
function reject($f) { try { $f(); } catch (RuntimeException $e) { return; } throw new Exception('expected rejection'); }
check(editorPath('services/addons/test.php'));
check(editorPath('README.md'));
foreach (['../a.js','services/../a.js','/a.js','.env','locales/runtime/a.json','.git/config','node_modules/a.js'] as $p) check(!editorPath($p));
foreach (['scripts/update-agent.php','.github/workflows/ci.yml','android/a.js','Dockerfile','docker-compose.yml','public/assets/logo.png','.env.example'] as $p) check(editorPath($p));
check(editorNeedsWorkflowWrite(['.github/workflows/ci.yml']));
check(!editorNeedsWorkflowWrite(['.github/dependabot.yml','server.js']));
check(editorChangesReleaseGate(['scripts/ci-fast.js']));
check(!editorChangesReleaseGate(['server.js','android/a.js']));
check(editorPendingPaths(['server.js','.github/workflows/ci.yml','android/a.js','docker-compose.yml',
    'deploy.sh','scripts/production-updates.php','scripts/nginx-manager-host.py','scripts/admin-disk-usage.py','error-pages/503.html'])===
    ['.github/workflows/ci.yml','android/a.js','docker-compose.yml','deploy.sh','scripts/production-updates.php',
        'scripts/nginx-manager-host.py','scripts/admin-disk-usage.py','error-pages/503.html'], 'pending host and repository paths');
$f = ['files'=>[['path'=>'services/a.js','beforeHash'=>str_repeat('a',64),'base64'=>base64_encode('const a = 1;')]]];
check(count(editorFiles($f)) === 1);
$large=$f; $large['files'][0]['base64']=base64_encode(str_repeat('x', 13*1024*1024));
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
$branch='editor/'.str_repeat('a',24);
$run['head_branch']=$branch; $run['run_attempt']=2;
$repo='sample-lab/widget'; $base=str_repeat('b',40);
$repository=['id'=>78102345,'private'=>true,'full_name'=>$repo];
$identity=['botId'=>1234,'botLogin'=>'fixture-app[bot]','repositoryId'=>78102345];
$pr=['user'=>['id'=>1234,'login'=>'fixture-app[bot]','type'=>'Bot'],'state'=>'open','draft'=>false,
    'head'=>['ref'=>$branch,'sha'=>$sha,'repo'=>$repository],
    'base'=>['ref'=>'main','sha'=>$base,'repo'=>$repository]];
check(editorAppPr($pr,$repo,$branch,$sha,$base,$identity));
$newIdentity=array_replace($identity,['repositoryId'=>987654321]);
$newPr=$pr;
$newPr['head']['repo']['id']=$newPr['base']['repo']['id']=987654321;
check(editorAppPr($newPr,$repo,$branch,$sha,$base,$newIdentity));
check(!editorAppPr($newPr,$repo,$branch,$sha,$base,$identity));
$newCi=$run+['repository'=>['id'=>987654321]];
check(editorChecks(['total_count'=>1,'workflow_runs'=>[$newCi]],$sha,$branch,987654321)['ready']);
reject(fn()=>editorChecks(['total_count'=>1,'workflow_runs'=>[$newCi]],$sha,$branch,78102345));
$calls=[];
$readExisting=function($repository,$step,$path) use (&$calls,$pr) {
    $calls[]=$step;
    check(str_contains($path,'head=sample-lab%3Aeditor%2F'));
    return [$pr];
};
check(editorOpenPr($repo,$branch,$sha,$base,$identity,false,$readExisting)===$pr);
check($calls===['read_editor_pr']);
$wrong=$pr; $wrong['head']['sha']=$base;
reject(fn()=>editorOpenPr($repo,$branch,$sha,$base,$identity,false,fn()=>[$wrong]));
$calls=[];
$create=function($repository,$step,$path,$body=null) use (&$calls,$pr,$branch) {
    $calls[]=$step;
    if ($body===null) return [];
    check($body['head']===$branch && $body['base']==='main');
    return $pr;
};
check(editorOpenPr($repo,$branch,$sha,$base,$identity,false,$create)===$pr);
check($calls===['read_editor_pr','create_editor_pr']);
check(editorCommitDetails([])===null);
$details=editorCommitDetails(['commitMessage'=>'  Sửa worker  ', 'commitDescription'=>"  # Lý do\r\n\r\nDòng thứ hai.  "]);
check($details===['commitMessage'=>'Sửa worker','commitDescription'=>"# Lý do\n\nDòng thứ hai."]);
check(editorCommitDetails(['commitMessage'=>'Title'])['commitDescription']==='');
reject(fn()=>editorCommitDetails(['commitMessage'=>"Title\nOther"]));
reject(fn()=>editorCommitDetails(['commitMessage'=>str_repeat('ệ',121)]));
reject(fn()=>editorCommitDetails(['commitMessage'=>'Title','commitDescription'=>str_repeat('ệ',4001)]));
reject(fn()=>editorCommitDetails(['commitMessage'=>'Title','commitDescription'=>null]));
check(editorSquashPayload($sha,$details)===['sha'=>$sha,'merge_method'=>'squash',
    'commit_title'=>$details['commitMessage'],'commit_message'=>$details['commitDescription']]);
check(editorSquashPayload($sha,null)===['sha'=>$sha,'merge_method'=>'squash']);
$createWithDetails=function($repository,$step,$path,$body=null) use ($details,$pr) {
    if ($body===null) return [];
    check($body['title']===$details['commitMessage'] && $body['body']===$details['commitDescription']);
    return $pr;
};
check(editorOpenPr($repo,$branch,$sha,$base,$identity,false,$createWithDetails,$details)===$pr);
$bad=$pr; $bad['user']['login']='other-app[bot]'; check(!editorAppPr($bad,$repo,$branch,$sha,$base,$identity));
$bad=$pr; $bad['draft']=true; check(!editorAppPr($bad,$repo,$branch,$sha,$base,$identity));
$bad=$pr; $bad['head']['repo']['private']=false; check(!editorAppPr($bad,$repo,$branch,$sha,$base,$identity));
$public=$pr; $public['head']['repo']['private']=$public['base']['repo']['private']=false;
check(editorAppPr($public,$repo,$branch,$sha,$base,$identity,true));
$bad=$public; $bad['base']['repo']['id']=42; check(!editorAppPr($bad,$repo,$branch,$sha,$base,$identity,true));
$bad=$public; $bad['head']['repo']['full_name']='fork/widget'; check(!editorAppPr($bad,$repo,$branch,$sha,$base,$identity,true));
$lab=$run; $lab['id']=2; $lab['path']='.github/workflows/quangpro-lab-ci.yml'; $lab['conclusion']='skipped';
check(editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$lab]],$sha,$branch)['ready']);
reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$lab]],$sha));
$bad=$lab; $bad['conclusion']='failure'; reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$bad]],$sha,$branch));
$bad=$lab; $bad['path']='.github/workflows/ui-ci.yml'; reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$bad]],$sha,$branch));
$bad=$lab; $bad['head_branch']='other'; reject(fn()=>editorChecks(['total_count'=>2,'workflow_runs'=>[$run,$bad]],$sha,$branch));

$job=['run_id'=>1,'run_attempt'=>2,'status'=>'completed','conclusion'=>'success'];
$fast=$job+['name'=>'Fast checks','steps'=>array_map(fn($name)=>['name'=>$name,'conclusion'=>'success'],
    ['Run targeted PR checks','Verify checked-in Test Registry','Verify required exact-head feature suites'])];
$native=$job+['name'=>'Native contract tests','steps'=>[]];
$jobs=['total_count'=>2,'jobs'=>[$fast,$native]];
check(editorCiJobEvidence($run,$jobs,$sha,$branch,[]));
check(!editorCiJobEvidence($run,$jobs,$sha,$branch,['ci-standard']));
check(!editorCiJobEvidence($run,$jobs,$sha,$branch,['full-ci-required']));
$bad=$jobs; $bad['jobs'][0]['steps'][2]['conclusion']='skipped';
check(!editorCiJobEvidence($run,$bad,$sha,$branch,[]));
$bad=$jobs; $bad['jobs'][0]['run_attempt']=1;
check(!editorCiJobEvidence($run,$bad,$sha,$branch,[]));
$bad=$jobs; $bad['total_count']=3;
check(!editorCiJobEvidence($run,$bad,$sha,$branch,[]));
$bad=$jobs; $bad['jobs'][0]['steps'][]=$bad['jobs'][0]['steps'][2];
check(!editorCiJobEvidence($run,$bad,$sha,$branch,[]));
check(!editorCiJobEvidence($run,$jobs,$sha,'editor/'.str_repeat('b',24),[]));
$deploy=['id'=>10,'head_sha'=>$sha,'head_branch'=>'main','status'=>'completed','conclusion'=>'skipped'];
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$deploy]],$sha));
$cancelled=$deploy; $cancelled['conclusion']='cancelled';
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$cancelled]],$sha));
$active=$deploy; $active['id']=11; $active['status']='in_progress'; $active['conclusion']=null;
check(!editorDeployment(['total_count'=>2,'workflow_runs'=>[$deploy,$active]],$sha));
$good=$active; $good['status']='completed'; $good['conclusion']='success';
check(editorDeployment(['total_count'=>2,'workflow_runs'=>[$deploy,$good]],$sha));
$newDeploy=$good+['repository'=>['id'=>987654321]];
check(editorDeployment(['total_count'=>1,'workflow_runs'=>[$newDeploy]],$sha,987654321)===$newDeploy);
reject(fn()=>editorDeployment(['total_count'=>1,'workflow_runs'=>[$newDeploy]],$sha,78102345));
$deploy['id']=12;
check(editorDeployment(['total_count'=>2,'workflow_runs'=>[$good,$deploy]],$sha));
$bad=$good; $bad['conclusion']='failure';
reject(fn()=>editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
$bad=$good; $bad['head_sha']=str_repeat('b',40);
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
$bad=$good; $bad['head_branch']='other';
check(!editorDeployment(['total_count'=>1,'workflow_runs'=>[$bad]],$sha));
reject(fn()=>editorDeployment(['total_count'=>2,'workflow_runs'=>[$good]],$sha));
$runtimeSha=str_repeat('b',40);
$good['run_attempt']=2;
$noApp=['version'=>1,'repositoryId'=>78102345,'environment'=>'production','repository'=>'sample-team/widget',
    'phase'=>'no_app_changes','sha'=>$sha,'targetSha'=>$sha,'runId'=>$good['id'],'attempt'=>2,
    'deploymentPerformed'=>false,'baselineSha'=>$runtimeSha,'runtime'=>['state'=>'VERIFIED','deployedSha'=>$runtimeSha]];
check(editorNoAppChangeReceipt($noApp,$good,$sha,'sample-team/widget',78102345));
check(!editorNoAppChangeReceipt($noApp,$good,$sha,'sample-team/widget',987654321));
foreach (['attempt'=>3,'phase'=>'deployed','targetSha'=>$runtimeSha,'deploymentPerformed'=>true,'baselineSha'=>$sha] as $key=>$value)
    check(!editorNoAppChangeReceipt(array_replace($noApp,[$key=>$value]),$good,$sha,'sample-team/widget',78102345));
$ready=['ready'=>true,'release'=>['releaseSha'=>$sha]]; $health=['status'=>'ok','release'=>['releaseSha'=>$sha]];
check(editorReady($ready,$health,$sha));
$health['release']['releaseSha']=str_repeat('b',40); check(!editorReady($ready,$health,$sha));
$temp = sys_get_temp_dir().'/editor-host-'.bin2hex(random_bytes(6));
mkdir($temp,0700);
$commitTree=$temp.'/commit'; mkdir($commitTree);
editorGit(['init','-q'], $commitTree);
file_put_contents($commitTree.'/worker.js', 'const worker = 1;');
editorGit(['add','--','worker.js'], $commitTree);
editorCommit($commitTree, str_repeat('d',24), $details);
check(editorGit(['show','-s','--format=%B','HEAD'],$commitTree)===
    $details['commitMessage']."\n\n".$details['commitDescription']);
editorCommand(['rm','-rf','--',$commitTree], $temp);
define('STATE_DIR', $temp);
$id=str_repeat('d',24);
$result=editorStart($id,$sha,json_encode(['files'=>[['path'=>'.env','beforeHash'=>null,'base64'=>base64_encode('fake')]]]));
check($result['status']==='failed' && $result['code']==='publish_path');
check(editorStatus($id)===$result);
check(editorStart($id,$sha,'{}')===$result);
check(!is_file(editorDir().'/'.$id.'.input'));
$bin = $temp.'/bin';
mkdir($bin,0700);
file_put_contents($bin.'/nohup', "#!/bin/sh\\nexit 0\\n");
chmod($bin.'/nohup',0700);
$oldPath = getenv('PATH');
putenv('PATH='.$bin.':'.$oldPath);
$paths = ['server.js','app.js','package.json','package-lock.json','services/codeEditorPublish.js','routers/codeEditor.js'];
$files = array_map(fn($path)=>['path'=>$path,'beforeHash'=>null,'base64'=>base64_encode('fixture')],$paths);
foreach (['apply','check'] as $mode) {
    $receiptId = str_repeat($mode === 'apply' ? '1' : '2',24);
    $receipt = editorStart($receiptId,$sha,json_encode([
        'files'=>$files,'owner'=>str_repeat('a',24),'runtimeSha'=>$sha,'runTests'=>false
    ]),$mode);
    check($receipt['status']==='queued' && $receipt['tests']==='pending');
    $inputPath = editorDir().'/'.$receiptId.'.input';
    $saved = json_decode(file_get_contents($inputPath),true);
    check($saved['runTests']===true && array_column($saved['files'],'path')===$paths);
    unlink($inputPath);
    unlink(editorDir().'/'.$receiptId.'.json');
}
putenv('PATH='.$oldPath);
unlink($bin.'/nohup');
rmdir($bin);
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
check(editorFailure(['status'=>'checking','step'=>'github_app'],new RuntimeException('github_app_permissions',422)) === ['status'=>'failed','code'=>'github_app_permissions']);
check(editorFailure(['status'=>'checking','step'=>'source_base'],new RuntimeException('publish_main_changed')) === ['status'=>'failed','code'=>'publish_main_changed']);
check(editorFailure(['status'=>'pushing','step'=>'pushing'],new RuntimeException('publish_main_changed')) === ['status'=>'failed','code'=>'publish_main_changed']);
echo "HOST_CONTRACT_PASS";
`;
    assert.match(
      execFileSync("php", ["-r", script], { cwd: path.resolve(__dirname, "../.."), encoding: "utf8" }),
      /HOST_CONTRACT_PASS/
    );
  }
);
