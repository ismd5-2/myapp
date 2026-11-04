"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../standalone-installer");
const prepareScript = path.join(root, "deploy_engine.py");
const applyScript = path.join(root, "apply_engine.py");
const commit = "a".repeat(40);
const pinned = {
  app: "ghcr.io/example/quangit@sha256:" + "a".repeat(64),
  mongodb: "docker.io/library/mongo@sha256:" + "b".repeat(64),
  redis: "docker.io/library/redis@sha256:" + "c".repeat(64)
};
const digest = input => crypto.createHash("sha256").update(input).digest("hex");

function fixture(t, { aaPanel = false, invalidOS = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "qit-apply-lab-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const host = path.join(base, "host");
  const stage = path.join(base, "release");
  const prepared = path.join(base, "prepared");
  const install = path.join(host, "srv/quangit-standalone");
  const bin = path.join(base, "bin");
  const log = path.join(base, "docker.log");
  fs.mkdirSync(host);
  fs.mkdirSync(stage);
  fs.mkdirSync(bin);
  const write = (basePath, rel, data, mode) => {
    const target = path.join(basePath, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    if (mode !== undefined) fs.chmodSync(target, mode);
    return target;
  };
  write(host, "etc/os-release", `ID=ubuntu\nVERSION_ID=\"${invalidOS ? "20.04" : "24.04"}\"\n`);
  write(host, "proc/meminfo", "MemAvailable: 4194304 kB\n");
  write(host, "tmp/quangit-installer-fixture/disk-kb", "16777216\n");
  write(host, "tmp/quangit-installer-fixture/arch", "x86_64\n");
  write(host, "tmp/quangit-installer-fixture/sockets", "");
  fs.mkdirSync(path.join(host, "run/lock"), { recursive: true });
  fs.mkdirSync(path.join(host, "srv"), { recursive: true });
  if (aaPanel) {
    write(host, "www/server/panel/data/port.pl", "8888\n");
    write(host, "www/server/nginx/sbin/nginx", "#!/bin/sh\n", 0o755);
    write(
      host,
      "tmp/quangit-installer-fixture/sockets",
      'LISTEN 0 512 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=12))\n'
    );
  }
  const rel = "standalone-installer/install.sh";
  const payload = Buffer.from("#!/bin/sh\necho preview\n");
  write(stage, rel, payload);
  const manifest = {
    schemaVersion: 1,
    version: "1.69.7",
    commit,
    files: { [`payload/${rel}`]: { sha256: digest(payload), bytes: payload.length } },
    images: {},
    registryImages: pinned
  };
  const saveManifest = () => write(stage, "release-manifest.json", JSON.stringify(manifest));
  saveManifest();
  const fake = `#!/bin/sh
printf '%s\\n' "$*" >> "$QUANGIT_TEST_DOCKER_LOG"
case "$*" in
  *"ps -a"*) if [ "$QUANGIT_FAKE_EXIST" = containers ]; then echo taken; fi ;;
  *"network ls"*) if [ "$QUANGIT_FAKE_EXIST" = networks ]; then echo taken; fi ;;
  *"volume ls"*) if [ "$QUANGIT_FAKE_EXIST" = volumes ]; then echo taken; fi ;;
esac
case "$*" in
  *"ps -a --format"*) if [ "$QUANGIT_FAKE_UNLABELED" = containers ]; then echo quangit-standalone-app-1; fi ;;
  *"network ls --format"*) if [ "$QUANGIT_FAKE_UNLABELED" = networks ]; then echo quangit-standalone_backend; fi ;;
  *"volume ls --format"*) if [ "$QUANGIT_FAKE_UNLABELED" = volumes ]; then echo quangit-standalone_mongo_data; fi ;;
esac
case "$*" in
  *" info "*|"info "*) if [ "$QUANGIT_FAKE_FAIL" = info ]; then exit 7; fi ;;
  *" config --quiet"*) if [ "$QUANGIT_FAKE_FAIL" = config ]; then exit 7; fi ;;
  *" pull --quiet"*)
    if [ "$QUANGIT_FAKE_RACE" = port ]; then
      printf 'LISTEN 0 512 127.0.0.1:39080 0.0.0.0:*\\n' > "$QUANGIT_TEST_SOCKETS"
    fi
    if [ "$QUANGIT_FAKE_FAIL" = pull ]; then exit 7; fi ;;
  *" up -d --wait"*) if [ "$QUANGIT_FAKE_FAIL" = up ]; then exit 7; fi ;;
esac
exit 0
`;
  write(bin, "docker", fake, 0o755);
  const marker = write(host, "etc/quangit/standalone-lab.marker", "QUANGIT_STANDALONE_LAB_ONLY=1\n", 0o600);
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    QUANGIT_INSTALLER_TESTING: "1",
    QUANGIT_INSTALLER_TEST_ROOT: host,
    QUANGIT_TEST_DOCKER_LOG: log,
    QUANGIT_TEST_SOCKETS: path.join(host, "tmp/quangit-installer-fixture/sockets")
  };
  function runPrep() {
    return spawnSync(
      "python3",
      [
        prepareScript,
        "--stage",
        stage,
        "--commit",
        commit,
        "--domain",
        "app.example.com",
        "--prepare",
        "--output",
        prepared
      ],
      { encoding: "utf8", env }
    );
  }
  function runApply({ args = [], extraEnv = {}, mockReady = true } = {}) {
    const params = [
      "--stage",
      stage,
      "--prepared",
      prepared,
      "--commit",
      commit,
      "--domain",
      "app.example.com",
      "--apply",
      "--experimental-lab",
      "--confirm",
      `INSTALL-STANDALONE:app.example.com:${commit}`,
      ...args
    ];
    // Keep runtime CLI unchanged; only the isolated fixture runner stubs HTTP readiness.
    const code =
      `import sys; sys.path.insert(0, ${JSON.stringify(root)}); import apply_engine; ` +
      (mockReady ? "apply_engine.ready=lambda *a,**k: True; " : "") +
      "sys.argv=['apply_engine.py']+sys.argv[1:]; raise SystemExit(apply_engine.main())";
    return spawnSync("python3", ["-c", code, ...params], {
      encoding: "utf8",
      env: { ...env, ...extraEnv }
    });
  }
  const dockerLog = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");
  const prep = runPrep();
  assert.equal(prep.status, 0, prep.stderr);
  return {
    base,
    host,
    stage,
    prepared,
    install,
    log,
    marker,
    write,
    manifest,
    saveManifest,
    runApply,
    runPrep,
    dockerLog,
    env
  };
}

test("lab apply succeeds in isolated fixture and records first-install ownership", t => {
  const a = fixture(t);
  const r = a.runApply();
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.status, "ready-local");
  assert.equal(result.productionCertified, false);
  assert.equal(result.ingress, "not-configured");
  assert.equal(result.fleetUsed, false);
  const state = JSON.parse(fs.readFileSync(path.join(a.install, "state.json")));
  assert.equal(state.owner, "quangit-standalone-installer");
  assert.equal(state.state, "ready-local");
  assert.equal(state.ingress, "pending-manual-review");
  assert.equal(fs.statSync(a.install).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(a.install, "secrets/app.env")).mode & 0o777, 0o600);
  assert.match(a.dockerLog(), /compose -p quangit-standalone -f compose\.json pull --quiet/);
  assert.match(a.dockerLog(), /compose -p quangit-standalone -f compose\.json up -d --wait/);
  assert.doesNotMatch(a.dockerLog(), /prune|down|--volumes|systemctl|nginx|fleet/);
});

