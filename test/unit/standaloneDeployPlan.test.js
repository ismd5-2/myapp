"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const engine =
  process.env.QUANGIT_OS_DEPLOY_TEST_ENTRY || path.resolve(__dirname, "../../standalone-installer/deploy_engine.py");
const commit = "a".repeat(40);
const sha = "a".repeat(64);
const pinnedImages = {
  app: `ghcr.io/example/quangit@sha256:${sha}`,
  mongodb: `docker.io/library/mongo@sha256:${"b".repeat(64)}`,
  redis: `docker.io/library/redis@sha256:${"c".repeat(64)}`
};
const digest = value => crypto.createHash("sha256").update(value).digest("hex");

function setup(t, opts = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "qit-deploy-plan-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const host = path.join(base, "host");
  const stage = path.join(base, "staged");
  const output = path.join(base, "deployment");
  fs.mkdirSync(host);
  fs.mkdirSync(stage);
  function write(basePath, rel, body, mode) {
    const file = path.join(basePath, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    if (mode) fs.chmodSync(file, mode);
    return file;
  }
  write(host, "etc/os-release", `ID=${opts.osId || "ubuntu"}\nVERSION_ID=\"${opts.osVersion || "24.04"}\"\n`);
  write(host, "proc/meminfo", "MemAvailable: 4194304 kB\n");
  write(host, "tmp/quangit-installer-fixture/disk-kb", "16777216\n");
  write(host, "tmp/quangit-installer-fixture/arch", "x86_64\n");
  if (opts.selinux) write(host, "tmp/quangit-installer-fixture/selinux", opts.selinux);
  write(host, "tmp/quangit-installer-fixture/sockets", "");
  if (opts.aaPanel) {
    write(host, "www/server/panel/data/port.pl", "8888\n");
    write(host, "www/server/nginx/sbin/nginx", "#!/bin/sh\n", 0o755);
    write(host, "tmp/quangit-installer-fixture/sockets", 'LISTEN 0 512 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=2))\n');
  }
  if (opts.occupied) write(host, "etc/nginx/sites-enabled/my-site.conf", "server_name app.example.com;\n");
  const rel = "standalone-installer/install.sh";
  const bytes = Buffer.from("#!/usr/bin/env bash\necho preview\n");
  write(stage, rel, bytes);
  const manifest = {
    schemaVersion: 1,
    version: "1.69.7",
    commit,
    files: { [`payload/${rel}`]: { sha256: digest(bytes), bytes: bytes.length } },
    images: {},
    registryImages: { ...pinnedImages }
  };
  const saveManifest = () => write(stage, "release-manifest.json", JSON.stringify(manifest));
  saveManifest();
  function run(args = ["--dry-run"]) {
    return spawnSync(
      "python3",
      [engine, "--stage", stage, "--commit", commit, "--domain", "app.example.com", ...args],
      {
        encoding: "utf8",
        env: { ...process.env, QUANGIT_INSTALLER_TESTING: "1", QUANGIT_INSTALLER_TEST_ROOT: host }
      }
    );
  }
  return { base, host, stage, output, manifest, saveManifest, run, write };
}

const planJson = result => {
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return JSON.parse(result.stdout);
};

test("read-only dry-run proposes isolated pinned Compose deployment", t => {
  const a = setup(t);
  const before = fs.readdirSync(a.base);
  const r = planJson(a.run());
  assert.equal(r.phase, "configuration-preview-no-apply");
  assert.equal(r.project, "quangit-standalone");
  assert.equal(r.release.commit, commit);
  assert.deepEqual(r.release.imageDigests, pinnedImages);
  assert.equal(r.appBinding, "127.0.0.1:39080");
  assert.equal(r.hostServicesChanged, false);
  assert.equal(r.installationEnabled, false);
  assert.deepEqual(fs.readdirSync(a.base), before);
});

test("prepare writes only to a new private staging directory", t => {
  const a = setup(t);
  const r = planJson(a.run(["--prepare", "--output", a.output]));
  assert.equal(r.prepared, true);
  assert.equal(fs.statSync(a.output).mode & 0o777, 0o700);
  const f = path.join(a.output, "secrets/app.env");
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const contents = fs.readFileSync(f, "utf8");
  assert.match(contents, /^JWT_SECRET=.{32,}/m);
  assert.match(contents, /^TOTP_ENCRYPTION_KEY=[a-f0-9]{64}$/m);
  assert.match(contents, /^VPS_FLEET_PRIMARY=false$/m);
  assert.match(contents, /^APP_URL=https:\/\/app\.example\.com$/m);
  assert.ok(!r.preparedPath.includes("/etc"));
  assert.equal(r.hostServicesChanged, false);
  assert.ok(!r.release.imageDigests.app.includes("latest"));
  assert.doesNotMatch(r.stdout || "", /MONGO_URI|JWT_SECRET=/);
});

test("Compose retains strict image pins, separate project, no Mongo/Redis published ports or fleet worker", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const c = JSON.parse(fs.readFileSync(path.join(a.output, "compose.json")));
  assert.equal(c.name, "quangit-standalone");
  assert.deepEqual(Object.keys(c.services).sort(), ["app", "mongo-init", "mongodb", "redis"]);
  assert.deepEqual(c.services.app.ports, ["127.0.0.1:39080:3000"]);
  assert.equal(c.services.mongodb.ports, undefined);
  assert.equal(c.services.redis.ports, undefined);
  assert.equal(c.networks.backend.internal, true);
  assert.deepEqual(c.services.app.depends_on["mongo-init"], { condition: "service_completed_successfully" });
  assert.match(c.services.redis.healthcheck.test.join(" "), /redis-password/);
  assert.match(c.services.mongodb.command[0], /--keyFile/);
  for (const svc of Object.values(c.services)) assert.match(svc.image, /@sha256:[a-f0-9]{64}$/);
  assert.equal(c.services.app.volumes.length, 6);
});

