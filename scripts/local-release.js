"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { finished } = require("node:stream/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const imagePattern = /^sha256:[a-f0-9]{64}$/;
const format = "quangit-local-release-v1";
const mongoImage = "mongo:8";
const redisImage = "redis:8-alpine";

function invoke(command, args, options = {}) {
  return spawnSync(command, args, { cwd: root, encoding: "utf8", timeout: 120_000, ...options });
}
function run(command, args, options) {
  const result = invoke(command, args, options);
  if (result.status !== 0) {
    const message = result.stderr?.trim().split("\n").slice(-4).join("\n");
    throw new Error(message || result.error?.message || command + " failed at " + args[0]);
  }
  return result.stdout?.trim() || "";
}
const git = (...args) => run("git", args);
const docker = (...args) => run("docker", args);
const inspect = image => JSON.parse(docker("image", "inspect", "--format", "{{json .}}", image));
const progress = step => process.stdout.write(step + "\n");

function readKey(file, privateKey = false) {
  if (!privateKey) return crypto.createPublicKey(fs.readFileSync(file));
  const key = crypto.createPrivateKey(fs.readFileSync(file));
  assert.equal(key.asymmetricKeyType, "ed25519", "An Ed25519 release key is required");
  return key;
}
async function fileSha(file, fd) {
  const stream = fs.createReadStream(file, fd === undefined ? {} : { fd, autoClose: false, start: 0 });
  const hash = crypto.createHash("sha256");
  stream.pipe(hash);
  await finished(stream);
  return hash.digest("hex");
}
function checkClean(sha) {
  assert.equal(git("rev-parse", "HEAD"), sha, "HEAD changed during release checks");
  assert.equal(git("status", "--porcelain"), "", "Commit or move local changes before building a release");
}

async function until(label, callback) {
  for (let count = 0; count < 35; count++) {
    if (callback()) return;
    await delay(2000);
  }
  throw new Error(label + " did not pass within the startup window");
}

async function smoke(imageId, sha, mongoId, redisId) {
  const prefix = "qit-release-" + crypto.randomBytes(6).toString("hex");
  const network = prefix + "-net";
  const mongo = prefix + "-mongo";
  const redis = prefix + "-redis";
  const app = prefix + "-app";
  const containers = [];
  docker("network", "create", "--internal", network);
  try {
    function start(name, alias, options, image, args = []) {
      docker(
        "run",
        "-d",
        "--pull",
        "never",
        "--name",
        name,
        "--network",
        network,
        "--network-alias",
        alias,
        "--security-opt",
        "no-new-privileges",
        ...options,
        image,
        ...args
      );
      containers.unshift(name);
    }
    const mongosh = code => invoke("docker", ["exec", mongo, "mongosh", "--quiet", "--eval", code], { timeout: 8000 });
    start(
      mongo,
      "mongodb",
      ["--memory", "768m", "--tmpfs", "/data/db:size=1024m", "--tmpfs", "/data/configdb:size=64m"],
      mongoId,
      ["mongod", "--bind_ip_all", "--replSet", "lab-rs", "--oplogSize", "64"]
    );
    await until("MongoDB", () => mongosh("quit(db.adminCommand({ping:1}).ok ? 0 : 1)").status === 0);
    const initiate = mongosh('rs.initiate({_id:"lab-rs",members:[{_id:0,host:"mongodb:27017"}]})');
    assert.equal(initiate.status, 0, "Isolated MongoDB replica could not be initialized");
    await until("MongoDB primary", () => mongosh("quit(db.hello().isWritablePrimary ? 0 : 1)").status === 0);
    start(redis, "redis", ["--memory", "128m", "--tmpfs", "/data:size=64m"], redisId);
    const env = {
      APP_NAME: "QuangIT release check",
      APP_URL: "http://localhost:3000",
      MONGO_URI: "mongodb://mongodb:27017/portable_smoke?replicaSet=lab-rs",
      REDIS_URL: "redis://redis:6379",
      CACHE_DRIVER: "redis",
      REALTIME_DRIVER: "redis",
      RATE_LIMIT_STORE: "redis",
      JWT_SECRET: crypto.randomBytes(48).toString("hex"),
      TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex")
    };
    start(
      app,
      "app",
      ["--memory", "1024m", "--init", ...Object.entries(env).flatMap(([key, value]) => ["-e", key + "=" + value])],
      imageId
    );
    const probe = `
      (async () => {
        const http = async route => fetch("http://localhost:3000" + route, {signal: AbortSignal.timeout(3000)});
        const ready = await http("/api/system/ready");
        const body = await ready.json();
        const state = body.data ?? body;
        if (!ready.ok || state?.ready !== true || state.release?.releaseSha !== process.argv[1]) process.exit(1);
        const [page, asset] = await Promise.all([http("/"), http("/js/scripts.js")]);
        process.exit(page.ok && asset.ok && /javascript/.test(asset.headers.get("content-type") || "") ? 0 : 1);
      })().catch(() => process.exit(1));
    `;
    await until("QuangIT readiness and assets", () => {
      assert.equal(docker("inspect", "--format", "{{.State.Running}}", app), "true", "The app exited during startup");
      return invoke("docker", ["exec", app, "node", "-e", probe, sha], { timeout: 8000 }).status === 0;
    });
  } catch (error) {
    if (containers.includes(app)) {
      const log = invoke("docker", ["logs", "--tail", "12", app]);
      process.stderr.write((log.stdout || "") + (log.stderr || ""));
    }
    throw error;
  } finally {
    for (const container of containers) {
      invoke("docker", ["rm", "-f", "-v", container]);
    }
    invoke("docker", ["network", "rm", network]);
  }
}

