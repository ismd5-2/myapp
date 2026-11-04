"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const cp = require("node:child_process");
const cwd = path.resolve(__dirname, "../../standalone-installer");
const py = process.env.PYTHON || "python3";
const COMMIT = "a".repeat(40);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-bundle-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "repo");
  fs.mkdirSync(path.join(source, "standalone-installer"), { recursive: true });
  fs.writeFileSync(path.join(source, "standalone-installer", "install.sh"), "#!/bin/bash\necho preview\n");
  fs.writeFileSync(path.join(source, "standalone-installer", "detect.sh"), "echo detect\n");
  const zip = path.join(root, "bundle.zip");
  function run(script, args) {
    return cp.spawnSync(py, [path.join(cwd, script), ...args], { cwd, encoding: "utf8" });
  }
  function pack(images = []) {
    const args = ["--root", source, "--version", "1.69.7", "--commit", COMMIT, "--output", zip];
    for (const image of images) {
      const tar = path.join(root, `${image}.tar`);
      fs.writeFileSync(tar, `fixture for ${image}\n`);
      args.push(`--${image}`, tar);
    }
    const result = run("package.py", args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function invoke(extra = []) {
    return run("distribution.py", extra);
  }
  return { root, source, zip, pack, run, invoke };
}

test("pack and verify the same pinned installer ZIP", t => {
  const x = fixture(t),
    packageResult = x.pack();
  assert.match(packageResult.sha256, /^[a-f0-9]{64}$/);
  assert.equal(packageResult.offlinePayloadComplete, false);
  const result = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.commit, COMMIT);
  assert.equal(report.installerExecuted, false);
  assert.equal(report.hostServicesChanged, false);
});

test("offline images must include app, MongoDB and Redis to report readiness", t => {
  const x = fixture(t);
  x.pack(["app", "mongodb", "redis"]);
  const result = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).offlinePayloadComplete, true);
});

test("verified ZIP stages files in a new destination only", t => {
  const x = fixture(t);
  x.pack();
  const target = path.join(x.root, "staging");
  const result = x.invoke(["--source", "offline", "--bundle", x.zip, "--prepare", "--target", target]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    fs.readFileSync(path.join(target, "standalone-installer/install.sh"), "utf8"),
    "#!/bin/bash\necho preview\n"
  );
  assert.equal(fs.statSync(path.join(target, "standalone-installer/install.sh")).mode & 0o777, 0o600);
  assert.equal(JSON.parse(result.stdout).prepared, true);
});

test("never overwrite existing target", t => {
  const x = fixture(t);
  x.pack();
  const target = path.join(x.root, "existing");
  fs.mkdirSync(target);
  const result = x.invoke(["--source", "offline", "--bundle", x.zip, "--prepare", "--target", target]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /already exists/);
});

test("reject unsupported mode and invalid flags", t => {
  const x = fixture(t);
  const r = x.invoke(["--source", "online", "--url", "https://host/bundle.zip", "--verify"]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /requires independently pinned|needs --url and --sha256/);
});

test("reject missing ZIP, non-ZIP and wrong paths", t => {
  const x = fixture(t);
  const missing = x.invoke(["--source", "offline", "--bundle", path.join(x.root, "none.zip"), "--verify"]);
  assert.equal(missing.status, 3);
  fs.writeFileSync(x.zip, "not ZIP");
  const invalid = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(invalid.status, 3);
});