test("Shell entrypoint commands are single argv strings for MongoDB, bootstrap and Redis", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const c = JSON.parse(fs.readFileSync(path.join(a.output, "compose.json"), "utf8"));
  for (const service of ["mongodb", "redis", "mongo-init"]) {
    assert.deepEqual(c.services[service].entrypoint.slice(1), ["-ec"]);
    assert.equal(c.services[service].command.length, 1);
    assert.equal(typeof c.services[service].command[0], "string");
    assert.match(c.services[service].command[0], /&&|for i in/);
  }
});

test("Redis repairs only its data directory before dropping privileges on root-owned restore volumes", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const c = JSON.parse(fs.readFileSync(path.join(a.output, "compose.json"), "utf8"));
  assert.match(c.services.redis.command[0], /^chown redis:redis \/data && chmod 0700 \/data && cp /);
  assert.doesNotMatch(c.services.redis.command[0], /chown\s+-R|chmod\s+-R/);
});

test("MongoDB initialization password has private tmpfs access for downgraded mongodb UID", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const c = JSON.parse(fs.readFileSync(path.join(a.output, "compose.json"), "utf8"));
  const mongo = c.services.mongodb;
  assert.deepEqual(mongo.tmpfs, ["/run/quangit-mongo-secrets:rw,noexec,nosuid,nodev,mode=0700,size=65536"]);
  assert.match(mongo.command[0], /cp \/run\/secrets\/mongo-root-password \/run\/quangit-mongo-secrets\/root-password/);
  assert.match(mongo.command[0], /chown mongodb:mongodb \/run\/quangit-mongo-secrets/);
  assert.match(mongo.command[0], /chmod 0400 \/run\/quangit-mongo-secrets\/root-password/);
  assert.match(mongo.command[0], /export MONGO_INITDB_ROOT_PASSWORD_FILE=\/run\/quangit-mongo-secrets\/root-password/);
  assert.equal(mongo.secrets.includes("mongo-root-password"), true);
  assert.equal(
    mongo.volumes.some(v => v.includes("/run/quangit-mongo-secrets")),
    false
  );
});

