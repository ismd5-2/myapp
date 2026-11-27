"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The caller already verified the private directory. Keep the inode in place
// so concurrent callers always lock the same file.
function acquireLock(root, legacyName) {
  const legacy = path.join(root, legacyName);
  if (fs.lstatSync(legacy, { throwIfNoEntry: false })) throw Error("ldr_observer_legacy_lock");
  const file = legacy + ".flock";
  const { O_RDWR, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(file, O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
  try {
    const stat = fs.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.geteuid() ||
      stat.nlink !== 1 ||
      stat.size !== 0 ||
      (stat.mode & 0o7777) !== 0o600
    )
      throw Error("ldr_observer_lock_invalid");
    // Linux flock is attached to the open file description. Fd 3 in the
    // helper shares it with fd in this process, which stays open for the work.
    const result = spawnSync("/usr/bin/flock", ["-n", "-E", "75", "3"], {
      stdio: ["ignore", "ignore", "ignore", fd],
      env: {},
      timeout: 1000
    });
    if (result.status === 75) throw Error("ldr_observer_lock_busy");
    if (result.status !== 0) throw Error("ldr_observer_lock_unavailable");
    const current = fs.lstatSync(file);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1)
      throw Error("ldr_observer_lock_invalid");
    if (fs.lstatSync(legacy, { throwIfNoEntry: false })) throw Error("ldr_observer_legacy_lock");
    return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

module.exports = { acquireLock };
