"use strict";
// Explicit operator CLI for lab-only R2. Never reads production settings or default AWS credentials.
const fs = require("node:fs");
const path = require("node:path");
const r2 = require("./ci-lab-r2.cjs");
function check(ok, code) {
  if (!ok) throw Error(code);
}
function privateDir(p) {
  const full = path.resolve(p),
    stat = fs.lstatSync(full);
  check(
    fs.realpathSync(full) === full && stat.isDirectory() && stat.uid === process.geteuid() && !(stat.mode & 0o077),
    "ldr_private_directory_required"
  );
  return full;
}
function readPrivate(p, limit) {
  const full = path.resolve(p);
  check(fs.realpathSync(full) === full, "ldr_file_path_invalid");
  const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const s = fs.fstatSync(fd);
    check(
      s.isFile() && s.nlink === 1 && s.uid === process.geteuid() && !(s.mode & 0o077) && s.size > 0 && s.size <= limit,
      "ldr_private_file_required"
    );
    const b = Buffer.alloc(s.size + 1);
    let n = 0;
    while (n < b.length) {
      const k = fs.readSync(fd, b, n, b.length - n, null);
      if (!k) break;
      n += k;
    }
    const e = fs.fstatSync(fd);
    check(n === s.size && e.size === s.size && e.mtimeMs === s.mtimeMs, "ldr_file_changed");
    return b.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}
function jsonFile(p, limit = 16384) {
  return JSON.parse(readPrivate(p, limit).toString("utf8"));
}
function config(p, purpose) {
  const c = jsonFile(p);
  const fields = ["schema", "accountId", "bucket", "purpose", "approved", "accessKeyId", "secretAccessKey"];
  check(
    c &&
      Object.keys(c).length === fields.length &&
      fields.every(k => Object.hasOwn(c, k)) &&
      c.schema === 1 &&
      c.purpose === purpose,
    "ldr_config_invalid"
  );
  return c;
}
function writeNew(p, b) {
  const fd = fs.openSync(p, "wx", 0o600);
  try {
    fs.writeFileSync(fd, b);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
async function main(args) {
  const [cmd, idFile, ...rest] = args;
  const counts = { stage: 4, "fetch-staged": 3, "fetch-complete": 4, "publish-complete": 5 };
  check(
    Object.hasOwn(counts, cmd) && rest.length === counts[cmd] && rest.at(-1) === "--apply",
    "ldr_explicit_apply_required"
  );
  const id = jsonFile(idFile);
  r2.identity(id);
  let clients;
  try {
    if (cmd === "stage" || cmd === "publish-complete") {
      clients = r2.buildPair(config(rest[0], "upload"), config(rest[1], "restore"));
      if (cmd === "stage") {
        const dir = privateDir(rest[2]);
        return await r2.stageUpload({
          ...clients,
          id,
          cipher: readPrivate(path.join(dir, "backup.age"), r2.MAX),
          localReceipt: readPrivate(path.join(dir, "receipt.json"), 16384)
        });
      }
      return await r2.publishComplete({
        ...clients,
        id,
        signedProof: readPrivate(rest[2], 16384),
        publicKey: readPrivate(rest[3], 1024).toString("ascii").trim()
      });
    }
    clients = { reader: r2.buildR2(config(rest[0], "restore")) };
    const dir = privateDir(rest[1]);
    check(fs.readdirSync(dir).length === 0, "ldr_destination_not_empty");
    const result =
      cmd === "fetch-complete"
        ? await r2.fetchComplete({ ...clients, id, publicKey: readPrivate(rest[2], 1024).toString("ascii").trim() })
        : await r2.fetchStaged({ ...clients, id });
    writeNew(path.join(dir, "backup.age"), result.cipher);
    writeNew(path.join(dir, "receipt.json"), result.localReceipt);
    return {
      status: result.status,
      repositoryId: require("./ci-repository.cjs").repositoryContext().repositoryId,
      backupId: id.backupId,
      sourceSha: id.sourceSha,
      cipherSha256: id.sha256,
      bytes: result.cipher.length,
      readinessAuthorized: false,
      ...(result.point ? { point: result.point } : {})
    };
  } finally {
    clients?.writer?.close();
    clients?.reader?.close();
  }
}
module.exports = { main, readPrivate, privateDir, config };
if (require.main === module) {
  process.umask(0o077);
  main(process.argv.slice(2))
    .then(result => console.log(JSON.stringify(result)))
    .catch(e => {
      console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_operator_command_failed");
      process.exitCode = 2;
    });
}