test("MongoDB replica keyfile uses supported Base64 alphabet with strict host-only permissions", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const name = path.join(a.output, "secrets/mongo-keyfile");
  const bytes = fs.readFileSync(name);
  assert.equal(fs.statSync(name).mode & 0o777, 0o600);
  assert.equal(bytes.length, 128);
  assert.match(bytes.toString("ascii"), /^[A-Za-z0-9+/]{128}$/);
  assert.equal(Buffer.from(bytes.toString("ascii"), "base64").length, 96);
});

test("aaPanel detection produces a review-only new-site proposal, never overwrites managed configs", t => {
  const a = setup(t, { aaPanel: true });
  const r = planJson(a.run(["--prepare", "--output", a.output]));
  assert.equal(r.ingress.kind, "aaPanel-nginx-preview");
  assert.equal(r.ingress.writesExistingSites, false);
  const conf = fs.readFileSync(path.join(a.output, "nginx/review-only.conf"), "utf8");
  assert.match(conf, /server_name app\.example\.com;/);
  assert.match(conf, /proxy_pass http:\/\/127\.0\.0\.1:39080;/);
  assert.doesNotMatch(conf, /ssl_certificate/);
  assert.equal(fs.existsSync(path.join(a.host, "www/server/panel/vhost/nginx/app.example.com.conf")), false);
});

test("domain conflicts fail before writing output", t => {
  const a = setup(t, { occupied: true });
  const result = a.run(["--prepare", "--output", a.output]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /Domain already occurs/);
  assert.equal(fs.existsSync(a.output), false);
});

test("unsupported host fails closed", t => {
  const a = setup(t, { osVersion: "20.04" });
  const result = a.run();
  assert.equal(result.status, 3);
  assert.match(result.stderr, /Unsupported OS/);
});

test("staged files are rehashed; post-transport mutation is blocked", t => {
  const a = setup(t);
  a.write(a.stage, "standalone-installer/install.sh", "changed");
  const r = a.run(["--prepare", "--output", a.output]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /checksum mismatch/);
  assert.equal(fs.existsSync(a.output), false);
});

test("unknown staged files fail closed", t => {
  const a = setup(t);
  a.write(a.stage, "unknown.txt", "injected");
  assert.equal(a.run().status, 3);
});

test("staging symlinks are rejected", t => {
  const a = setup(t);
  fs.unlinkSync(path.join(a.stage, "standalone-installer/install.sh"));
  fs.symlinkSync("/etc/passwd", path.join(a.stage, "standalone-installer/install.sh"));
  const r = a.run();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Symlink/);
});

test("missing registry digests block Compose creation even with image TARs", t => {
  const a = setup(t);
  a.manifest.registryImages = {};
  a.manifest.images = { app: { file: "payload/images/app.tar" } };
  a.saveManifest();
  const r = a.run();
  assert.equal(r.status, 3);
  assert.match(r.stderr, /OCI registry image digests/);
});

test("mutable registry tag is not accepted", t => {
  const a = setup(t);
  a.manifest.registryImages.app = "ghcr.io/example/quangit:latest";
  a.saveManifest();
  assert.equal(a.run().status, 3);
});

test("wrong independently pinned commit is rejected", t => {
  const a = setup(t);
  const r = spawnSync(
    "python3",
    [engine, "--stage", a.stage, "--commit", "f".repeat(40), "--domain", "app.example.com", "--dry-run"],
    {
      encoding: "utf8",
      env: { ...process.env, QUANGIT_INSTALLER_TESTING: "1", QUANGIT_INSTALLER_TEST_ROOT: a.host }
    }
  );
  assert.equal(r.status, 3);
  assert.match(r.stderr, /does not match trusted exact commit/);
});

