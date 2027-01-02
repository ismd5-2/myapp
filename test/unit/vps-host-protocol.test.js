"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  cp = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const phpString = x => x.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
const run = body =>
  cp
    .execFileSync(
      "php",
      ["-r", "require '" + phpString(path.join(root, "scripts/vps-host-common.php")) + "';" + body],
      { encoding: "utf8" }
    )
    .trim();
// Match the installation independently of the implementation under test.
const fleetUnit = fs.existsSync("/var/lib/quangit-fleet") ? "quangit-fleet" : "ismd5-fleet";
const { phpAvailable, skipMessage } = require("../helpers/php");
test(
  "only local root release can extend Fleet drain; diagnostics omit untrusted values",
  { skip: !phpAvailable && skipMessage },
  () => {
    assert.equal(run('putenv("ISMD5_FLEET_RELEASE_DRAIN_SECONDS"); echo vfDrainTimeout();'), "120");
    assert.equal(
      run(
        'putenv("SSH_ORIGINAL_COMMAND=vps-primary drain"); putenv("ISMD5_FLEET_RELEASE_DRAIN_SECONDS=3300"); echo vfDrainTimeout();'
      ),
      "120"
    );
    const isRoot = run('echo function_exists("posix_geteuid") && posix_geteuid() === 0 ? "yes" : "no";') === "yes";
    assert.equal(
      run('putenv("SSH_ORIGINAL_COMMAND"); putenv("ISMD5_FLEET_RELEASE_DRAIN_SECONDS=3300"); echo vfDrainTimeout();'),
      isRoot ? "3300" : "120"
    );
    assert.equal(
      run(
        'putenv("SSH_ORIGINAL_COMMAND"); putenv("ISMD5_FLEET_RELEASE_DRAIN_SECONDS=3600"); try { echo vfDrainTimeout(); } catch (Throwable $e) { echo $e->getMessage(); }'
      ),
      isRoot ? "invalid_drain_timeout" : "120"
    );
    const source = phpString(path.join(root, "scripts/vps-host-common.php"));
    const result = cp.spawnSync(
      "php",
      [
        "-r",
        `require '${source}'; vfDrainDiagnostic(["http"=>1,"jobs"=>2,"cron"=>0,"addons"=>0,"background"=>3,"outbox"=>0,"secret"=>"fixture"]); vfDrainDiagnostic(["http"=>"secret"]); vfDrainDiagnostic("secret");`
      ],
      { encoding: "utf8" }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.trim().split("\n").length, 1);
    assert.match(result.stderr, /^FLEET_DRAIN_COUNTS /);
    assert.doesNotMatch(result.stderr, /secret|fixture/);
  }
);

test("capacity TTL extension is limited to local root deploy", { skip: !phpAvailable && skipMessage }, () => {
  const helper = phpString(path.join(root, "scripts/admin-operations-agent.php"));
  const body = `require '${helper}'; putenv("SSH_ORIGINAL_COMMAND"); $root = function_exists("posix_geteuid") && posix_geteuid() === 0; $expected = $root ? 14400 : 3600; if (aoCapacityMaxTtl("deploy") !== $expected || aoCapacityMaxTtl("build") !== 3600 || aoCapacityMaxTtl("backup") !== 3600) exit(1); putenv("SSH_ORIGINAL_COMMAND=admin-operations capacity-reserve"); if (aoCapacityMaxTtl("deploy") !== 3600) exit(2); echo "verified";`;
  assert.equal(cp.execFileSync("php", ["-r", body], { encoding: "utf8" }).trim(), "verified");
});