test("lab validator accepts the generator's standard Base64 Mongo keyfile", t => {
  const a = fixture(t);
  fs.writeFileSync(path.join(a.prepared, "secrets/mongo-keyfile"), Buffer.alloc(96, 251).toString("base64"));
  const r = a.runApply();
  assert.equal(r.status, 0, r.stderr);
});

test("Mongo keyfile rejects URL-safe alphabet, padding, whitespace and wrong lengths before Docker", t => {
  const a = fixture(t);
  for (const value of [
    "_".repeat(128),
    "-".repeat(128),
    "A".repeat(127),
    "A".repeat(129),
    "A".repeat(127) + "=",
    "A".repeat(128) + "\n"
  ]) {
    fs.writeFileSync(path.join(a.prepared, "secrets/mongo-keyfile"), value);
    const r = a.runApply();
    assert.equal(r.status, 3);
    assert.match(r.stderr, /Mongo keyfile malformed/);
    assert.equal(a.dockerLog(), "");
  }
});

test("explicit --apply is required", t => {
  const a = fixture(t);
  const result = spawnSync(
    "python3",
    [applyScript, "--stage", a.stage, "--prepared", a.prepared, "--commit", commit, "--domain", "app.example.com"],
    { encoding: "utf8", env: a.env }
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /No default execution/);
  assert.equal(fs.existsSync(a.install), false);
});

test("missing lab authorization marker fails before Docker writes", t => {
  const a = fixture(t);
  fs.unlinkSync(a.marker);
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /marker missing/);
  assert.equal(a.dockerLog(), "");
  assert.equal(fs.existsSync(a.install), false);
});

