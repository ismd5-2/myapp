"use strict";
const { spawn } = require("node:child_process");
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData } = require("node:worker_threads");
const { randomBytes } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const fs = require("node:fs");
const path = require("node:path");
const { privateFile } = require("./ci-admission-reconcile.cjs");
const { validateContext } = require("./ci-observer-context.cjs");
const COMMAND = "quangit-ci-observer-v1";
const MAX_LINE = 2 * 1024 * 1024;
const TIMEOUT = 180000;
const reasonPattern = /^[a-z][a-z0-9_]{0,79}$/;

class ObserverFailure extends Error {
  constructor(stage, reason, retryAt = null) {
    super(reason);
    this.stage = stage;
    this.reason = reason;
    this.retryAt = retryAt;
  }
}

function sshArguments(config, read = privateFile) {
  if (
    !config ||
    typeof config.host !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(config.host) ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535
  )
    throw new ObserverFailure("transport", "observer_ssh_config_invalid");
  const { key, knownHosts } = config;
  for (const file of [key, knownHosts]) {
    if (typeof file !== "string" || !/^\/[A-Za-z0-9_./-]+$/.test(file) || path.normalize(file) !== file)
      throw new ObserverFailure("transport", "observer_ssh_config_invalid");
    read(file, 65536);
  }
  return [
    "-F",
    "/dev/null",
    "-T",
    "-p",
    String(config.port),
    "-i",
    key,
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "IdentityAgent=none",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "GlobalKnownHostsFile=/dev/null",
    "-o",
    "UserKnownHostsFile=" + knownHosts,
    "-o",
    "HostKeyAlgorithms=ssh-ed25519",
    "-o",
    "UpdateHostKeys=no",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "ConnectTimeout=8",
    "--",
    "root@" + config.host,
    COMMAND
  ];
}

function workerSession({ port, shared, args }) {
  const signal = new Int32Array(shared);
  const ssh = spawn("/usr/bin/ssh", args, {
    stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: "/usr/bin:/bin", LANG: "C" }
  });
  let pending = null;
  let line = Buffer.alloc(0);
  let finishing = null;
  let ended = false;
  const publish = response => {
    port.postMessage(response);
    Atomics.add(signal, 0, 1);
    Atomics.notify(signal, 0);
  };
  const abort = reason => {
    if (ended) return;
    ended = true;
    publish({ ok: false, error: { stage: "transport", reason } });
    ssh.kill("SIGKILL");
    port.close();
  };
  ssh.once("error", () => abort("observer_ssh_unavailable"));
  ssh.stdin.on("error", () => {
    // The exit or a final structured broker response determines the reason.
  });
  const killTimer = setTimeout(() => abort("observer_ssh_timeout"), TIMEOUT);
  killTimer.unref();
  port.on("message", request => {
    if (ended || pending || finishing) return abort("observer_protocol_invalid");
    pending = request.op;
    ssh.stdin.write(JSON.stringify(request) + "\n");
    if (request.op === "finish") ssh.stdin.end();
  });
  ssh.stdout.on("data", chunk => {
    if (ended) return;
    if (line.length + chunk.length > MAX_LINE || !pending) return abort("observer_protocol_invalid");
    line = Buffer.concat([line, chunk]);
    const newline = line.indexOf(10);
    if (newline < 0) return;
    if (newline !== line.length - 1) return abort("observer_protocol_invalid");
    let response;
    try {
      response = JSON.parse(line.toString("utf8"));
    } catch {
      return abort("observer_protocol_invalid");
    }
    if (!response || typeof response.ok !== "boolean") return abort("observer_protocol_invalid");
    if (pending === "finish" && response.ok) finishing = response;
    else publish(response);
    pending = null;
    line = Buffer.alloc(0);
  });
  ssh.once("close", code => {
    if (ended) return;
    if (code === 0 && finishing) {
      ended = true;
      publish(finishing);
      port.close();
    } else {
      abort("observer_ssh_failed");
    }
  });
  port.on("close", () => {
    clearTimeout(killTimer);
    if (!ended) ssh.kill("SIGKILL");
  });
}

