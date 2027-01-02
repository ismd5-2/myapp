const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs/promises");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");
const express = require("express");
const mongoose = require("mongoose");
const addonReconcile = require("../../services/addons/reconcile");
const config = require("../../services/config");
const internal = require("../../services/internalReadiness");
const identity = require("../../services/releaseIdentity");
const migrations = require("../../services/migrations");
const realtime = require("../../services/realtimeCluster");
const rateLimit = require("../../middleware/rateLimit");
const system = require("../../routers/system");
const { PHP_BIN, phpAvailable } = require("../helpers/php");

const exec = promisify(execFile);
const sha = "a".repeat(40);
const otherSha = "b".repeat(40);
const image = "sha256:" + "c".repeat(64);
const container = "d".repeat(64);
const phpCurl = phpAvailable && spawnSync(PHP_BIN, ["-r", "exit(extension_loaded('curl') ? 0 : 1);"]).status === 0;
const root = path.resolve(__dirname, "../..");

function bind(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}
function close(server) {
  return new Promise(resolve => server.close(resolve));
}

async function fixture(t) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "qvf-ready-"));
  t.after(() => fs.rm(work, { recursive: true, force: true }));
  const previousMongo = mongoose.connection.readyState;
  const previousManaged = process.env.VPS_FLEET_PRIMARY;
  t.after(() => {
    mongoose.connection.readyState = previousMongo;
    if (previousManaged === undefined) delete process.env.VPS_FLEET_PRIMARY;
    else process.env.VPS_FLEET_PRIMARY = previousManaged;
    rateLimit.reset();
  });
  mongoose.connection.readyState = 1;
  process.env.VPS_FLEET_PRIMARY = "true";
  const state = { addons: true, realtime: true, sha };
  const configured = config.get;
  t.mock.method(config, "get", key =>
    key === "security_request_limits" ? { limits: { dynamic: { requests: 10, windowMinutes: 1 } } } : configured(key)
  );
  t.mock.method(identity, "current", () => ({ releaseSha: state.sha }));
  t.mock.method(migrations, "readiness", () => ({ initialized: true, ready: true, reason: "compatible" }));
  t.mock.method(realtime, "stats", () => ({ status: state.realtime ? "up" : "down" }));
  t.mock.method(addonReconcile, "readiness", () => ({
    ready: state.addons,
    reason: state.addons ? "ready" : "pending"
  }));

  const app = express();
  app.use(rateLimit({ scope: "dynamic", managed: true, store: "memory" }));
  app.use("/api/system", system);
  app.use((err, _req, res, _next) => res.status(err.statusCode).json({ error: err.message }));
  const web = http.createServer(app);
  const port = await bind(web);
  const socket = path.join(work, "private", "ready.sock");
  const privateServer = await internal.listen(web, { socket });
  t.after(async () => {
    if (privateServer.listening) await close(privateServer);
    if (web.listening) await close(web);
  });

  for (let i = 0; i < 11; i++) {
    const response = await fetch("http://127.0.0.1:" + port + "/api/system/ready");
    assert.equal(response.status, i < 10 ? 200 : 429);
    if (i === 10) assert.ok(Number(response.headers.get("retry-after")) > 0);
    await response.text();
  }
  return { app, work, port, state, socket, web, privateServer };
}

test("private listener shares readiness, isolates the quota and reopens after restart", async t => {
  const { port, state, socket, web, privateServer } = await fixture(t);
  assert.equal((await fs.stat(path.dirname(socket))).mode & 0o777, 0o700);
  assert.equal((await fs.stat(socket)).mode & 0o777, 0o600);
  assert.equal((await internal.request(socket)).status, 200);
  const publicAgain = await fetch("http://127.0.0.1:" + port + "/api/system/ready", {
    headers: { "X-Fleet-Probe": "1" }
  });
  assert.equal(publicAgain.status, 429);
  await publicAgain.text();
  state.addons = false;
  assert.equal((await internal.request(socket)).status, 503);
  state.addons = true;
  state.realtime = false;
  assert.equal((await internal.request(socket)).body.checks.realtime, "down");
  state.realtime = true;
  await close(privateServer);
  await assert.rejects(internal.request(socket));
  const replacement = await internal.listen(web, { socket });
  t.after(() => close(replacement));
  assert.equal((await internal.request(socket)).body.release.releaseSha, sha);
});