test("wrong confirmation phrase fails closed", t => {
  const a = fixture(t);
  const r = a.runApply({ args: ["--confirm", "INSTALL-STANDALONE:wrong.example.com:" + commit] });
  assert.equal(r.status, 3);
  assert.equal(a.dockerLog(), "");
});

test("lab marker cannot be group-readable", t => {
  const a = fixture(t);
  fs.chmodSync(a.marker, 0o644);
  assert.equal(a.runApply().status, 3);
  assert.equal(fs.existsSync(a.install), false);
});

test("second install cannot take over existing resources", t => {
  const a = fixture(t);
  assert.equal(a.runApply().status, 0);
  const before = a.dockerLog();
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /already exists/);
  assert.equal(a.dockerLog(), before);
});

test("tampered prepared Compose blocks before Docker inventory", t => {
  const a = fixture(t);
  const config = JSON.parse(fs.readFileSync(path.join(a.prepared, "compose.json"), "utf8"));
  config.services.app.ports = ["0.0.0.0:39080:3000"];
  fs.writeFileSync(path.join(a.prepared, "compose.json"), JSON.stringify(config));
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /differs from freshly verified/);
  assert.equal(a.dockerLog(), "");
});

test("prepared Redis ACL tampering blocks before Docker", t => {
  const a = fixture(t);
  fs.appendFileSync(path.join(a.prepared, "secrets/redis.acl"), "user default on\n");
  assert.equal(a.runApply().status, 3);
  assert.equal(a.dockerLog(), "");
});

test("prepared secrets and URI must match exactly", t => {
  const a = fixture(t);
  fs.writeFileSync(path.join(a.prepared, "secrets/mongo-app-password"), "z".repeat(48));
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /credentials mismatch/);
});

test("prepared tree rejects symlink", t => {
  const a = fixture(t);
  fs.unlinkSync(path.join(a.prepared, "secrets/redis-password"));
  fs.symlinkSync("/etc/passwd", path.join(a.prepared, "secrets/redis-password"));
  assert.equal(a.runApply().status, 3);
  assert.equal(a.dockerLog(), "");
});

test("prepared tree rejects undeclared files", t => {
  const a = fixture(t);
  a.write(a.prepared, "evil.sh", "x", 0o600);
  assert.equal(a.runApply().status, 3);
});

test("domain conflict recheck prevents apply", t => {
  const a = fixture(t);
  a.write(a.host, "etc/nginx/sites-enabled/occupied.conf", "server_name app.example.com;\n");
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Domain already occurs/);
  assert.equal(a.dockerLog(), "");
});

test("unsupported Ubuntu host blocks before apply", t => {
  const a = fixture(t);
  a.write(a.host, "etc/os-release", 'ID=ubuntu\nVERSION_ID="20.04"\n');
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Unsupported OS/);
});

test("wrong pinned commit is rejected", t => {
  const a = fixture(t);
  const r = a.runApply({
    args: ["--commit", "f".repeat(40), "--confirm", "INSTALL-STANDALONE:app.example.com:" + "f".repeat(40)]
  });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /does not match trusted exact commit/);
});

test("post-preparation release mutation blocks", t => {
  const a = fixture(t);
  a.write(a.stage, "standalone-installer/install.sh", "modified!");
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /checksum mismatch/);
});

for (const kind of ["containers", "networks", "volumes"]) {
  test(`preexisting Compose ${kind} blocks resource takeover`, t => {
    const a = fixture(t);
    const r = a.runApply({ extraEnv: { QUANGIT_FAKE_EXIST: kind } });
    assert.equal(r.status, 3);
    assert.match(r.stderr, new RegExp("Existing standalone " + kind));
    assert.equal(fs.existsSync(a.install), false);
  });
}