async function build(base, destination, keyFile, cleanBuild = false) {
  const sha = git("rev-parse", "HEAD");
  assert.match(sha, shaPattern);
  assert.match(base, shaPattern, "Pass the full SHA of a local baseline commit");
  git("merge-base", "--is-ancestor", base, sha);
  checkClean(sha);
  const publicDirectory = path.resolve(destination);
  assert.equal(fs.existsSync(publicDirectory), false, "Choose a new package directory");
  const key = readKey(keyFile, true);
  const mongo = inspect(mongoImage);
  const redis = inspect(redisImage);

  progress("Checking source " + sha);
  const env = { ...process.env };
  for (const name of ["CI_BASE_SHA", "CI_HEAD_SHA", "CI_CHANGED_FILES"]) delete env[name];
  run("npm", base === sha ? ["run", "check"] : ["run", "ci:fast", "--", base, sha], {
    env,
    stdio: "inherit",
    timeout: 900_000
  });
  run("npm", ["run", "check:deploy"], { stdio: "inherit" });
  checkClean(sha);

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-build-"));
  let staging;
  try {
    const context = path.join(scratch, "source.tar");
    git("archive", "--format=tar", "--output=" + context, sha);
    const fd = fs.openSync(context, "r");
    const iid = path.join(scratch, "image-id");
    progress("Building Docker image");
    try {
      run(
        "docker",
        [
          "build",
          "--file",
          "Dockerfile",
          "--iidfile",
          iid,
          "--build-arg",
          "RELEASE_SHA=" + sha,
          ...(cleanBuild ? ["--no-cache"] : []),
          "-"
        ],
        { stdio: [fd, "inherit", "inherit"], timeout: 1_800_000 }
      );
    } finally {
      fs.closeSync(fd);
    }
    const image = inspect(fs.readFileSync(iid, "utf8").trim());
    assert.match(image.Id, imagePattern);
    progress("Starting isolated MongoDB, Redis and app");
    await smoke(image.Id, sha, mongo.Id, redis.Id);

    staging = fs.mkdtempSync(path.join(path.dirname(publicDirectory), ".quangit-release-"));
    const archive = path.join(staging, "image.tar");
    run("docker", ["image", "save", "--output", archive, image.Id], { timeout: 900_000 });
    const manifest = Buffer.from(
      JSON.stringify(
        {
          format,
          sourceSha: sha,
          baseSha: base,
          imageId: image.Id,
          platform: image.Os + "/" + image.Architecture,
          archiveSha256: await fileSha(archive),
          checks: ["source", "docker-build", "isolated-readiness", "public-page-and-assets"]
        },
        null,
        2
      ) + "\n"
    );
    fs.chmodSync(archive, 0o600);
    fs.writeFileSync(path.join(staging, "release.json"), manifest);
    fs.writeFileSync(path.join(staging, "release.sig"), crypto.sign(null, manifest, key));
    fs.mkdirSync(publicDirectory, { mode: 0o700 });
    for (const name of ["image.tar", "release.json", "release.sig"]) {
      fs.renameSync(path.join(staging, name), path.join(publicDirectory, name));
    }
    progress(publicDirectory);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
  }
}

async function verify(directory, keyFile, archiveFd) {
  const raw = fs.readFileSync(path.join(directory, "release.json"));
  const signature = fs.readFileSync(path.join(directory, "release.sig"));
  const key = readKey(keyFile);
  assert.equal(key.asymmetricKeyType, "ed25519", "An Ed25519 verification key is required");
  assert(crypto.verify(null, raw, key, signature), "Release signature does not match the trusted key");
  const data = JSON.parse(raw);
  assert.equal(data.format, format);
  assert.match(data.sourceSha, shaPattern);
  assert.match(data.baseSha, shaPattern);
  assert.match(data.imageId, imagePattern);
  assert.match(data.platform, /^linux\/(?:amd64|arm64)$/);
  assert.deepEqual(data.checks, ["source", "docker-build", "isolated-readiness", "public-page-and-assets"]);
  assert.match(data.archiveSha256, digestPattern);
  const archive = path.join(directory, "image.tar");
  assert.equal(await fileSha(archive, archiveFd), data.archiveSha256, "Docker archive has changed");
  return data;
}
async function main([command, ...args]) {
  if (command === "build" && (args.length === 3 || (args.length === 4 && args[3] === "--clean"))) {
    await build(args[0], args[1], args[2], args[3] === "--clean");
    return;
  }
  if (["verify", "load"].includes(command) && args.length === 2) {
    const [directory, key] = args;
    const archive = path.join(directory, "image.tar");
    const fd = fs.openSync(archive, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const stat = fs.fstatSync(fd);
      assert(stat.isFile() && (stat.mode & 0o022) === 0, "A regular, operator-controlled archive is required");
      const data = await verify(directory, key, fd);
      if (command === "load") {
        run("docker", ["image", "load"], { stdio: [fd, "inherit", "inherit"], timeout: 900_000 });
        const image = inspect(data.imageId);
        assert.equal(image.Os + "/" + image.Architecture, data.platform);
      }
      process.stdout.write(JSON.stringify(data, null, 2) + "\n");
    } finally {
      fs.closeSync(fd);
    }
    return;
  }
  throw new Error(
    "Usage: node scripts/local-release.js build BASE_SHA NEW_DIRECTORY PRIVATE_KEY [--clean]\n" +
      "       node scripts/local-release.js verify|load RELEASE_DIRECTORY TRUSTED_PUBLIC_KEY"
  );
}
if (require.main === module)
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  });

module.exports = { verify };