test("repeated upgrades retain fleet state and reject two roots", { skip: !phpAvailable && skipMessage }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fleet-migration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const brand = () =>
    run("try { echo vfFleetBrand('" + phpString(dir) + "'); } catch (RuntimeException $e) { echo $e->getMessage(); }");
  assert.equal(brand(), "ismd5");
  const legacy = path.join(dir, "quangit-fleet");
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, "volume"), "existing");
  for (let i = 0; i < 2; i++) assert.equal(brand(), "quangit");
  fs.mkdirSync(path.join(dir, "ismd5-fleet"));
  assert.equal(brand(), "ambiguous_fleet_state");
  assert.equal(fs.readFileSync(path.join(legacy, "volume"), "utf8"), "existing");
});
test(
  "a local editor release routes only the matching single primary and rollback binds the preceding image",
  { skip: !phpAvailable && skipMessage },
  () => {
    const agent = phpString(path.join(root, "scripts/vps-primary-agent.php"));
    const body = `require '${agent}';
function check($test) { if (!$test) throw new RuntimeException("test_assertion"); }
function denied($fn, $expected) {
  try { $fn(); } catch (Throwable $e) { check($e->getMessage() === $expected); return; }
  throw new RuntimeException("unexpected_success");
}
$sha=str_repeat("a",40); $base=str_repeat("b",40); $digest=str_repeat("c",64); $image="sha256:".str_repeat("d",64);
$runtime=["release"=>["sha"=>$sha], "app"=>["Image"=>$image],
  "environment"=>["SOURCE_EDITOR_BASE_SHA"=>$base,"SOURCE_EDITOR_DIGEST"=>$digest]];
$editor=["sha"=>$sha,"base"=>$base,"digest"=>$digest];
$binding=$editor+["image"=>$image];
$journal=["state"=>"transitioning","sha"=>$sha,"old_sha"=>$base,"image"=>$image,"editor"=>$editor];
check(vpEditorBinding($runtime,$journal)===$binding);
$recovery=["state"=>"recovery_required","old_sha"=>$base,"old_runtime_sha"=>$sha,
  "old_images"=>["app"=>$image],"previous_editor"=>$editor];
check(vpEditorBinding($runtime,$recovery)===$binding);
foreach (["active","rolled_back"] as $state) {
  denied(fn()=>vpEditorBinding($runtime,array_replace($journal,["state"=>$state])),"editor_local_release_invalid");
}
foreach (["sha","old_sha","image"] as $key) {
  denied(fn()=>vpEditorBinding($runtime,array_replace($journal,[$key=>str_repeat("e",40)])),"editor_local_release_invalid");
}
$wrong=$runtime; $wrong["environment"]["SOURCE_EDITOR_DIGEST"]=str_repeat("e",64);
denied(fn()=>vpEditorBinding($wrong,$journal),"editor_local_release_invalid");
denied(fn()=>vpEditorSolo(["nodes"=>["peer"=>[]]]),"editor_local_requires_single_primary");
$profile=["primarySha"=>$base,"editorLocal"=>$binding,"nodes"=>[]];
check(vpPrimaryProbeSha($profile,$runtime)===$sha);
check(vpPrimaryProbeSha($profile,$wrong)===$base);
$profile["nodes"]=["peer"=>[]];
check(vpPrimaryProbeSha($profile,$runtime)===$base);
echo "verified";
`;
    assert.equal(cp.execFileSync("php", ["-r", body], { encoding: "utf8" }).trim(), "verified");
  }
);
test(
  "network preflight waits for real listeners and reports the fixed tunnel journal on failure",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const net = require("node:net"),
      { promisify } = require("node:util");
    const exec = promisify(cp.execFile),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-link-test-"));
    const server = net.createServer(socket => socket.end());
    try {
      const config = path.join(dir, "config.json");
      fs.writeFileSync(config, JSON.stringify({ nodeId: "a".repeat(24) }));
      fs.writeFileSync(
        path.join(dir, "systemctl"),
        '#!/bin/sh\nif [ "$1" = is-active ]; then echo active; else echo ActiveState=active; fi\n',
        { mode: 0o700 }
      );
      fs.writeFileSync(
        path.join(dir, "journalctl"),
        "#!/bin/sh\necho 'ssh: connect to host 192.0.2.1 port 22: Connection timed out'\n",
        { mode: 0o700 }
      );
      const header =
        "define('VF_NODE_CONFIG_FILE','" +
        phpString(config) +
        "');define('VF_NODE_STATE_ROOT','" +
        phpString(dir) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const port = server.address().port;
      await exec("php", ["-r", header + "vnWaitForLink(['storage'=>" + port + "],3);echo 'ready';"], { env });
      await new Promise(resolve => server.close(resolve));
      const failure = await exec(
        "php",
        [
          "-r",
          header +
            "try{vnWaitForLink(['storage'=>" +
            port +
            "],1);}catch(VfCommandError $e){echo json_encode(['code'=>$e->getMessage(),'detail'=>json_decode($e->detail,true)]);}"
        ],
        { env }
      );
      const result = JSON.parse(failure.stdout);
      assert.equal(result.code, "network_tunnel_not_ready");
      assert.equal(result.detail.listeners.storage, false);
      assert.match(result.detail.journal.data, /Connection timed out/);
      const empty = await exec("php", ["-r", header + "echo json_encode(vnCleanupNetwork());"], { env });
      assert.equal(JSON.parse(empty.stdout).notConfigured, true);
      assert.deepEqual(JSON.parse(empty.stdout).mounts, []);
    } finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "empty-install cleanup refuses unrecorded mounts, local files and symlinks",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-empty-storage-test-"));
    try {
      const id = "a".repeat(24),
        config = path.join(dir, "config.json"),
        mountinfo = path.join(dir, "mountinfo"),
        shared = path.join(dir, id, "shared");
      fs.writeFileSync(config, JSON.stringify({ nodeId: id }));
      fs.writeFileSync(mountinfo, "1 0 0:1 / / rw - ext4 /dev/test rw\n");
      fs.mkdirSync(path.join(shared, "site"), { recursive: true });
      const header =
        "define('VF_NODE_CONFIG_FILE','" +
        phpString(config) +
        "');define('VF_NODE_STATE_ROOT','" +
        phpString(dir) +
        "');define('VF_NODE_MOUNTINFO_FILE','" +
        phpString(mountinfo) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const check = () =>
        cp.execFileSync(
          "php",
          ["-r", header + "try{vnLocalStorageGuard();echo 'empty';}catch(Throwable $e){echo $e->getMessage();}"],
          { encoding: "utf8" }
        );
      assert.equal(check(), "empty");
      const file = path.join(shared, "site", "keep.txt");
      fs.writeFileSync(file, "preserve local data");
      assert.equal(check(), "unique_data_requires_backup");
      assert.equal(fs.readFileSync(file, "utf8"), "preserve local data");
      fs.unlinkSync(file);
      fs.symlinkSync(dir, path.join(shared, "unexpected"));
      assert.equal(check(), "unique_data_requires_backup");
      fs.unlinkSync(path.join(shared, "unexpected"));
      fs.writeFileSync(mountinfo, "23 20 0:1 / " + path.join(shared, "site") + " rw - nfs4 127.0.0.1:/ismd5/site rw\n");
      assert.equal(check(), "unrecorded_storage_mount");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "managed forwarding users are unique even when Mongo ObjectIds differ only in their last byte",
  { skip: !phpAvailable && skipMessage },
  () => {
    const names = JSON.parse(
      run(
        "echo json_encode(array_map('vfUser',['aaaaaaaaaaaaaaaaaaaaaa01','aaaaaaaaaaaaaaaaaaaaaa02','aaaaaaaaaaaaaaaaaaaaaa03']));"
      )
    );
    assert.equal(new Set(names).size, 3);
    for (const name of names) assert.match(name, /^qvf[a-f0-9]{20}$/);
  }
);
test(
  "root protocol rejects shell/path identities and malformed immutable references",
  { skip: !phpAvailable && skipMessage },
  () => {
    const result = JSON.parse(
      run(
        "$checks=[fn()=>vfId('../etc/passwd'),fn()=>vfSha('main'),fn()=>vfImage('latest'),fn()=>vfAddress('host; id'),fn()=>vfPort(22),fn()=>vfPublic('command=sh bad')];$out=[];foreach($checks as$read){try{$read();$out[]='ACCEPTED';}catch(Throwable $e){$out[]=$e->getMessage();}}echo json_encode($out);"
      )
    );
    assert.deepEqual(result, [
      "invalid_node_id",
      "invalid_release",
      "immutable_image_required",
      "invalid_address",
      "invalid_port",
      "invalid_public_key"
    ]);
  }
);
test(
  "OpenSSH host-key comments are accepted and excluded from trusted key records",
  { skip: !phpAvailable && skipMessage },
  () => {
    const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPNI+cNppQyNWNrn45/ADbDlbvsbiWD9nW/2TZYlnXx9";
    assert.equal(run("echo vfPublic('" + key + " root@debian machine comment');"), key);
    assert.equal(run("echo vfKnownHost('127.0.0.1',32295,'" + key + " root@debian');"), "[127.0.0.1]:32295 " + key);
    for (const value of [key + "\ncommand=sh", "ssh-ed25519 " + "A".repeat(68)])
      assert.equal(
        run("try{vfPublic('" + phpString(value) + "');}catch(Throwable $e){echo $e->getMessage();}"),
        "invalid_public_key"
      );
  }
);
test(
  "host fencing persists monotonic ownership and rejects an old coordinator",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-fence-test-"));
    try {
      const file = phpString(path.join(dir, "fence.json"));
      const result = run(
        "vfFence('" +
          file +
          "',['operation'=>'" +
          "a".repeat(24) +
          "','fence'=>5]);try{vfFence('" +
          file +
          "',['operation'=>'" +
          "b".repeat(24) +
          "','fence'=>4]);}catch(Throwable $e){echo $e->getMessage();}"
      );
      assert.equal(result, "stale_fence");
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "fence.json"))).fence, 5);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "fleet routing uses matching HTTP/socket affinity and keeps admin control on the primary",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-nginx-test-"));
    try {
      const config = path.join(dir, "config.json");
      fs.writeFileSync(config, JSON.stringify({ root: dir, proxyPort: 31080 }));
      const header =
        "define('VF_PRIMARY_CONFIG_FILE','" +
        phpString(config) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-primary-agent.php")) +
        "';";
      const output = cp.execFileSync(
        "php",
        [
          "-r",
          header +
            "echo vpNginxConfig(['primary'=>['port'=>3000,'ready'=>true],'peer'=>['port'=>34000,'ready'=>false]]);"
        ],
        { encoding: "utf8" }
      );
      assert.equal((output.match(/hash \$qvf_affinity consistent;/g) || []).length, 2);
      assert.match(output, /server 127\.0\.0\.1:34000 weight=10 down;/);
      assert.match(output, /location \^~ \/api\/admin\//);
      assert.match(output, /upstream ismd5_control/);
      assert.match(output, /proxy_next_upstream off;/);
      const events = "location = /api/core/v1/notifyvn/events { proxy_pass_header X-Accel-Buffering; ";
      const route = "proxy_pass http://$qvf_http_pool; }";
      assert.ok(output.includes(events + route));
      assert.equal(output.split("proxy_pass_header X-Accel-Buffering;").length, 2);
      assert.ok(output.includes("location / { " + route));
      const draining = cp.execFileSync(
        "php",
        ["-r", header + "echo vpNginxConfig(['primary'=>['port'=>3000,'ready'=>false]]);"],
        { encoding: "utf8" }
      );
      assert.ok(draining.includes(events + "return 503; " + route));
      for (const channel of ["zalo", "telegram", "facebook"]) {
        const waitPath = "location = /mcp/" + channel + "/events/wait { proxy_read_timeout 315s; ";
        assert.ok(output.includes(waitPath + route));
        assert.ok(draining.includes(waitPath + "return 503; " + route));
      }
      assert.equal(output.split("proxy_read_timeout 315s;").length, 4);
      assert.ok(output.includes("mcp/(?:zalo|telegram|facebook)/assets|api/admin/core/mcp/facebook/agent"));
      assert.ok(output.includes("client_max_body_size 14m; client_body_timeout 120s; proxy_request_buffering off;"));
      assert.ok(output.includes("proxy_read_timeout 75s;"));
      assert.ok(draining.includes("location / { return 503; " + route));
      assert.match(
        output,
        /proxy_max_temp_file_size 0;/,
        "large downloads never spill into another Nginx instance's temp directory"
      );
      assert.ok(output.includes("map $http_upgrade $qvf_connection { default upgrade; '' ''; }"));
      assert.match(output, /listen 127\.0\.0\.1:31080/);
      assert.doesNotMatch(output, /listen 0\.0\.0\.0/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "Docker 25 and 29 default config representations agree without ignoring runtime changes",
  { skip: !phpAvailable && skipMessage },
  () => {
    const base = {
      User: "node",
      Env: ["RELEASE_SHA=" + "a".repeat(40)],
      Cmd: ["node", "server.js"],
      Labels: { b: "2", a: "1" },
      Healthcheck: { Test: ["CMD", "node", "probe.js"] }
    };
    const legacy = {
      ...base,
      Hostname: "",
      Domainname: "",
      AttachStdin: false,
      AttachStdout: false,
      AttachStderr: false,
      Tty: false,
      OpenStdin: false,
      StdinOnce: false,
      Image: "",
      Volumes: null,
      OnBuild: null
    };
    const check = config =>
      JSON.parse(
        run("echo json_encode(vfImageConfig(json_decode('" + phpString(JSON.stringify(config)) + "',true)));")
      );
    assert.deepEqual(check(base), check(legacy));
    assert.deepEqual(check(base), check({ ...base, Labels: { a: "1", b: "2" } }));
    for (const change of [
      { User: "root" },
      { Env: ["RELEASE_SHA=" + "b".repeat(40)] },
      { Cmd: ["sh"] },
      { Healthcheck: { Test: ["NONE"] } },
      { AttachStdin: true }
    ]) {
      assert.notDeepEqual(check(base), check({ ...legacy, ...change }));
    }
  }
);
test(
  "shared export IDs survive Docker mount reordering and optional media mounts",
  { skip: !phpAvailable && skipMessage },
  () => {
    const header = "require '" + phpString(path.join(root, "scripts/vps-primary-state.php")) + "';";
    const resources = {
      site: { pseudo: "/ismd5/" + "a".repeat(24) + "/site" },
      custom: { pseudo: "/ismd5/" + "a".repeat(24) + "/custom" }
    };
    const render = value =>
      cp.execFileSync(
        "php",
        ["-r", header + "echo vpStorageConfig(json_decode('" + phpString(JSON.stringify(value)) + "',true));"],
        { encoding: "utf8" }
      );
    const before = render(resources);
    assert.equal(before, render(Object.fromEntries(Object.entries(resources).reverse())));
    const after = render({ media: { pseudo: "/ismd5/" + "a".repeat(24) + "/media" }, ...resources });
    for (const line of before.split("\n").filter(x => x.startsWith("EXPORT"))) assert.ok(after.includes(line));
    assert.match(after, /fsid_device = true/);
    assert.match(after, /Squash = All_Squash/);
  }
);
test(
  "proxy reconciliation waits for an in-flight watcher while lifecycle locks remain fail-fast",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-lock-wait-"));
    const file = name => phpString(path.join(dir, name));
    const header = "require '" + phpString(path.join(root, "scripts/vps-host-common.php")) + "';";
    const ready = async name => {
      const deadline = Date.now() + 10000;
      while (!fs.existsSync(path.join(dir, name))) {
        if (Date.now() > deadline) throw new Error("lock_fixture_timeout");
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    const holder = cp.spawn(
      "php",
      [
        "-r",
        header +
          "$f=fopen('" +
          file("lock") +
          "','c');flock($f,LOCK_EX);touch('" +
          file("holder") +
          "');$d=time()+15;while(!is_file('" +
          file("release") +
          "')&&time()<$d)usleep(10000);fclose($f);"
      ],
      { stdio: "ignore" }
    );
    const holderEnd = new Promise(resolve => holder.once("exit", resolve));
    let contender;
    try {
      await ready("holder");
      assert.equal(
        run("try{vfLocked('" + file("lock") + "',fn()=>true);}catch(Throwable $e){echo $e->getMessage();}"),
        "host_operation_busy"
      );
      contender = cp.spawn(
        "php",
        [
          "-r",
          header +
            "touch('" +
            file("contender") +
            "');vfLocked('" +
            file("lock") +
            "',function(){echo 'acquired';},5000);"
        ],
        { stdio: ["ignore", "pipe", "ignore"] }
      );
      let output = "";
      contender.stdout.on("data", value => (output += value));
      const ended = new Promise(resolve => contender.once("exit", resolve));
      await ready("contender");
      await new Promise(resolve => setTimeout(resolve, 100));
      fs.writeFileSync(path.join(dir, "release"), "release");
      assert.equal(await ended, 0);
      assert.equal(output, "acquired");
    } finally {
      fs.writeFileSync(path.join(dir, "release"), "release");
      contender?.kill();
      await holderEnd;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test("a released host lease cannot be resurrected by a late heartbeat", { skip: !phpAvailable && skipMessage }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-lease-tombstone-"));
  try {
    const config = path.join(dir, "config.json");
    fs.writeFileSync(config, JSON.stringify({ root: dir }));
    const header =
      "define('VF_PRIMARY_CONFIG_FILE','" +
      phpString(config) +
      "');require '" +
      phpString(path.join(root, "scripts/vps-primary-agent.php")) +
      "';";
    const output = cp.execFileSync(
      "php",
      [
        "-r",
        header +
          "$x=['operation'=>'" +
          "a".repeat(24) +
          "','fence'=>8];vfWrite(vpRoot().'/lease.json',$x+['expiresAt'=>time()+120]);vpLease('lease-release',$x);try{vpLease('lease-touch',$x);}catch(Throwable $e){echo $e->getMessage();}"
      ],
      { encoding: "utf8" }
    );
    assert.equal(output, "worker_lease_lost");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "lease.json"))).expiresAt, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test(
  "transport cleanup is scoped to the node's current, candidate and retired identities",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-transport-scope-")),
      id = "a".repeat(24),
      current = "b".repeat(24),
      candidate = "c".repeat(24),
      retired = "d".repeat(24);
    try {
      const config = path.join(dir, "config.json"),
        node = { forwardId: current, pendingForwardIds: [candidate], retiredForwardIds: [retired], excluded: false };
      fs.writeFileSync(config, JSON.stringify({ root: dir }));
      fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify({ nodes: { [id]: node } }));
      const header =
        "define('VF_PRIMARY_CONFIG_FILE','" +
        phpString(config) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-primary-agent.php")) +
        "';";
      const output = cp.execFileSync(
        "php",
        [
          "-r",
          header +
            "$n=vpProfile()['nodes']['" +
            id +
            "'];$out=['ids'=>vpForwardIds('" +
            id +
            "',$n)];try{vpCleanupAccess(['nodeId'=>'" +
            id +
            "','forwardId'=>'" +
            "e".repeat(24) +
            "']);}catch(Throwable $e){$out['foreign']=$e->getMessage();}try{vpRetired(['nodeId'=>'" +
            id +
            "','forwardId'=>'" +
            current +
            "']);}catch(Throwable $e){$out['serving']=$e->getMessage();}echo json_encode($out);"
        ],
        { encoding: "utf8" }
      );
      assert.deepEqual(JSON.parse(output), {
        ids: [current, candidate, retired],
        foreign: "forwarding_identity_not_owned",
        serving: "forwarding_identity_not_owned"
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test(
  "ssh preflight accepts a runnable client and the fleet-link unit bounds restarts",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const { promisify } = require("node:util");
    const exec = promisify(cp.execFile),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-ssh-preflight-"));
    try {
      const ssh = path.join(dir, "ssh client"),
        osRelease = path.join(dir, "os-release");
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.writeFileSync(osRelease, "ID=debian\nVERSION_ID=12\n");
      fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,relatime'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Disabled'\n", { mode: 0o700 });
      fs.writeFileSync(
        path.join(dir, "systemd-run"),
        '#!/bin/sh\nwhile [ "${1#--}" != "$1" ]; do shift; done\n[ "$1" = /bin/sh ] && [ "$2" = -c ] && [ "$3" = \'exec "$@"\' ] && [ "$4" = ' +
          fleetUnit +
          '-ssh ] || exit 64\nexec "$@"\n',
        { mode: 0o700 }
      );
      const header =
        "define('VF_SSH_BINARY','" +
        phpString(ssh) +
        "');define('VF_OS_RELEASE_FILE','" +
        phpString(osRelease) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      const out = await exec("php", ["-r", header + "echo json_encode(vnSshPreflight());"], { env });
      assert.deepEqual(JSON.parse(out.stdout), { binary: ssh, checks: {} });
      const unit = await exec(
        "php",
        ["-r", header + "echo vnLinkUnit('/usr/bin/ssh -N -T qvf0123456789abcdef0123@192.0.2.1');"],
        { env }
      );
      assert.ok(unit.stdout.includes("ExecStart=/bin/sh -c 'exec \"$$@\"' " + fleetUnit + "-ssh /usr/bin/ssh -N -T"));
      assert.match(unit.stdout, /qvf0123456789abcdef0123@192\.0\.2\.1/);
      assert.match(unit.stdout, /Restart=on-failure/);
      assert.match(unit.stdout, /StartLimitIntervalSec=300/);
      assert.match(unit.stdout, /StartLimitBurst=5/);
      assert.doesNotMatch(unit.stdout, /Restart=always/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "ssh preflight names the exact cause: permissions, noexec, SELinux and systemd spawn",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const { promisify } = require("node:util");
    const exec = promisify(cp.execFile);
    const failure = async setup => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-ssh-preflight-fail-"));
      try {
        const ssh = path.join(dir, "ssh"),
          osRelease = path.join(dir, "os-release");
        fs.writeFileSync(osRelease, "ID=debian\nVERSION_ID=12\n");
        fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,relatime'\n", { mode: 0o700 });
        fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Disabled'\n", { mode: 0o700 });
        fs.writeFileSync(path.join(dir, "systemd-run"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
        setup(dir, ssh);
        const header =
          "define('VF_SSH_BINARY','" +
          phpString(ssh) +
          "');define('VF_OS_RELEASE_FILE','" +
          phpString(osRelease) +
          "');require '" +
          phpString(path.join(root, "scripts/vps-node-agent.php")) +
          "';";
        const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
        const out = await exec(
          "php",
          [
            "-r",
            header +
              "try{vnSshPreflight();}catch(VfCommandError $e){echo json_encode(['code'=>$e->getMessage(),'detail'=>json_decode($e->detail,true)]);}"
          ],
          { env }
        );
        return JSON.parse(out.stdout);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };
    const notExecutable = await failure((dir, ssh) =>
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o644 })
    );
    assert.equal(notExecutable.code, "ssh_not_executable");
    assert.equal(notExecutable.detail.binary.endsWith("/ssh"), true);
    const noexec = await failure((dir, ssh) => {
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,noexec,relatime'\n", { mode: 0o700 });
    });
    assert.equal(noexec.code, "ssh_filesystem_noexec");
    assert.match(noexec.detail.options, /noexec/);
    const selinux = await failure((dir, ssh) => {
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Enforcing'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "ls"), '#!/bin/sh\necho "system_u:object_r:unlabeled_t:s0 $2"\n', {
        mode: 0o700
      });
      fs.writeFileSync(path.join(dir, "restorecon"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    });
    assert.equal(selinux.code, "ssh_selinux_denied");
    assert.match(selinux.detail.context, /unlabeled_t/);
    const spawn = await failure((dir, ssh) => {
      fs.writeFileSync(
        path.join(dir, "journalctl"),
        '#!/bin/sh\ncase "$1:$2:$3:$4:$5" in\n  --unit:' +
          fleetUnit +
          "-ssh-preflight-*.service:--no-pager:--output=cat:--lines=8) ;;\n  *) exit 64 ;;\nesac\necho 'Failed at step EXEC spawning /usr/bin/ssh: Permission denied'\n",
        { mode: 0o700 }
      );
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.writeFileSync(
        path.join(dir, "systemd-run"),
        "#!/bin/sh\necho 'Failed to start transient service unit' >&2\nexit 1\n",
        { mode: 0o700 }
      );
    });
    assert.equal(spawn.code, "ssh_systemd_spawn_failed");
    assert.match(spawn.detail.cause, /Failed to start transient service unit/);
    assert.match(spawn.detail.unit, new RegExp("^" + fleetUnit + "-ssh-preflight-[a-f0-9]{16}\\.service$"));
    assert.equal(spawn.detail.journal.state, "available");
    assert.match(spawn.detail.journal.data, /Failed at step EXEC spawning .*Permission denied/);
  }
);
test(
  "ssh preflight repairs a wrong SELinux label with restorecon instead of failing",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const { promisify } = require("node:util");
    const exec = promisify(cp.execFile),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-ssh-selinux-"));
    try {
      const ssh = path.join(dir, "ssh"),
        osRelease = path.join(dir, "os-release"),
        counter = path.join(dir, ".ls-count");
      fs.writeFileSync(ssh, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.writeFileSync(osRelease, "ID=debian\nVERSION_ID=12\n");
      fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,relatime'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Enforcing'\n", { mode: 0o700 });
      fs.writeFileSync(
        path.join(dir, "ls"),
        "#!/bin/sh\nif [ -f '" +
          phpString(counter) +
          "' ]; then echo \"system_u:object_r:ssh_exec_t:s0 $2\"; else touch '" +
          phpString(counter) +
          '\'; echo "system_u:object_r:unlabeled_t:s0 $2"; fi\n',
        { mode: 0o700 }
      );
      fs.writeFileSync(path.join(dir, "restorecon"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "systemd-run"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      const header =
        "define('VF_SSH_BINARY','" +
        phpString(ssh) +
        "');define('VF_OS_RELEASE_FILE','" +
        phpString(osRelease) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      const out = await exec("php", ["-r", header + "echo json_encode(vnSshPreflight());"], { env });
      assert.deepEqual(JSON.parse(out.stdout), {
        binary: ssh,
        checks: { selinuxRelabeled: true, selinux: "Enforcing" }
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "ssh preflight installs the OpenSSH client for the host OS when the binary is missing",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const { promisify } = require("node:util");
    const exec = promisify(cp.execFile),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-ssh-install-"));
    try {
      const ssh = path.join(dir, "ssh"),
        osRelease = path.join(dir, "os-release");
      fs.writeFileSync(osRelease, "ID=debian\nVERSION_ID=12\n");
      fs.writeFileSync(
        path.join(dir, "apt-get"),
        "#!/bin/sh\nprintf '#!/bin/sh\\necho OpenSSH_9.9p1 >&2\\n' > '" +
          phpString(ssh) +
          "'\nchmod +x '" +
          phpString(ssh) +
          "'\n",
        { mode: 0o700 }
      );
      fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,relatime'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Disabled'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "systemd-run"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      const header =
        "define('VF_SSH_BINARY','" +
        phpString(ssh) +
        "');define('VF_OS_RELEASE_FILE','" +
        phpString(osRelease) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      const out = await exec("php", ["-r", header + "echo json_encode(vnSshPreflight());"], { env });
      assert.deepEqual(JSON.parse(out.stdout), { binary: ssh, checks: { installed: true } });
      assert.ok(fs.statSync(ssh).mode & 0o100);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  "ssh preflight follows a client symlink and rejects a dangling one",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const { promisify } = require("node:util");
    const exec = promisify(cp.execFile),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-ssh-symlink-"));
    try {
      const real = path.join(dir, "real-ssh"),
        ssh = path.join(dir, "ssh"),
        osRelease = path.join(dir, "os-release");
      fs.writeFileSync(real, "#!/bin/sh\necho 'OpenSSH_9.9p1' >&2\n", { mode: 0o755 });
      fs.symlinkSync(real, ssh);
      fs.writeFileSync(osRelease, "ID=debian\nVERSION_ID=12\n");
      fs.writeFileSync(path.join(dir, "findmnt"), "#!/bin/sh\necho 'rw,relatime'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "getenforce"), "#!/bin/sh\necho 'Disabled'\n", { mode: 0o700 });
      fs.writeFileSync(path.join(dir, "systemd-run"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      const header =
        "define('VF_SSH_BINARY','" +
        phpString(ssh) +
        "');define('VF_OS_RELEASE_FILE','" +
        phpString(osRelease) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      const ok = await exec("php", ["-r", header + "echo json_encode(vnSshPreflight());"], { env });
      assert.deepEqual(JSON.parse(ok.stdout), { binary: real, checks: { symlink: real } });
      fs.unlinkSync(real);
      const bad = await exec(
        "php",
        [
          "-r",
          header +
            "try{vnSshPreflight();}catch(VfCommandError $e){echo json_encode(['code'=>$e->getMessage(),'detail'=>json_decode($e->detail,true)]);}"
        ],
        { env }
      );
      assert.equal(JSON.parse(bad.stdout).code, "ssh_executable_not_found");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test(
  "node package caches override only immutable packages and reject symlink roots",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-package-cache-"));
    const id = "a".repeat(24),
      config = path.join(dir, "config.json"),
      base = path.join(dir, "state");
    try {
      fs.mkdirSync(path.join(base, id), { recursive: true, mode: 0o700 });
      fs.writeFileSync(config, JSON.stringify({ nodeId: id }));
      fs.writeFileSync(path.join(dir, "chown"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
      const header =
        "define('VF_NODE_CONFIG_FILE','" +
        phpString(config) +
        "');define('VF_NODE_STATE_ROOT','" +
        phpString(base) +
        "');require '" +
        phpString(path.join(root, "scripts/vps-node-agent.php")) +
        "';";
      const env = { ...process.env, PATH: dir + path.delimiter + process.env.PATH };
      const out = cp.execFileSync("php", ["-r", header + "echo json_encode(vnPackageMount());"], {
        env,
        encoding: "utf8"
      });
      const cache = path.join(base, id, "packages");
      assert.deepEqual(JSON.parse(out), ["--mount", "type=bind,src=" + cache + ",dst=/app/addon-data/packages"]);
      assert.equal(fs.statSync(cache).mode & 0o777, 0o755);
      fs.rmdirSync(cache);
      const outside = path.join(dir, "outside");
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, "keep"), "unchanged");
      fs.symlinkSync(outside, cache);
      const blocked = cp.execFileSync(
        "php",
        ["-r", header + "try{vnPackageMount();}catch(Throwable $e){echo $e->getMessage();}"],
        { env, encoding: "utf8" }
      );
      assert.equal(blocked, "invalid_package_cache");
      assert.equal(fs.readFileSync(path.join(outside, "keep"), "utf8"), "unchanged");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