// Existing admission policy uses a synchronous read function. A transport
// worker owns the SSH process, while the caller keeps its exact-evidence fences.
function transport(args) {
  const { port1, port2 } = new MessageChannel();
  const shared = new SharedArrayBuffer(4);
  const signal = new Int32Array(shared);
  const worker = new Worker(__filename, {
    workerData: { ciObserver: true, port: port2, shared, args },
    transferList: [port2]
  });
  worker.on("error", () => {});
  const deadline = performance.now() + TIMEOUT;
  return {
    call(request) {
      port1.postMessage(request);
      for (;;) {
        const ticket = Atomics.load(signal, 0);
        const incoming = receiveMessageOnPort(port1);
        if (incoming) {
          const response = incoming.message;
          if (response.ok) return response;
          const { stage, reason, retryAt } = response.error || {};
          throw reasonPattern.test(stage || "") && reasonPattern.test(reason || "")
            ? new ObserverFailure(stage, reason, Number.isSafeInteger(retryAt) ? retryAt : null)
            : new ObserverFailure("transport", "observer_protocol_invalid");
        }
        const remainder = deadline - performance.now();
        if (remainder <= 0) throw new ObserverFailure("transport", "observer_ssh_timeout");
        Atomics.wait(signal, 0, ticket, remainder);
      }
    },
    close() {
      port1.close();
    }
  };
}

function operation(route) {
  if (route === "pulls?state=open&base=main&per_page=100") return { op: "pulls" };
  if (route === "actions/workflows/full-ci.yml/runs?event=workflow_dispatch&per_page=100") return { op: "full-runs" };
  let match = /^pulls\/([1-9]\d*)(\/files\?per_page=100)?$/.exec(route);
  if (match) return { op: match[2] ? "pull-files" : "pull", number: Number(match[1]) };
  match = /^actions\/runs\/([1-9]\d*)(?:\/attempts\/([1-9]\d*)\/jobs\?per_page=100)?$/.exec(route);
  if (match)
    return match[2]
      ? { op: "attempt-jobs", id: Number(match[1]), attempt: Number(match[2]) }
      : { op: "run", id: Number(match[1]) };
  match = /^actions\/(workflows\/ci\.yml\/)?runs\?event=pull_request&head_sha=([a-f0-9]{40})&per_page=100$/.exec(route);
  if (match) return { op: match[1] ? "fast-runs" : "exact-runs", sha: match[2] };
  match = /^actions\/workflows\/quangpro-lab-ci\.yml\/runs\?event=pull_request&branch=([^&]+)&per_page=100$/.exec(
    route
  );
  if (match) return { op: "lab-runs", branch: decodeURIComponent(match[1]) };
  match = /^contents\/(locales\/[a-zA-Z0-9_-]{1,40}\.json)\?ref=([a-f0-9]{40})$/.exec(route);
  if (match) return { op: "locale", file: match[1], sha: match[2] };
  throw new ObserverFailure("protocol", "observer_operation_denied");
}

function openSession(channel, passId = randomBytes(16).toString("hex")) {
  try {
    const { context, repository } = channel.call({ op: "open", version: 1, passId });
    if (!validateContext(context, repository, passId)) throw new ObserverFailure("context", "observer_context_invalid");
    return {
      context,
      api(route, paginate = false) {
        if (route === "") return repository;
        const { data } = channel.call(operation(route));
        if (!data || typeof data !== "object") throw new ObserverFailure("protocol", "observer_protocol_invalid");
        return paginate ? [data] : data;
      },
      finish() {
        const finished = channel.call({ op: "finish" });
        if (finished.passId !== passId || finished.configDigest !== context.configDigest)
          throw new ObserverFailure("context", "observer_context_changed");
      },
      close: channel.close
    };
  } catch (error) {
    channel.close();
    throw error;
  }
}

function trustedFile(file, limit) {
  if (fs.realpathSync(file) !== file) throw new ObserverFailure("transport", "observer_ssh_config_invalid");
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== 0 || stat.mode & 0o022)
      throw new ObserverFailure("transport", "observer_ssh_config_invalid");
    if (dir === "/") break;
  }
  return privateFile(file, limit);
}
function connect(file) {
  return openSession(transport(sshArguments(JSON.parse(trustedFile(file, 8192)), trustedFile)));
}

if (!isMainThread && workerData?.ciObserver) workerSession(workerData);
module.exports = { ObserverFailure, sshArguments, openSession, connect };