test("Docker config syntax check fails before any install directory creation", t => {
  const a = fixture(t);
  const r = a.runApply({ extraEnv: { QUANGIT_FAKE_FAIL: "config" } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Docker operation failed/);
  assert.equal(fs.existsSync(a.install), false);
});

test("failed Docker pull retains owner journal without stopping unrelated services", t => {
  const a = fixture(t);
  const r = a.runApply({ extraEnv: { QUANGIT_FAKE_FAIL: "pull" } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /manual recovery/);
  const st = JSON.parse(fs.readFileSync(path.join(a.install, "state.json")));
  assert.equal(st.state, "failed");
  assert.doesNotMatch(a.dockerLog(), / up |stop|down|prune/);
});

test("failed up stops only standalone service names and preserves volumes", t => {
  const a = fixture(t);
  const r = a.runApply({ extraEnv: { QUANGIT_FAKE_FAIL: "up" } });
  assert.equal(r.status, 3);
  const log = a.dockerLog();
  assert.match(log, / up -d --wait/);
  assert.match(log, / stop app mongo-init redis mongodb/);
  assert.doesNotMatch(log, /down|prune|--volumes/);
  const state = JSON.parse(fs.readFileSync(path.join(a.install, "state.json")));
  assert.equal(state.volumeDeletionAllowed, false);
});

test("failed app readiness stops only owned services and retains state", t => {
  const a = fixture(t);
  const r = a.runApply({ mockReady: false });
  assert.equal(r.status, 3);
  assert.match(a.dockerLog(), / stop app mongo-init redis mongodb/);
  const state = JSON.parse(fs.readFileSync(path.join(a.install, "state.json")));
  assert.equal(state.state, "failed");
});

test("port changes during Docker pull abort before containers start", t => {
  const a = fixture(t);
  const r = a.runApply({ extraEnv: { QUANGIT_FAKE_RACE: "port" } });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /manual recovery/);
  assert.doesNotMatch(a.dockerLog(), / up -d --wait/);
});

test("offline image archives are explicitly unsupported by lab apply", t => {
  const a = fixture(t);
  const archive = Buffer.from("fake docker archive bytes");
  a.write(a.stage, "images/app.tar", archive);
  a.manifest.files["payload/images/app.tar"] = { sha256: digest(archive), bytes: archive.length };
  a.manifest.images = { app: { file: "payload/images/app.tar" } };
  a.saveManifest();
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Offline docker-save image loading not yet certified/);
});

test("aaPanel lab host remains unchanged; no virtual-host or TLS writes", t => {
  const a = fixture(t, { aaPanel: true });
  const before = fs.readFileSync(path.join(a.host, "www/server/panel/data/port.pl"), "utf8");
  const r = a.runApply();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(a.host, "www/server/panel/data/port.pl"), "utf8"), before);
  assert.equal(fs.existsSync(path.join(a.host, "www/server/panel/vhost/nginx/app.example.com.conf")), false);
});

test("symlink authorization marker is refused", t => {
  const a = fixture(t);
  fs.unlinkSync(a.marker);
  fs.symlinkSync(path.join(a.base, "redirect"), a.marker);
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /marker must be a private regular file/);
});

test("manual lab opt-in flag must be present even with valid marker", t => {
  const a = fixture(t);
  const script =
    `import sys; sys.path.insert(0, ${JSON.stringify(root)}); import apply_engine; ` +
    "sys.argv=['apply_engine.py']+sys.argv[1:]; raise SystemExit(apply_engine.main())";
  const r = spawnSync(
    "python3",
    [
      "-c",
      script,
      "--stage",
      a.stage,
      "--prepared",
      a.prepared,
      "--commit",
      commit,
      "--domain",
      "app.example.com",
      "--apply",
      "--confirm",
      `INSTALL-STANDALONE:app.example.com:${commit}`
    ],
    { encoding: "utf8", env: a.env }
  );
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Experimental lab-only apply gate/);
  assert.equal(fs.existsSync(a.install), false);
});

test("world-readable prepared directory is rejected", t => {
  const a = fixture(t);
  fs.chmodSync(a.prepared, 0o755);
  const r = a.runApply();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /owner-private/);
});

test("atomic directory publish never replaces an existing empty directory", t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "qit-no-replace-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const from = path.join(base, "source");
  const dest = path.join(base, "occupied");
  fs.mkdirSync(from);
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(from, "ownership.txt"), "owned");
  const code =
    `import sys; sys.path.insert(0, ${JSON.stringify(root)}); ` +
    "from apply_engine import publish_no_replace, ApplyError; from pathlib import Path; " +
    "\ntry: publish_no_replace(Path(sys.argv[1]),Path(sys.argv[2]))\nexcept ApplyError: sys.exit(3)\nsys.exit(0)";
  const result = spawnSync("python3", ["-c", code, from, dest], { encoding: "utf8" });
  assert.equal(result.status, 3);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.equal(fs.readFileSync(path.join(from, "ownership.txt"), "utf8"), "owned");
});

for (const kind of ["containers", "networks", "volumes"]) {
  test(`pre-existing unlabeled standalone ${kind} prevents unsafe adoption`, t => {
    const a = fixture(t);
    const r = a.runApply({ extraEnv: { QUANGIT_FAKE_UNLABELED: kind } });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /without verified ownership/);
    assert.equal(fs.existsSync(a.install), false);
  });
}