test(
  "Fleet and release observation use the private primary and peer probes and fail closed",
  {
    skip: !phpCurl && "PHP CLI with curl required"
  },
  async t => {
    const { app, work, port, state, socket, privateServer } = await fixture(t);
    const peerWeb = http.createServer(app);
    const peerPort = await bind(peerWeb);
    t.after(() => close(peerWeb));
    const peer = "e".repeat(24);
    const storage = net.createServer(connection => connection.end());
    const storagePort = await bind(storage);
    t.after(() => {
      if (storage.listening) return close(storage);
    });
    const fleetState = path.join(work, "fleet");
    const peerDir = path.join(fleetState, "peers", peer);
    await fs.mkdir(peerDir, { recursive: true, mode: 0o700 });
    const peerSocket = path.join(peerDir, "ready.sock");
    await fs.symlink(socket, peerSocket);
    const profile = path.join(fleetState, "profile.json");
    await fs.writeFile(
      profile,
      JSON.stringify({
        proxyStarted: true,
        ingressActive: true,
        state: "active",
        primarySha: sha,
        ports: { storage: storagePort },
        nodes: { [peer]: { id: peer, port: peerPort, sha, role: "app", privateReadiness: true } }
      })
    );
    const info = {
      Id: container,
      Image: image,
      Config: { Env: ["RELEASE_SHA=" + sha], Labels: { "com.ismd5.private-readiness": "1" } },
      State: { Health: { Status: "healthy" } },
      NetworkSettings: { Ports: { "3000/tcp": [{ HostPort: String(port) }] } }
    };
    const inspection = path.join(work, "inspect.json");
    await fs.writeFile(inspection, JSON.stringify([info]));
    const configFile = path.join(work, "fleet.json");
    const nginxBinary = process.env.FLEET_READINESS_NGINX;
    const reserve = net.createServer();
    const proxyPort = await bind(reserve);
    await close(reserve);
    await fs.writeFile(
      configFile,
      JSON.stringify({ root: fleetState, repository: root, container: "fixture", proxyPort, nginx: nginxBinary })
    );
    const docker = path.join(work, "docker");
    await fs.writeFile(
      docker,
      `#!/bin/sh
case "$*" in
  'inspect fixture') cat "$FIXTURE_INSPECTION" ;;
  'image inspect '*) printf '[{"Id":"%s","Config":{}}]\\n' "$FIXTURE_IMAGE" ;;
  'exec fixture node -p '*) printf '1.96.1\\n' ;;
  'exec '${container}' node scripts/internal-readiness.js')
    exec node -e 'require("./services/internalReadiness").request(process.env.FIXTURE_SOCKET).then(x => console.log(JSON.stringify(x)), () => process.exit(1))' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 }
    );
    const env = {
      ...process.env,
      PATH: work + path.delimiter + process.env.PATH,
      FIXTURE_INSPECTION: inspection,
      FIXTURE_IMAGE: image,
      FIXTURE_SOCKET: socket
    };
    const php = async script => {
      const { stdout } = await exec(
        PHP_BIN,
        [
          "-r",
          'define("VF_PRIMARY_CONFIG_FILE", $argv[1]); require "scripts/vps-primary-agent.php"; ' +
            'require "scripts/release-scope.php"; ' +
            script,
          configFile,
          sha
        ],
        { cwd: root, env }
      );
      return JSON.parse(stdout);
    };
    const evaluate = () =>
      php(
        'echo json_encode(["nodes"=>vpProbes(vpProfile()),"scope"=>releaseScopeRuntime($argv[2], __DIR__ . "/scripts")]);'
      );

    let outcome = await evaluate();
    assert.equal(outcome.nodes.primary.ready, true);
    assert.equal(outcome.nodes[peer].ready, true);
    assert.equal(outcome.scope.state, "VERIFIED");
    const nginx = await php("echo json_encode(vpNginxConfig(vpRoutingNodes(vpProbes(vpProfile()))));");
    assert.doesNotMatch(nginx, / down;|ready\.sock/);
    assert.match(nginx, new RegExp("server 127\\.0\\.0\\.1:" + port + " weight=10;"));

    const fleetUrl = "http://127.0.0.1:" + proxyPort + "/api/system/ready";
    const nginxArgs = ["-p", fleetState + "/", "-c", path.join(fleetState, "nginx.conf")];
    if (nginxBinary) {
      await php('vpPrepareProxy(); echo "true";');
      await exec(nginxBinary, nginxArgs);
      const proxyPid = Number(await fs.readFile(path.join(fleetState, "nginx.pid"), "utf8"));
      t.after(() => process.kill(proxyPid, "SIGQUIT"));
      assert.equal((await php("echo json_encode(vpTick());")).nodes.primary.ready, true);
      const proxied = await fetch(fleetUrl, { headers: { Connection: "close" } });
      assert.equal(proxied.status, 429);
      await proxied.text();
    }

    state.sha = otherSha;
    outcome = await evaluate();
    assert.equal(outcome.nodes.primary.readinessReason, "release_sha_mismatch");
    assert.equal(outcome.scope.reason, "primary_runtime_unhealthy");
    if (nginxBinary) {
      assert.equal((await php("echo json_encode(vpTick());")).nodes.primary.ready, false);
      const proxied = await fetch(fleetUrl, { headers: { Connection: "close" } });
      assert.equal(proxied.status, 503);
      await proxied.text();
    }
    state.sha = sha;
    if (nginxBinary) assert.equal((await php("echo json_encode(vpTick());")).nodes.primary.ready, true);
    state.addons = false;
    assert.equal((await evaluate()).nodes.primary.readinessReason, "addons_not_ready");
    state.addons = true;
    mongoose.connection.readyState = 0;
    assert.equal((await evaluate()).nodes.primary.readinessReason, "mongodb_not_ready");
    mongoose.connection.readyState = 1;

    // Lose both private sockets. The watcher may retain a previously verified route
    // once, but the release gate and the raw status must report the failed probe.
    const watch = () => php("echo json_encode(vpTick(true));");
    const missing = socket + ".missing";
    const probeWatch = (before = "") =>
      php(
        "$p=vpProfile(); $r=vpRuntime(); $nodes=vpProbes($p,$r); $old=$nodes;" +
          'foreach($old as &$n){$n["healthy"]=$n["ready"]=true; $n["readinessReason"]=null;} unset($n);' +
          '$last=["nodes"=>$old,"release"=>$r["release"],"state"=>$p["state"],"ingressActive"=>true];' +
          before +
          "$routes=vpWatchRoutes($nodes,$last,$p,$r);" +
          'echo json_encode([$routes["primary"]["ready"],$nodes["primary"]["ready"],vpWatchRoutes($nodes,array_replace($last,["nodes"=>$nodes]),$p,$r)["primary"]["ready"]]);'
      );
    if (nginxBinary) assert.equal((await watch()).nodes.primary.ready, true);
    await fs.rename(socket, missing);
    try {
      // The exhausted public quota cannot substitute for positive SHA evidence.
      assert.deepEqual(await probeWatch(), [false, false, false]);
      rateLimit.reset();
      assert.deepEqual(await probeWatch(), [true, false, false]);
      assert.equal((await evaluate()).scope.reason, "primary_runtime_unhealthy");
      if (nginxBinary) {
        const first = await watch();
        assert.equal(first.nodes.primary.ready, false);
        assert.equal(first.nodes.primary.healthy, false);
        assert.equal(first.nodes.primary.readinessReason, "probe_unreachable");
        assert.deepEqual(first.retainedRoutes.sort(), [peer, "primary"].sort());
        const httpStatus = async () => {
          const res = await fetch(fleetUrl, { headers: { Connection: "close" } });
          await res.text();
          return res.status;
        };
        assert.equal(await httpStatus(), 200);
        assert.deepEqual((await watch()).retainedRoutes, []);
        assert.equal(await httpStatus(), 503);
        assert.deepEqual((await watch()).retainedRoutes, []);
      }
      rateLimit.reset();
      state.sha = otherSha;
      assert.deepEqual(await probeWatch(), [false, false, false]);
      state.sha = sha;
      state.addons = false;
      assert.deepEqual(await probeWatch(), [false, false, false]);
      state.addons = true;
      for (const changed of [
        '$last["nodes"]=[];',
        '$last["nodes"]["primary"]["measuredAt"]=gmdate("c",time()-13);',
        '$last["nodes"]["primary"]["port"]++;',
        '$last["release"]["image"]="changed";',
        '$p["primarySha"]=str_repeat("b",40);',
        '$p["traffic"]=["stage"=>"canary"];',
        '$nodes["primary"]["excluded"]=true;',
        '$nodes["primary"]["readinessReason"]="release_sha_mismatch";',
        '$nodes["primary"]["readinessReason"]="node_draining";',
        '$nodes["primary"]["readinessReason"]="mongodb_not_ready";'
      ]) {
        rateLimit.reset();
        assert.deepEqual(await probeWatch(changed), [false, false, false], changed);
      }
    } finally {
      await fs.rename(missing, socket);
    }
    if (nginxBinary) {
      rateLimit.reset();
      assert.equal((await watch()).nodes.primary.ready, true);
      await fs.rename(socket, missing);
      try {
        assert.ok((await watch()).retainedRoutes.includes("primary"));
      } finally {
        await fs.rename(missing, socket);
      }
      assert.equal((await watch()).nodes.primary.ready, true);
    }
    // Restore the exhausted quota for the legacy-image assertion below.
    for (let i = 0; i < 11; i++) {
      const response = await fetch("http://127.0.0.1:" + port + "/api/system/ready");
      await response.text();
    }

    await fs.unlink(peerSocket);
    outcome = await evaluate();
    assert.equal(outcome.nodes[peer].readinessReason, "probe_unreachable");
    assert.equal(outcome.scope.reason, "fleet_runtime_drift");
    await fs.symlink(socket, peerSocket);
    await close(storage);
    assert.equal((await evaluate()).nodes[peer].readinessReason, "storage_listener_unreachable");
    await close(privateServer);
    assert.equal((await evaluate()).nodes.primary.readinessReason, "probe_unreachable");

    // An old image still goes through the strict legacy probe, including HTTP 429 as a failure.
    delete info.Config.Labels["com.ismd5.private-readiness"];
    await fs.writeFile(inspection, JSON.stringify([info]));
    assert.equal((await evaluate()).nodes.primary.readinessReason, "probe_rate_limited");
  }
);