test("reject payload tampering even with intact manifest", t => {
  const x = fixture(t);
  x.pack();
  const modified = path.join(x.root, "modified.zip");
  const script = String.raw`
import sys,zipfile
src,dst=sys.argv[1:]
with zipfile.ZipFile(src) as source,zipfile.ZipFile(dst,'w') as out:
  for info in source.infolist():
    data=source.read(info.filename)
    if info.filename.endswith('install.sh'):data=b'NOT THE ORIGINAL INSTALLER\n'
    out.writestr(info.filename,data)
`;
  const p = cp.spawnSync(py, ["-c", script, x.zip, modified], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const result = x.invoke(["--source", "offline", "--bundle", modified, "--verify"]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /mismatch/);
});

test("reject zip slip path traversal and unknown entries", t => {
  const x = fixture(t);
  const manifest = {
    schemaVersion: 1,
    version: "1.69.7",
    commit: COMMIT,
    files: { "payload/../escape": { sha256: "0".repeat(64), bytes: 1 } },
    images: {}
  };
  const script = String.raw`
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1],'w') as z:
  z.writestr('manifest.json',json.loads(sys.argv[2]) and sys.argv[2])
  z.writestr('payload/../escape','x')
`;
  const p = cp.spawnSync(py, ["-c", script, x.zip, JSON.stringify(manifest)], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const result = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /Unsafe bundle path/);
});

test("reject ZIP symlinks instead of following them", t => {
  const x = fixture(t);
  const script = String.raw`
import zipfile,stat,sys
with zipfile.ZipFile(sys.argv[1],'w') as z:
  info=zipfile.ZipInfo('payload/evil')
  info.external_attr=(stat.S_IFLNK | 0o777)<<16
  z.writestr(info,'/etc/passwd')
  z.writestr('manifest.json','{}')
`;
  const p = cp.spawnSync(py, ["-c", script, x.zip], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const r = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /symlink/);
});

test("reject duplicate ZIP members", t => {
  const x = fixture(t);
  const code = String.raw`
import zipfile,sys,warnings
with warnings.catch_warnings():
 warnings.simplefilter('ignore')
 with zipfile.ZipFile(sys.argv[1],'w') as z:
  z.writestr('manifest.json','{}')
  z.writestr('manifest.json','{}')
`;
  const p = cp.spawnSync(py, ["-c", code, x.zip], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const r = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /Duplicate/);
});

test("missing images never become automatically full-offline packages", t => {
  const x = fixture(t);
  x.pack(["app", "mongodb"]);
  const r = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(JSON.parse(r.stdout).offlinePayloadComplete, false);
});

test("no overwriting ZIP during release packaging", t => {
  const x = fixture(t);
  x.pack();
  const result = x.run("package.py", [
    "--root",
    x.source,
    "--version",
    "1.69.7",
    "--commit",
    COMMIT,
    "--output",
    x.zip
  ]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /exists/);
});

test("reject writing to a protected system directory even in prepare mode", t => {
  const x = fixture(t);
  x.pack();
  const r = x.invoke(["--source", "offline", "--bundle", x.zip, "--prepare", "--target", "/etc/quangit-test-fixture"]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /disabled/);
});

test("developer mode verifies exact local Git commit then stages without .git", t => {
  const x = fixture(t);
  const repo = x.source;
  const runGit = (...args) => cp.execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  runGit("init", "-q");
  runGit("-c", "user.name=Test", "-c", "user.email=test@example.com", "add", ".");
  runGit("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Initial");
  const commit = runGit("rev-parse", "HEAD");
  const target = path.join(x.root, "git-stage");
  const r = x.invoke(["--source", "developer", "--repo", repo, "--commit", commit, "--prepare", "--target", target]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(target, ".git")), false);
  assert.equal(fs.existsSync(path.join(target, "standalone-installer/install.sh")), true);
  assert.equal(JSON.parse(r.stdout).commit, commit);
});

test("developer mode rejects URL shell options and unpinned refs", t => {
  const x = fixture(t);
  for (const repo of ["https://evil.example/repo.git", "git@other-host:repo/x.git", "--upload-pack=evil"]) {
    const r = x.invoke(["--source", "developer", "--repo", repo, "--commit", COMMIT, "--verify"]);
    assert.ok([2, 3].includes(r.status), r.stderr);
  }
  const r = x.invoke(["--source", "developer", "--repo", x.source, "--commit", "main", "--verify"]);
  assert.equal(r.status, 3);
});

test("OCI registry image references require immutable digest pins for all services", t => {
  const x = fixture(t);
  const digest = "a".repeat(64);
  const refs = [
    "--registry-app",
    `ghcr.io/issha-1/quangit@sha256:${digest}`,
    "--registry-mongodb",
    `docker.io/library/mongo@sha256:${digest}`,
    "--registry-redis",
    `docker.io/library/redis@sha256:${digest}`
  ];
  const packed = x.run("package.py", [
    "--root",
    x.source,
    "--version",
    "1.69.7",
    "--commit",
    COMMIT,
    "--output",
    x.zip,
    ...refs
  ]);
  assert.equal(packed.status, 0, packed.stderr);
  assert.equal(JSON.parse(packed.stdout).registryImagesPinned, true);
  const verified = x.invoke(["--source", "offline", "--bundle", x.zip, "--verify"]);
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(JSON.parse(verified.stdout).registryImagesPinned, true);
});

test("mutable Docker image tags and partial registries are rejected", t => {
  const x = fixture(t);
  const base = ["--root", x.source, "--version", "1.69.7", "--commit", COMMIT, "--output", x.zip];
  const one = x.run("package.py", [...base, "--registry-app", "ghcr.io/issha-1/quangit:latest"]);
  assert.equal(one.status, 3);
  assert.match(one.stderr, /sha256/);
  const two = x.run("package.py", [...base, "--registry-app", `ghcr.io/issha-1/quangit@sha256:${"a".repeat(64)}`]);
  assert.equal(two.status, 3);
  assert.match(two.stderr, /three OCI/);
});

test("online URL must be HTTPS with separately supplied ZIP checksum", t => {
  const x = fixture(t);
  for (const url of ["http://example.com/file.zip", "https://user:pass@example.com/file.zip", "file:///tmp/file.zip"]) {
    const r = x.invoke(["--source", "online", "--url", url, "--sha256", "a".repeat(64), "--verify"]);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /HTTPS/);
  }
});