test("--prepare cannot overwrite an existing directory", t => {
  const a = setup(t);
  fs.mkdirSync(a.output);
  const r = a.run(["--prepare", "--output", a.output]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /already exists/);
});

test("rejects injection into domain input", t => {
  const a = setup(t);
  const args = ["app.example.com;rm -rf /", "-bad.example.com", "*.example.com", "a..example.com"];
  for (const value of args) {
    const result = spawnSync(
      "python3",
      [engine, "--stage", a.stage, "--commit", commit, "--domain", value, "--dry-run"],
      { encoding: "utf8" }
    );
    assert.ok([2, 3].includes(result.status), value);
  }
});

test("--apply and unexpected switches cannot execute anything", t => {
  const a = setup(t);
  const r = a.run(["--dry-run", "--apply", "--confirm"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unrecognized arguments/);
});

test("configuration preview never includes passwords or JWT in stdout", t => {
  const a = setup(t);
  const r = a.run(["--prepare", "--output", a.output]);
  assert.equal(r.status, 0, r.stderr);
  for (const name of ["JWT_SECRET", "TOTP_ENCRYPTION_KEY", "MONGO_URI", "REDIS_URL"])
    assert.ok(!r.stdout.includes(name), name);
  assert.ok(!r.stdout.includes("mongo-root-password"));
});

test("Docker healthcheck requires HTTP 200, readiness and exact image release without redirects", async t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const c = JSON.parse(fs.readFileSync(path.join(a.output, "compose.json"), "utf8"));
  const code = c.services.app.healthcheck.test[3];
  for (const [status, ready, releaseSha, expected] of [
    [200, true, commit, 0],
    [302, true, commit, 1],
    [201, true, commit, 1],
    [503, false, commit, 1],
    [200, false, commit, 1],
    [200, true, "b".repeat(40), 1]
  ]) {
    const exits = [];
    await vm.runInNewContext(code, {
      AbortSignal,
      process: { env: { RELEASE_SHA: commit }, exit: value => exits.push(value) },
      fetch: async (url, options) => {
        assert.equal(url, "http://127.0.0.1:3000/api/system/ready");
        assert.equal(options.redirect, "error");
        return { status, json: async () => ({ ready, release: { releaseSha } }) };
      }
    });
    assert.deepEqual(exits, [expected]);
  }
});

test("private redis ACL uses a hash and grants only the app's realtime channel", t => {
  const a = setup(t);
  planJson(a.run(["--prepare", "--output", a.output]));
  const acl = fs.readFileSync(path.join(a.output, "secrets/redis.acl"), "utf8");
  const pass = fs.readFileSync(path.join(a.output, "secrets/redis-password"), "utf8");
  assert.match(
    acl,
    /^user default off\nuser quangit on #[a-f0-9]{64} ~\* resetchannels &quangit-standalone:realtime:cluster \+@all\n$/
  );
  assert.ok(!acl.includes(pass));
});

test("Debian 12 accepts isolated Docker plan", t => {
  const a = setup(t, { osId: "debian", osVersion: "12" });
  const p = planJson(a.run(["--dry-run"]));
  assert.equal(p.host.os, "debian");
  assert.equal(p.host.version, "12");
  assert.equal(p.project, "quangit-standalone");
});
test("Debian 13 accepts isolated Docker plan", t => {
  const a = setup(t, { osId: "debian", osVersion: "13" });
  const p = planJson(a.run(["--dry-run"]));
  assert.equal(p.host.os, "debian");
  assert.equal(p.host.version, "13");
  assert.equal(p.appBinding, "127.0.0.1:39080");
});
test("AlmaLinux 9.8 SELinux enforcing emits isolated plan without host mutation", t => {
  const a = setup(t, { osId: "almalinux", osVersion: "9.8", selinux: "Enforcing" });
  const p = planJson(a.run(["--dry-run"]));
  assert.equal(p.host.os, "almalinux");
  assert.equal(p.host.version, "9.8");
  assert.equal(p.hostServicesChanged, false);
});
