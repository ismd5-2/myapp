"use strict";
// Portable input verification and fixture recipe generation. Does not install or start services.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { rolePlan } = require("./ci-lab-policy.cjs");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
const MAX = 4 * 1024 * 1024 * 1024;
const OCI_MANIFEST = "application/vnd.oci.image.manifest.v1+json";
const OCI_CONFIG = "application/vnd.oci.image.config.v1+json";
const OCI_LAYERS = new Set(["tar", "tar+gzip", "tar+zstd"].map(type => "application/vnd.oci.image.layer.v1." + type));
const ARTIFACTS = Object.freeze({
  ubuntu: "ubuntu.img",
  runner: "runner.tar.gz",
  node: "node.tar.xz",
  gh: "gh.tar.gz",
  browser: "browser.zip",
  docker: "docker.deb"
});
const HOSTS = Object.freeze({
  ubuntu: "cloud-images.ubuntu.com",
  runner: "github.com",
  node: "nodejs.org",
  gh: "github.com",
  browser: "storage.googleapis.com",
  docker: "download.docker.com"
});
function requireOk(ok, code) {
  if (!ok) throw Error(code);
}
function sha(s, length = 40) {
  return typeof s === "string" && new RegExp("^[a-f0-9]{" + length + "}$").test(s);
}
function lockRows(lock, expectedSha) {
  requireOk(
    lock?.schema === 1 &&
      lock.repositoryId === REPO_ID &&
      sha(expectedSha) &&
      lock.sourceSha === expectedSha &&
      Array.isArray(lock.inputs) &&
      lock.inputs.length <= 32 &&
      new Set(lock.inputs.map(x => x?.id)).size === lock.inputs.length,
    "ldr_lock_invalid"
  );
  for (const x of lock.inputs) {
    requireOk(
      x && typeof x.version === "string" && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/.test(x.version) && sha(x.sha256, 64),
      "ldr_input_invalid"
    );
    if (x.id === "mongo" || x.id === "redis") {
      requireOk(x.source === "oci://docker.io/library/" + x.id + "@sha256:" + x.sha256, "ldr_image_digest_invalid");
      continue;
    }
    requireOk(Object.hasOwn(ARTIFACTS, x.id) && typeof x.source === "string", "ldr_input_invalid");
    let url;
    try {
      url = new URL(x.source);
    } catch {
      throw Error("ldr_input_url_invalid");
    }
    requireOk(
      url.protocol === "https:" &&
        url.hostname === HOSTS[x.id] &&
        !url.username &&
        !url.password &&
        !url.port &&
        !url.search &&
        !url.hash &&
        url.pathname.length > 1 &&
        !url.pathname.includes("%"),
      "ldr_input_url_invalid"
    );
  }
  return lock.inputs;
}
function inspectFile(file, max, digest, parse = false) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const a = fs.fstatSync(fd);
    requireOk(a.isFile() && a.nlink === 1 && a.size > 0 && a.size <= max, "ldr_artifact_invalid");
    const hash = createHash("sha256"),
      chunk = Buffer.alloc(Math.min(a.size, 1024 * 1024)),
      parts = [];
    let total = 0;
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (!n) break;
      total += n;
      requireOk(total <= a.size, "ldr_artifact_changed");
      hash.update(chunk.subarray(0, n));
      if (parse) parts.push(Buffer.from(chunk.subarray(0, n)));
    }
    const b = fs.fstatSync(fd);
    requireOk(
      total === a.size && b.size === a.size && b.mtimeMs === a.mtimeMs && (!digest || hash.digest("hex") === digest),
      "ldr_artifact_digest_mismatch"
    );
    return { bytes: total, value: parse ? JSON.parse(Buffer.concat(parts, total)) : undefined };
  } finally {
    fs.closeSync(fd);
  }
}
function verifyArtifact(root, row) {
  const dir = path.resolve(root);
  requireOk(fs.realpathSync(dir) === dir && fs.statSync(dir).isDirectory(), "ldr_input_directory_invalid");
  const { bytes } = inspectFile(path.join(dir, ARTIFACTS[row.id]), MAX, row.sha256);
  return { id: row.id, version: row.version, bytes, sha256: row.sha256, status: "verified-local-bytes" };
}
function verifyInputs(root, lock, expectedSha) {
  const rows = lockRows(lock, expectedSha);
  return rows.map(row =>
    Object.hasOwn(ARTIFACTS, row.id)
      ? verifyArtifact(root, row)
      : { id: row.id, version: row.version, sha256: row.sha256, status: "registry-pin-only" }
  );
}
function verifyOci(layout, lock, expectedSha, image) {
  requireOk(["mongo", "redis"].includes(image), "ldr_oci_image");
  const pinned = lockRows(lock, expectedSha).find(row => row.id === image);
  requireOk(pinned, "ldr_oci_pin_missing");
  const root = path.resolve(layout),
    blobs = path.join(root, "blobs", "sha256");
  for (const dir of [root, path.join(root, "blobs"), blobs]) {
    const st = fs.lstatSync(dir);
    requireOk(
      fs.realpathSync(dir) === dir && st.isDirectory() && st.uid === process.geteuid() && !(st.mode & 0o022),
      "ldr_oci_directory"
    );
  }
  requireOk(
    fs.readdirSync(root).sort().join(",") === "blobs,index.json,oci-layout" &&
      fs.readdirSync(path.join(root, "blobs")).join(",") === "sha256",
    "ldr_oci_layout"
  );
  const readJson = file => inspectFile(path.join(root, file), 1024 * 1024, null, true).value;
  const index = readJson("index.json");
  requireOk(
    readJson("oci-layout")?.imageLayoutVersion === "1.0.0" &&
      index?.schemaVersion === 2 &&
      Array.isArray(index.manifests) &&
      index.manifests.length === 1,
    "ldr_oci_index"
  );
  const selected = index.manifests[0];
  requireOk(
    selected?.digest === "sha256:" + pinned.sha256 &&
      (!selected.platform ||
        (selected.platform.os === "linux" && selected.platform.architecture === "amd64" && !selected.platform.variant)),
    "ldr_oci_manifest_identity"
  );
  const seen = new Set();
  let total = 0;
  function readBlob(desc, types, parse) {
    requireOk(
      desc &&
        types.has(desc.mediaType) &&
        /^sha256:[a-f0-9]{64}$/.test(desc.digest) &&
        Number.isSafeInteger(desc.size) &&
        desc.size > 0 &&
        desc.size <= (parse ? 1024 * 1024 : MAX) &&
        !desc.urls &&
        !desc.data,
      "ldr_oci_descriptor"
    );
    const digest = desc.digest.slice(7);
    requireOk(!seen.has(digest) && total + desc.size <= MAX, "ldr_oci_budget");
    seen.add(digest);
    total += desc.size;
    const checked = inspectFile(path.join(blobs, digest), desc.size, digest, parse);
    requireOk(checked.bytes === desc.size, "ldr_oci_size");
    return checked.value;
  }
  const manifest = readBlob(selected, new Set([OCI_MANIFEST]), true);
  requireOk(
    manifest?.schemaVersion === 2 &&
      !manifest.subject &&
      !manifest.artifactType &&
      Array.isArray(manifest.layers) &&
      manifest.layers.length > 0 &&
      manifest.layers.length <= 100,
    "ldr_oci_manifest"
  );
  const config = readBlob(manifest.config, new Set([OCI_CONFIG]), true);
  requireOk(
    config?.os === "linux" &&
      config.architecture === "amd64" &&
      !config.variant &&
      config.rootfs?.type === "layers" &&
      Array.isArray(config.rootfs.diff_ids) &&
      config.rootfs.diff_ids.length === manifest.layers.length &&
      config.rootfs.diff_ids.every(id => typeof id === "string" && /^sha256:[a-f0-9]{64}$/.test(id)),
    "ldr_oci_platform"
  );
  for (const layer of manifest.layers) readBlob(layer, OCI_LAYERS, false);
  const actual = fs.readdirSync(blobs);
  requireOk(actual.length === seen.size && actual.every(name => seen.has(name)), "ldr_oci_extra_blob");
  return {
    status: "verified-portable-oci-bytes",
    image,
    sha256: pinned.sha256,
    bytes: total,
    platform: "linux/amd64",
    runtimeVerified: false,
    readinessAuthorized: false
  };
}
function git(cwd, args) {
  return execFileSync(
    "git",
    ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "--no-optional-locks", "-C", cwd, ...args],
    {
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
    }
  ).trimEnd();
}
function verifySource(cwd, expected) {
  requireOk(
    expected?.repositoryId === REPO_ID &&
      sha(expected.sha) &&
      sha(expected.tree) &&
      sha(expected.registryBlob) &&
      typeof expected.repository === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(expected.repository),
    "ldr_expected_source_invalid"
  );
  const root = path.resolve(cwd);
  requireOk(
    fs.realpathSync(root) === root && git(root, ["rev-parse", "--show-toplevel"]) === root,
    "ldr_checkout_invalid"
  );
  requireOk(
    git(root, ["remote", "get-url", "origin"]) === "https://github.com/" + expected.repository + ".git",
    "ldr_origin_mismatch"
  );
  requireOk(
    git(root, ["rev-parse", "HEAD"]) === expected.sha && git(root, ["rev-parse", "HEAD^{tree}"]) === expected.tree,
    "ldr_tree_mismatch"
  );
  requireOk(
    git(root, [
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
      "--ignored=matching",
      "--ignore-submodules=none"
    ]) === "",
    "ldr_checkout_dirty"
  );
  requireOk(
    git(root, ["rev-parse", "HEAD:ops/ci-test-registry.json"]) === expected.registryBlob,
    "ldr_registry_blob_mismatch"
  );
  const registry = JSON.parse(git(root, ["show", "HEAD:ops/ci-test-registry.json"]));
  requireOk(
    registry?.schema === 1 &&
      Array.isArray(registry.files) &&
      registry.files.length >= 600 &&
      registry.files.length <= 10000 &&
      new Set(registry.files).size === registry.files.length,
    "ldr_registry_invalid"
  );
  const tracked = new Set(
    git(root, ["ls-tree", "-r", "-z", "HEAD"])
      .split("\0")
      .filter(x => /^100(?:644|755) blob [a-f0-9]{40}\t/.test(x))
      .map(x => x.slice(x.indexOf("\t") + 1))
  );
  requireOk(
    registry.files.every(
      p => typeof p === "string" && tracked.has(p) && !p.startsWith("/") && !p.split("/").includes("..")
    ),
    "ldr_test_source_missing"
  );
  return {
    status: "exact-local-tree-and-registry-verified",
    sha: expected.sha,
    tree: expected.tree,
    registryCount: registry.files.length,
    remoteIdentityTrust: "owner-supplied GitHub evidence; not queried",
    runtimeRegistryCheckRequired: true,
    readinessAuthorized: false
  };
}
function fixtureRecipe(lock, expectedSha, role, ports, project) {
  const rows = lockRows(lock, expectedSha);
  requireOk(["full-ci", "shared"].includes(role), "ldr_fixture_docker_role_forbidden");
  requireOk(typeof project === "string" && /^qit-ldr-[a-z0-9-]{6,40}$/.test(project), "ldr_fixture_project_invalid");
  requireOk(
    ports &&
      [ports.mongo, ports.redis].every(n => Number.isInteger(n) && n >= 1024 && n <= 65535) &&
      ports.mongo !== ports.redis,
    "ldr_fixture_ports_invalid"
  );
  const image = id => {
    const row = rows.find(x => x.id === id);
    requireOk(row, "ldr_fixture_digest_missing");
    return "docker.io/library/" + id + "@sha256:" + row.sha256;
  };
  return {
    name: project,
    services: {
      mongo: {
        image: image("mongo"),
        ports: ["127.0.0.1:" + ports.mongo + ":27017"],
        tmpfs: ["/data/db", "/data/configdb"],
        restart: "no",
        security_opt: ["no-new-privileges:true"],
        mem_limit: "1g"
      },
      redis: {
        image: image("redis"),
        ports: ["127.0.0.1:" + ports.redis + ":6379"],
        tmpfs: ["/data"],
        command: ["redis-server", "--save", "", "--appendonly", "no"],
        restart: "no",
        security_opt: ["no-new-privileges:true"],
        mem_limit: "256m"
      }
    }
  };
}
function plan(input) {
  const source = verifySource(input.checkout, input.expected);
  const artifacts = verifyInputs(input.artifactDir, input.lock, input.expected.sha);
  const role = rolePlan(input.role, input.lock, input.host, input.expected.sha);
  return {
    status: role.status === "blocked" ? "blocked" : "verified-inputs-plan-only",
    source,
    artifacts,
    role,
    executionAuthorized: false,
    readinessAuthorized: false
  };
}
module.exports = { verifySource, verifyInputs, verifyOci, fixtureRecipe, plan };
if (require.main === module) {
  try {
    const inputPath = process.argv[3];
    requireOk(inputPath && fs.statSync(inputPath).size <= 4 * 1024 * 1024, "ldr_input_file_invalid");
    const input = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const cmd = process.argv[2];
    const result =
      cmd === "verify-inputs"
        ? verifyInputs(input.artifactDir, input.lock, input.expectedSha)
        : cmd === "verify-oci"
          ? verifyOci(input.layout, input.lock, input.expectedSha, input.image)
          : cmd === "verify-source"
            ? verifySource(input.checkout, input.expected)
            : cmd === "fixture-recipe"
              ? fixtureRecipe(input.lock, input.expectedSha, input.role, input.ports, input.project)
              : cmd === "plan"
                ? plan(input)
                : null;
    requireOk(result !== null, "ldr_command_invalid");
    console.log(JSON.stringify(result, null, 2));
    if (result.status === "blocked") process.exitCode = 2;
  } catch (e) {
    console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_bootstrap_check_failed");
    process.exitCode = 2;
  }
}
