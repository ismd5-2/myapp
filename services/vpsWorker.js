"use strict";
const crypto = require("node:crypto"),
  fs = require("node:fs/promises");
const Cluster = require("../models/VpsCluster"),
  Node = require("../models/VpsNode"),
  Operation = require("../models/VpsOperation");
const cipher = require("./secretCrypto"),
  ssh = require("./vpsSsh"),
  policy = require("./vpsPlan"),
  fleet = require("./vpsFleet");
const workerId = crypto.randomUUID();
const LEASE_MS = 120000;
const error = code => Object.assign(new Error(code), { code });
function readSecret(value) {
  return JSON.parse(cipher.decrypt(value));
}
async function primaryConnection() {
  // Cho phép deployment chạy web tier KHÔNG giữ private key hạ tầng:
  // đặt UPDATE_SSH_ENABLED=false và chỉ worker (profile ops) được mount key.
  if (String(process.env.UPDATE_SSH_ENABLED || "true").toLowerCase() === "false") throw error("host_agent_disabled");
  return {
    address: process.env.UPDATE_SSH_HOST || "host.docker.internal",
    port: Number(process.env.UPDATE_SSH_PORT || 22),
    username: process.env.UPDATE_SSH_USER || "root",
    fingerprint: process.env.UPDATE_SSH_FINGERPRINT,
    privateKey: await fs.readFile(process.env.UPDATE_SSH_PRIVATE_KEY || "/run/secrets/system_update_key", "utf8")
  };
}
async function primary(action, input = {}, options = {}) {
  const c = await primaryConnection(),
    client = await ssh.connect(c, options);
  try {
    return await ssh.execute(client, "vps-primary " + action, JSON.stringify(input), {
      timeoutMs: action === "prepare" ? 1200000 : 180000,
      ...options
    });
  } finally {
    client.end();
  }
}
function keypair() {
  return ssh.keypair();
}
function networkKeys(connection) {
  return {
    ...connection,
    forward: connection.forward || keypair(),
    http: connection.http || keypair(),
    receipt: connection.receipt || keypair()
  };
}
function runtimeEnvironment(profile, node, release) {
  const env = { ...profile.environmentValues };
  const mongo = new URL(env.MONGO_URI);
  if (mongo.protocol !== "mongodb:" || env.REDIS_URL?.startsWith("rediss:")) throw error("shared_tls_profile_required");
  mongo.hostname = "127.0.0.1";
  mongo.port = String(profile.ports.mongo);
  mongo.searchParams.delete("replicaSet");
  mongo.searchParams.set("directConnection", "true");
  const redis = new URL(env.REDIS_URL);
  redis.hostname = "127.0.0.1";
  redis.port = String(profile.ports.redis);
  Object.assign(env, {
    MONGO_URI: mongo.href,
    REDIS_URL: redis.href,
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: "39080",
    RELEASE_SHA: release.sha,
    STORAGE_SHARED_LOCAL: "true",
    CUSTOM_ASSETS_SHARED: "true",
    ADDON_SHARED_STORAGE: "true",
    REALTIME_DRIVER: "redis",
    CLUSTER_EXPECTED_NODES: String(Math.max(2, 1 + Object.keys(profile.nodes || {}).length)),
    CLUSTER_NODE_LABEL: node.label,
    VPS_NODE_ID: String(node._id),
    VPS_FLEET_PRIMARY: "false",
    TRUST_PROXY: "1"
  });
  for (const key of Object.keys(env)) if (key.startsWith("UPDATE_SSH_")) delete env[key];
  return env;
}
async function claim() {
  const configuration = await fleet.cluster();
  await fleet.recoverIntents();
  const now = new Date(),
    lock = await Cluster.findOneAndUpdate(
      { _id: "fleet", $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null }] },
      {
        $set: { leaseOwner: workerId, leaseUntil: new Date(Date.now() + LEASE_MS), lastWorkerAt: now },
        $inc: { fence: 1 }
      },
      { returnDocument: "after" }
    ).lean();
  if (!lock) return null;
  const occupied = await Operation.distinct("node", { node: { $ne: null }, state: { $in: ["queued", "running"] } });
  const job = await Operation.findOneAndUpdate(
    {
      ...(!configuration.autoUpdate
        ? {
            $nor: [
              { action: "rollout", actor: null },
              { action: "rebuild", actor: null, "input.rollout": { $exists: true } }
            ]
          }
        : {}),
      $or: [
        { state: "queued", $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: null }] },
        { state: "running", leaseUntil: { $lte: now } },
        {
          state: { $in: ["blocked", "cleanup_pending"] },
          node: { $nin: occupied },
          nextAttemptAt: { $lte: now, $ne: null }
        }
      ]
    },
    {
      $set: { state: "running", workerId, nextAttemptAt: null, leaseUntil: new Date(Date.now() + LEASE_MS) },
      $inc: { attempt: 1 }
    },
    { returnDocument: "after", sort: { _id: 1 } }
  )
    .lean()
    .catch(cause => {
      // A new API operation may acquire the unique node slot after our snapshot.
      if (cause.code === 11000) return null;
      throw cause;
    });
  if (!job) {
    await Cluster.updateOne({ _id: "fleet", leaseOwner: workerId }, { $set: { leaseOwner: "", leaseUntil: null } });
    return null;
  }
  return { job, fence: lock.fence };
}
async function runClaim({ job, fence }) {
  const controller = new AbortController(),
    signal = controller.signal,
    id = String(job._id);
  let renewing = false,
    lost = false;
  const input = { operation: id, fence };
  const root = (action, body = {}) => primary(action, { ...input, ...body }, { signal });
  const guard = async () => {
    if (lost || signal.aborted) throw error("worker_lease_lost");
    const row = await Operation.findById(id).select("cancelRequested workerId leaseUntil").lean();
    if (row?.workerId !== workerId || new Date(row.leaseUntil) <= new Date()) {
      lost = true;
      controller.abort();
      throw error("worker_lease_lost");
    }
    if (row.cancelRequested) {
      if (["cleanup", "revoke"].includes(job.currentStep)) throw error("cannot_cancel_irreversible_step");
      throw error("cancel_requested");
    }
  };
  const timer = setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try {
      const leaseUntil = new Date(Date.now() + LEASE_MS),
        a = await Cluster.updateOne(
          { _id: "fleet", leaseOwner: workerId, fence, leaseUntil: { $gt: new Date() } },
          { $set: { leaseUntil, lastWorkerAt: new Date() } }
        ),
        b = await Operation.updateOne(
          { _id: id, workerId, state: "running", leaseUntil: { $gt: new Date() } },
          { $set: { leaseUntil } }
        );
      if (!a.matchedCount || !b.matchedCount) throw error("worker_lease_lost");
      await root("lease-touch");
    } catch {
      lost = true;
      controller.abort();
    } finally {
      renewing = false;
    }
  }, 20000);
  timer.unref();
  let node = null,
    connection = null,
    managed = null,
    profile = null,
    release = null,
    oldTransport = null,
    oldMachine = null;
  const event = (code, data = {}, level = "info") => fleet.append(id, job.currentStep, code, data, level);
  async function saveNode(fields) {
    const result = await Node.updateOne(
      { _id: node._id, revision: node.revision, activeRegistration: true },
      { $set: fields }
    );
    if (!result.matchedCount) throw error("node_revision_changed");
    Object.assign(node, fields);
  }
  async function loadNode() {
    if (!job.node) return;
    node = await Node.findById(job.node).select("+connectionEncrypted +desiredEncrypted").lean();
    if (!node || !node.activeRegistration) throw error("node_not_registered");
    if (job.input.revision !== undefined && node.revision !== job.input.revision) throw error("node_revision_changed");
    connection = networkKeys(readSecret(node.connectionEncrypted));
    connection.forwardId ||= String(node._id);
    managed = connection.managed;
    if (!ssh.validPrivateKey(managed?.privateKey)) {
      if (
        !["add", "rebuild", "resume"].includes(job.action) ||
        !node.bootstrapExpiresAt ||
        new Date(node.bootstrapExpiresAt) <= new Date()
      )
        throw error("managed_credential_invalid");
      const keys = ssh.keypair();
      managed.privateKey = keys.privateKey;
      node.publicKey = keys.publicKey;
      await saveNode({ publicKey: keys.publicKey, connectionEncrypted: cipher.encrypt(JSON.stringify(connection)) });
    }
    oldTransport = connection.retired?.connection || connection.previous?.managed || null;
    oldMachine = connection.retired?.machineId || connection.previous?.machineId || null;
    await reconcileUnprovisionedPrevious();
  }
  async function reconcileUnprovisionedPrevious() {
    const previous = connection.previous;
    if (!previous || connection.retired || !oldMachine || oldMachine === connection.networkMachine) return;
    // Legacy registrations persist machine identity before OS validation. Only
    // a first-attempt, explicit pre-mutation rejection proves no installation;
    // timeouts, partial installs and unknown history still require cleanup.
    const first = await Operation.findOne({ node: node._id, action: "add" }).sort({ _id: 1 }).lean();
    if (
      !first ||
      first.attempt !== 1 ||
      first.currentStep !== "bootstrap" ||
      !["unsupported_os", "unsupported_architecture"].includes(first.error?.code) ||
      !first.steps.some(x => x.id === "bootstrap" && x.state === "failed" && x.code === first.error.code) ||
      first.input?.revision + 1 !== node.revision ||
      first.steps.some(
        x => ["network", "artifact", "configure", "deploy", "verify", "join"].includes(x.id) && x.state !== "pending"
      ) ||
      (await Operation.exists({
        node: node._id,
        _id: { $ne: first._id },
        action: { $in: ["add", "rebuild", "resume"] },
        "input.revision": first.input.revision,
        steps: { $elemMatch: { id: "bootstrap", state: { $ne: "pending" } } }
      }))
    )
      return;
    previous.unprovisioned = { operation: String(first._id), code: first.error.code };
    oldTransport = null;
  }
  const call = (action, body = {}, options = {}) =>
    ssh.call(managed, action, { ...input, ...body }, { signal, timeoutMs: 180000, ...options });
  async function primaryProfile() {
    profile = await root("prepare");
    release = job.input.release || profile.release;
    await Cluster.updateOne(
      { _id: "fleet", leaseOwner: workerId, fence },
      {
        $set: {
          state: profile.state === "active" ? "active" : "preparing",
          profileEncrypted: cipher.encrypt(JSON.stringify(profile)),
          profile: {
            id: profile.id,
            environment: profile.environment,
            address: profile.address,
            machineId: profile.machineId,
            preparedAt: profile.preparedAt
          },
          desiredRelease: release
        }
      }
    );
  }
  async function ensureManaged() {
    const desired = node.desiredEncrypted ? readSecret(node.desiredEncrypted) : null;
    if (desired) {
      connection.previous = connection.previous || {
        managed,
        machineId: node.machineId,
        forward: connection.forward,
        forwardId: connection.forwardId
      };
      oldTransport = connection.previous.managed;
      oldMachine = connection.previous.machineId;
      managed = { ...managed, address: desired.address, port: desired.port, fingerprint: desired.fingerprint };
    }
    await saveNode({ connectionEncrypted: cipher.encrypt(JSON.stringify(connection)) });
    let observed;
    try {
      observed = await call("inspect");
    } catch (cause) {
      if (cause.code === "host_identity_changed") throw cause;
      const bootstrap = desired || connection.bootstrap;
      if (!bootstrap || !node.bootstrapExpiresAt || new Date(node.bootstrapExpiresAt) < new Date()) {
        if (["ssh_unreachable", "ssh_transport_lost", "ssh_command_timeout"].includes(cause.code)) throw cause;
        throw error("bootstrap_credential_expired");
      }
      const machine = await ssh.bootstrapIdentity(bootstrap, { signal });
      if (machine === profile.machineId) throw error("cannot_enroll_control_node");
      if (!desired && node.machineId && machine !== node.machineId) throw error("host_identity_changed");
      if (
        await Node.exists({
          _id: { $ne: node._id },
          activeRegistration: true,
          $or: [{ machineId: machine }, { "observed.identity.machineId": machine }]
        })
      )
        throw error("host_already_enrolled");
      // Persist identity before the first host mutation, including a failed install.
      await saveNode({ machineId: node.machineId || machine });
      const result = await ssh.bootstrap(
        bootstrap,
        {
          nodeId: String(node._id),
          publicKey: node.publicKey,
          expectedMachineId: machine
        },
        {
          signal,
          onRecord: record =>
            event("installing", {
              component: String(record.component || record.event),
              message: policy.redact(record.message || "")
            }).catch(() => {})
        }
      );
      if (result.machineId === profile.machineId) throw error("cannot_enroll_control_node");
      observed = await call("inspect");
    }
    if (observed.machineId === profile.machineId) throw error("cannot_enroll_control_node");
    if (!desired && node.machineId && node.machineId !== observed.machineId) throw error("host_identity_changed");
    if (node.environment !== profile.environment) throw error("cluster_environment_mismatch");
    if (await Node.exists({ _id: { $ne: node._id }, machineId: observed.machineId, activeRegistration: true }))
      throw error("host_already_enrolled");
    await call("receipt-key", { publicKey: connection.receipt.publicKey });
    if (node.machineId && observed.machineId !== node.machineId && connection.forwardMachine !== observed.machineId) {
      connection.forward = keypair();
      connection.forwardId = crypto.randomBytes(12).toString("hex");
    }
    connection.forwardMachine = observed.machineId;
    connection.managed = managed;
    connection.networkMachine = observed.machineId;
    await reconcileUnprovisionedPrevious();
    delete connection.bootstrap;
    await saveNode({
      connectionEncrypted: cipher.encrypt(JSON.stringify(connection)),
      bootstrapExpiresAt: null,
      machineId: node.machineId || observed.machineId,
      ...(desired ? { desiredEncrypted: cipher.encrypt(JSON.stringify(policy.connection(desired))) } : {}),
      state: ["rebuild", "resume"].includes(job.action) ? "rebuilding" : "provisioning",
      observed: { ...node.observed, identity: observed },
      lastSeenAt: new Date()
    });
    return observed;
  }
  async function network() {
    const observed = await call("inspect");
    const prepared = await root("peer", {
      nodeId: String(node._id),
      address: managed.address,
      sshPort: managed.port,
      hostPublicKey: observed.hostPublicKey,
      httpPort: 39080,
      forwardPublicKey: connection.forward.publicKey,
      forwardId: connection.forwardId,
      httpPrivateKey: connection.http.privateKey,

      sha: release.sha,
      role: node.role,
      prepareOnly: true
    });
    await call("network", {
      primary: {
        address: profile.address,
        port: profile.sshPort,
        forwardUser: prepared.forwardUser,
        hostPublicKey: profile.hostPublicKey
      },
      forwardPrivateKey: connection.forward.privateKey,
      httpPublicKey: connection.http.publicKey,
      httpPort: 39080,
      ports: prepared.ports,
      resources: prepared.resources
    });
  }
  async function retainNetworkDiagnostics(info) {
    if (!info.network) return;
    const detail = policy.redact(JSON.stringify(info.network));
    // The journal intentionally accepts bounded primitive fields only.
    await event("network_diagnostics", { detail });
    await saveNode({
      observed: { ...node.observed, networkDiagnostics: { detail, checkedAt: new Date().toISOString() } },
      lastSeenAt: new Date()
    });
  }
  async function artifact() {
    if (job.action === "remove") {
      const info = await call("inspect");
      if (info.helperCapabilities?.includes("empty-storage-cleanup-v1")) {
        await retainNetworkDiagnostics(info);
        return;
      }
    }
    // Unpinned retries use the current approved image, including its managed helper.
    if (!profile || !job.input.release) await primaryProfile();
    if (!managed) throw error("managed_connection_required");
    const artifactRelease = job.action === "remove" ? await root("helper-artifact", { sha: release.sha }) : release;
    if (job.action === "remove")
      await event("helper_artifact", { sha: artifactRelease.sha, sizeBytes: artifactRelease.sizeBytes });
    let matched = false;
    try {
      const info = await call("artifact", {
        sha: artifactRelease.sha,
        layers: artifactRelease.layers,
        configDigest: artifactRelease.configDigest
      });
      matched = info.sha === artifactRelease.sha;
    } catch {}
    if (!matched) {
      await call("capacity", {
        sizeBytes: artifactRelease.sizeBytes,
        sha: artifactRelease.sha,
        layers: artifactRelease.layers,
        configDigest: artifactRelease.configDigest
      });
      let last = 0;
      const source = await primaryConnection();
      await ssh.transfer(source, managed, {
        sourceCommand: "vps-primary image-export",
        targetCommand: ssh.fleetCommand(managed, "image-load " + id + " " + fence),
        sourceInput: {
          ...input,
          sha: artifactRelease.sha,
          image: artifactRelease.image,
          layers: artifactRelease.layers,
          configDigest: artifactRelease.configDigest,
          helperOnly: artifactRelease.helperOnly === true
        },
        signal,
        onBytes: bytes => {
          const now = Date.now();
          if (now - last > 2000) {
            last = now;
            // Docker image Size excludes the docker-save archive overhead.
            // Keep the real stream count; imageSizeBytes is not a transfer total.
            event("artifact_bytes", { bytes, imageSizeBytes: artifactRelease.sizeBytes || 0 }).catch(() => {});
          }
        }
      });
      await call("artifact", {
        sha: artifactRelease.sha,
        layers: artifactRelease.layers,
        configDigest: artifactRelease.configDigest
      });
    }
    const helperInput = {
      sha: artifactRelease.sha,
      layers: artifactRelease.layers,
      configDigest: artifactRelease.configDigest
    };
    // The installed legacy helper may know only its old companion-file list.
    // Let the freshly installed helper converge its own complete manifest.
    await call("helper-update", helperInput);
    await call("helper-update", helperInput);
    if (job.action === "remove") {
      const info = await call("inspect");
      await retainNetworkDiagnostics(info);
    }
    if (job.action !== "remove") await saveNode({ desiredRelease: release });
  }
  async function drain() {
    await root("membership", { nodeId: String(node._id), membership: "drain" });
    await ssh.call(
      oldTransport && !connection.retired && oldMachine !== connection.networkMachine ? oldTransport : managed,
      "drain",
      input,
      {
        signal,
        timeoutMs: 135000
      }
    );
    await saveNode({ state: "draining", maintenance: job.action === "drain" });
  }
  async function configure() {
    await call("configure", {
      environment: runtimeEnvironment(profile, node, release),
      port: 39080,
      role: node.role,

      memoryBytes: 402653184,
      cpus: 0.75
    });
  }
  async function sharedProof(expectedSha) {
    const primaryProof = await root("probe", { action: "create" });
    let proof;
    try {
      proof = await call("verify", { sha: expectedSha, storageNonce: primaryProof.storageNonce });
      if (
        !proof.sharedStateVerified ||
        JSON.stringify(proof.dependencies) !== JSON.stringify(primaryProof.dependencies)
      )
        throw error("shared_state_not_verified");
      await root("probe", { action: "verify", storageNonce: proof.storageNonce });
    } finally {
      await root("probe", { action: "clear" }).catch(() => {});
    }
    return proof;
  }
  async function verify() {
    // Cold addon validation over shared NFS can exceed five minutes.
    // Keep the wait bounded while the lease renewer and cancellation guard run.
    const deadline = Date.now() + 600000;
    let info;
    do {
      await guard();
      info = await call("inspect");
      if (info.ready?.state === "available" && info.release?.sha === release.sha) break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    } while (Date.now() < deadline);
    if (info.ready?.state !== "available" || info.release?.sha !== release.sha) throw error("node_readiness_failed");
    const proof = await sharedProof(release.sha);
    // The install is only complete when the private tunnel serves every
    // backend: a ready container with a dead Mongo, Redis or storage link
    // must not reach the join step.
    const finalInfo = await call("inspect");
    if (!policy.tunnelReady(finalInfo.network?.listeners)) throw error("network_tunnel_not_ready");
    await saveNode({ observed: { ...node.observed, release: info.release, checks: proof }, lastSeenAt: new Date() });
  }
  async function join() {
    if (connection.retired && node.state === "active" && node.observed?.release?.sha === release.sha)
      return cleanupPrevious();
    const info = await call("inspect");
    if (info.ready?.state !== "available" || info.release?.sha !== release.sha) throw error("node_readiness_failed");
    const result = await root("membership", {
      nodeId: String(node._id),
      membership: "join",
      sha: release.sha,
      privateReadiness: info.release.privateReadiness === true
    });
    const fields = {
      state: "active",
      maintenance: false,
      lastError: "",
      machineId: connection.networkMachine || node.machineId,
      lastSeenAt: new Date(),
      desiredEncrypted: "",
      address: managed.address,
      port: managed.port,
      username: managed.username,
      fingerprint: managed.fingerprint
    };
    await saveNode(fields);
    await call("confirm");
    await Cluster.updateOne(
      { _id: "fleet", leaseOwner: workerId, fence },
      { $set: { state: "active", observedRelease: release, lastError: "" } }
    );
    return cleanupPrevious(result.routing);
  }
  async function cleanupPrevious(routing) {
    let ackTransport = null;
    if (connection.previous?.unprovisioned && !oldTransport)
      await event("previous_host_not_provisioned", connection.previous.unprovisioned);
    if (oldTransport && oldMachine && oldMachine !== connection.networkMachine) {
      const previous = connection.retired || connection.previous;
      const forwardId = previous.forwardId || String(node._id);
      let cleaned = false;
      try {
        try {
          await root("cleanup-access", {
            nodeId: String(node._id),
            forwardId,
            forwardPublicKey: previous.forward?.publicKey || connection.forward.publicKey,
            retired: true
          });
          await ssh.call(oldTransport, "cleanup-network", input, { signal, timeoutMs: 180000 });
          await ssh.call(
            oldTransport,
            "cleanup",
            { ...input, machineId: oldMachine, routingRemoved: true, sharedDataVerified: true },
            { signal, timeoutMs: 180000 }
          );
          await ssh.call(oldTransport, "revoke", input, { signal });
        } catch (cause) {
          let proof;
          try {
            proof = await ssh.call({ ...oldTransport, privateKey: connection.receipt.privateKey }, "receipt", input, {
              signal
            });
          } catch {
            throw cause;
          }
          if (!proof.removed || proof.nodeId !== String(node._id) || proof.machineId !== oldMachine) throw cause;
        }
        await root("revoke-retired", { nodeId: String(node._id), forwardId, forget: true });
        cleaned = true;
        ackTransport = { ...oldTransport, privateKey: connection.receipt.privateKey };
      } catch (e) {
        connection.retired = { connection: oldTransport, machineId: oldMachine, forward: previous.forward, forwardId };
        await saveNode({ connectionEncrypted: cipher.encrypt(JSON.stringify(connection)) });
        throw Object.assign(error("previous_host_cleanup_pending"), { causeCode: e.code });
      } finally {
        if (!cleaned)
          await root("revoke-retired", { nodeId: String(node._id), forwardId, forget: false }).catch(() => {});
      }
    }
    delete connection.previous;
    delete connection.retired;
    await saveNode({ connectionEncrypted: cipher.encrypt(JSON.stringify(connection)) });
    if (ackTransport) await ssh.call(ackTransport, "receipt-ack", input, { signal }).catch(() => {});
    return { active: true, nodeId: String(node._id), routing };
  }
  async function removeSteps(step) {
    if (step === "artifact") return artifact();
    if (step === "preflight") {
      profile = await root("prepare");
      release = profile.release;
      await saveNode({ state: "draining" });
      return;
    }
    if (step === "drain") {
      const access = await root("cleanup-access", {
        nodeId: String(node._id),
        forwardId: connection.forwardId,
        forwardPublicKey: connection.forward.publicKey,
        beforeDrain: true
      });
      if (access.storageOnly) await call("cleanup-network");
      await drain();
      return;
    }
    if (step === "leave") {
      await root("membership", { nodeId: String(node._id), membership: "leave" });
      return;
    }
    if (step === "data") {
      // Failure handling revokes established data tunnels. A retry may resume
      // here after drain has completed, so restore only NFS before checking data.
      const access = await root("cleanup-access", {
        nodeId: String(node._id),
        forwardId: connection.forwardId,
        forwardPublicKey: connection.forward.publicKey,
        beforeDrain: true
      });
      if (access.storageOnly) await call("cleanup-network");
      const info = await call("inspect");
      if (info.machineId !== (connection.networkMachine || node.machineId)) throw error("host_identity_changed");
      const proof = await call("storage-proof");
      if (!proof.sharedDataOnly) throw error("unique_data_requires_backup");
      return;
    }
    if (step === "cleanup") {
      await root("cleanup-access", {
        nodeId: String(node._id),
        forwardId: connection.forwardId,
        forwardPublicKey: connection.forward.publicKey
      });
      await call("cleanup-network");
      await call("cleanup", {
        machineId: connection.networkMachine || node.machineId,
        routingRemoved: true,
        sharedDataVerified: true
      });
      if (connection.previous || connection.retired) await cleanupPrevious();
      return;
    }
    if (step === "revoke") {
      await root("revoke", { nodeId: String(node._id) });
      try {
        await call("revoke");
      } catch (e) {
        let receipt;
        try {
          receipt = await ssh.call({ ...managed, privateKey: connection.receipt.privateKey }, "receipt", input, {
            signal
          });
        } catch {
          throw e;
        }
        if (
          !receipt.removed ||
          receipt.nodeId !== String(node._id) ||
          receipt.machineId !== (connection.networkMachine || node.machineId)
        )
          throw e;
      }
      await ssh
        .call({ ...managed, privateKey: connection.receipt.privateKey }, "receipt-ack", input, { signal })
        .catch(() => {});
      await Node.updateOne(
        { _id: node._id },
        {
          $set: {
            state: "removed",
            activeRegistration: false,
            connectionEncrypted: "",
            desiredEncrypted: "",
            bootstrapExpiresAt: null,
            removedAt: new Date(),
            lastError: ""
          }
        }
      );
      return;
    }
  }
  async function runStep(step) {
    if (job.action === "remove") return removeSteps(step);
    if (job.action === "inspect") {
      if (step === "connection" || step === "inventory") {
        const info = await call("inspect", step === "inventory" ? { dockerView: true } : {});
        const extra = step === "inventory" ? { dockerView: require("./dockerFleetView").parsePeer(info, node) } : {};
        delete info.dockerView;
        await saveNode({ ...extra, observed: { ...node.observed, identity: info }, lastSeenAt: new Date() });
        return;
      }
      if (step === "dependencies") {
        const sha = node.observed?.identity?.release?.sha;
        if (!policy.sha(sha)) {
          await event("dependencies_not_configured");
          return { state: "not_configured" };
        }
        await sharedProof(sha);
        return { state: "verified" };
      }
      if (step === "routing") return root("status");
    }
    if (step === "preflight") {
      await primaryProfile();
      if (node && node.environment !== profile.environment) throw error("cluster_environment_mismatch");
      return;
    }
    if (step === "cluster") return primaryProfile();
    if (step === "bootstrap") return ensureManaged();
    if (step === "network") return network();
    if (step === "artifact") return artifact();
    if (step === "drain") return drain();
    if (step === "configure") return configure();
    if (step === "deploy") return call("deploy");
    if (step === "verify") return verify();
    if (step === "join") return join();
    throw error("step_not_implemented");
  }
  try {
    await root("lease-touch");
    await loadNode();
    if (job.action === "remove" && !node.machineId) {
      // No bootstrap mutation can precede its durable machine identity. A cancelled
      // registration can therefore be removed without creating primary infrastructure.
      await Node.updateOne(
        { _id: node._id, revision: node.revision, machineId: "" },
        {
          $set: {
            state: "removed",
            activeRegistration: false,
            connectionEncrypted: "",
            desiredEncrypted: "",
            bootstrapExpiresAt: null,
            removedAt: new Date(),
            lastError: ""
          }
        }
      );
      for (const step of job.steps) step.state = "done";
    }
    if (!job.startedAt) {
      job.startedAt = new Date();
      await Operation.updateOne({ _id: id, workerId }, { $set: { startedAt: job.startedAt } });
    }
    if (job.action === "rollout") return await rollout(job, { root, guard, event, input, signal });
    // Every retry reconciles identity and root receipts before continuing its first incomplete step.
    const config = await Cluster.findById("fleet").select("+profileEncrypted").lean();
    if (config?.profileEncrypted) {
      profile = readSecret(config.profileEncrypted);
      release = job.input.release || node?.desiredRelease || profile.release;
      if (node?.desiredEncrypted && connection.previous) {
        const desired = readSecret(node.desiredEncrypted);
        managed = {
          ...connection.managed,
          address: desired.address,
          port: desired.port,
          fingerprint: desired.fingerprint
        };
      }
    }
    if (job.action === "rebuild" && job.result?.rolledBack) {
      for (const step of job.steps)
        if (["artifact", "drain", "configure", "deploy", "verify", "join"].includes(step.id)) step.state = "pending";
      job.result = null;
      await Operation.updateOne({ _id: id, workerId }, { $set: { steps: job.steps, result: null } });
    }
    job.steps = policy.executionSteps(job.action, job.steps);
    for (const step of job.steps) {
      await guard();
      if (step.state === "done") continue;
      job.currentStep = step.id;
      step.state = "running";
      step.startedAt = new Date();
      delete step.finishedAt;
      delete step.durationMs;
      delete step.code;
      await Operation.updateOne(
        { _id: id, workerId, state: "running" },
        { $set: { currentStep: step.id, steps: job.steps, progress: policy.progress(job.steps) } }
      );
      await event("step_started");
      const result = await runStep(step.id);
      await guard();
      if (job.action === "inspect" && step.id === "dependencies") step.measurement = result;
      step.state = "done";
      step.finishedAt = new Date();
      step.durationMs = step.finishedAt - new Date(step.startedAt);
      await Operation.updateOne(
        { _id: id, workerId, state: "running" },
        {
          $set: {
            steps: job.steps,
            progress: policy.progress(job.steps),
            ...(step.id === "join" ? { result: { nodeId: String(node._id), active: true } } : {})
          }
        }
      );
      await event("step_completed", { durationMs: step.durationMs });
    }
    await Operation.updateOne(
      { _id: id, workerId, state: "running" },
      {
        $set: {
          state: "succeeded",
          error: null,
          nextAttemptAt: null,
          progress: 100,
          finishedAt: new Date(),
          expiresAt: new Date(Date.now() + 30 * 86400000),
          leaseUntil: null
        }
      }
    );
    await event("operation_completed");
  } catch (e) {
    const code = /^[a-z0-9_]{3,100}$/.test(e.code || e.message || "") ? e.code || e.message : "operation_failed";
    const superseded = code === "node_revision_changed" || code === "node_not_registered",
      cleanup = !superseded && (job.action === "remove" || code === "previous_host_cleanup_pending"),
      cancelled = superseded || code === "cancel_requested";
    if (!lost) {
      let rollback = null;
      if (
        !superseded &&
        node &&
        connection?.previous &&
        connection.networkMachine &&
        oldMachine !== connection.networkMachine &&
        job.action !== "remove" &&
        code !== "previous_host_cleanup_pending"
      ) {
        await root("suspend-candidate", { nodeId: String(node._id) }).catch(() => {});
        for (const step of job.steps)
          if (["network", "drain", "configure", "deploy", "verify", "join"].includes(step.id)) step.state = "pending";
      }
      if (
        !cleanup &&
        !cancelled &&
        job.action === "rebuild" &&
        (!oldTransport || oldMachine === connection.networkMachine) &&
        ["deploy", "verify", "join"].includes(job.currentStep)
      ) {
        for (const step of job.steps)
          if (["artifact", "drain", "configure", "deploy", "verify", "join"].includes(step.id)) step.state = "pending";
        try {
          const restored = await call("rollback", {}, { timeoutMs: 180000 });
          await sharedProof(restored.release.sha);
          await root("membership", {
            nodeId: String(node._id),
            membership: "join",
            sha: restored.release.sha,
            privateReadiness: restored.release.privateReadiness === true
          });
          await saveNode({
            state: "active",
            observed: { ...node.observed, release: restored.release },
            lastError: code
          });
          rollback = restored;
        } catch (rollbackError) {
          await event("rollback_blocked", { code: rollbackError.code || "rollback_failed" }, "error");
        }
      }
      const transient = [
        "ssh_unreachable",
        "ssh_transport_lost",
        "ssh_command_timeout",
        "host_operation_busy",
        "cleanup_storage_tunnel_not_ready",
        "primary_deployment_in_progress",
        "fleet_operation_in_progress"
      ].includes(code === "previous_host_cleanup_pending" ? e.causeCode : code);
      const state = cancelled ? "cancelled" : cleanup ? "cleanup_pending" : "blocked";
      const step = job.steps.find(x => x.id === job.currentStep);
      if (step) {
        step.state = "failed";
        step.code = code;
      }
      await Operation.updateOne(
        { _id: id, workerId, state: "running" },
        {
          $set: {
            state,
            error: {
              code,
              causeCode: e.causeCode,
              step: job.currentStep,
              manualAction: superseded ? "none" : manualAction(code),
              retryable: !superseded
            },
            steps: job.steps,
            finishedAt: new Date(),
            leaseUntil: null,
            nextAttemptAt: transient
              ? new Date(Date.now() + Math.min(900000, 30000 * Math.pow(2, Math.min(job.attempt || 0, 5))))
              : null,
            result: rollback ? { rolledBack: true, release: rollback.release } : job.result
          }
        }
      );
      if (!superseded && job.action !== "inspect" && node && node.state !== "active")
        await Node.updateOne(
          { _id: node._id, revision: node.revision, activeRegistration: true },
          { $set: { state: cleanup ? "cleanup_pending" : "blocked", lastError: code } }
        );
      if (!superseded && job.action === "remove") {
        await root("membership", { nodeId: String(node._id), membership: "leave" }).catch(() => {});
        await root("suspend", { nodeId: String(node._id) }).catch(() => {});
      }
      await event(
        code,
        {
          detail: policy.redact(e.detail || e.message || ""),
          causeCode: e.causeCode,
          errorType: String(e.name || "Error").slice(0, 80)
        },
        "error"
      );
    }
  } finally {
    clearInterval(timer);
    if (managed && ["add", "rebuild", "resume"].includes(job.action)) await call("capacity-release").catch(() => {});
    controller.abort();
    await primary("lease-release", input).catch(() => {});
    await Cluster.updateOne(
      { _id: "fleet", leaseOwner: workerId, fence },
      { $set: { leaseOwner: "", leaseUntil: null, lastWorkerAt: new Date() } }
    );
    await fleet.changed();
  }
}
function manualAction(code) {
  if (
    [
      "ssh_authentication_failed",
      "bootstrap_credential_expired",
      "sudo_password_required",
      "managed_credential_invalid"
    ].includes(code)
  )
    return "edit_connection_and_retry";
  if (code === "host_identity_changed") return "verify_host_identity";
  if (code.includes("disk") || code.includes("capacity")) return "recover_capacity";
  if (code === "shared_storage_profile_unsupported") return "review_storage_layout";
  if (code === "unsupported_os" || code === "unsupported_architecture") return "use_supported_host_profile";
  if (code === "ssh_unreachable" || code === "ssh_command_timeout") return "check_host_and_provider_firewall";
  if (
    [
      "network_tunnel_not_ready",
      "network_storage_mount_failed",
      "ssh_client_install_failed",
      "ssh_executable_not_found",
      "ssh_not_executable",
      "ssh_filesystem_noexec",
      "ssh_selinux_denied",
      "ssh_systemd_spawn_failed"
    ].includes(code)
  )
    return "check_private_tunnel";
  if (code === "last_ready_node" || code === "healthy_peer_required") return "restore_healthy_peer";
  return "review_step_diagnostics_and_retry";
}
async function rollout(job, context) {
  const { guard, event } = context;
  const release = job.input.release;
  if (!policy.sha(release?.sha)) throw error("invalid_release");
  const members =
    job.result?.targetNodes ||
    (
      await Node.find({ activeRegistration: true, maintenance: false, state: { $in: ["active", "blocked"] } })
        .sort({ _id: 1 })
        .select("_id")
        .lean()
    ).map(n => String(n._id));
  let complete = 0,
    pending = false,
    failed = null;
  for (const id of members) {
    await guard();
    const member = await Node.findById(id).lean();
    if (!member?.activeRegistration || member.maintenance || member.observed?.release?.sha === release.sha) {
      complete++;
      continue;
    }
    if (
      await Operation.exists({
        node: id,
        action: "remove",
        "input.revision": member.revision,
        state: { $in: ["queued", "running", "blocked", "failed", "cleanup_pending"] }
      })
    ) {
      complete++;
      continue;
    }
    const key = "rollout_" + release.sha + "_" + id;
    const existing = await Operation.findOne({ requestKey: policy.requestKey("release", "rebuild", key) }).lean();
    if (existing?.state === "succeeded") {
      complete++;
      continue;
    }
    if (existing && ["blocked", "failed", "cancelled", "cleanup_pending"].includes(existing.state)) {
      failed = existing;
      break;
    }
    if (!existing) {
      if (await Operation.exists({ node: id, state: { $in: ["queued", "running"] } })) {
        pending = true;
        break;
      }
      await fleet.enqueue(null, "rebuild", id, { revision: member.revision, release, rollout: String(job._id) }, key);
    }
    pending = true;
    break; // Only one candidate is ever queued: failure cannot deploy the next member.
  }
  const done = !pending && !failed;
  await Operation.updateOne(
    { _id: job._id, workerId },
    {
      $set: {
        state: done ? "succeeded" : "blocked",
        progress: done ? 100 : Math.min(90, 20 + Math.floor((complete / Math.max(1, members.length)) * 70)),
        currentStep: done ? "verify" : "members",
        steps: job.steps.map(step => ({
          ...step,
          state:
            done || ["preflight", "artifact"].includes(step.id)
              ? "done"
              : step.id === "members"
                ? failed
                  ? "failed"
                  : "running"
                : "pending"
        })),
        error: done
          ? null
          : {
              code: failed ? "rollout_paused" : "members_updating",
              manualAction: failed ? "review_failed_node_and_retry" : "none",
              retryable: Boolean(failed)
            },
        result: {
          sha: release.sha,
          targetNodes: members,
          completed: complete,
          failedOperation: failed ? String(failed._id) : null
        },
        leaseUntil: null,
        finishedAt: done ? new Date() : null
      }
    }
  );
  if (done)
    await Cluster.updateOne(
      { _id: "fleet", "desiredRelease.sha": release.sha },
      { $set: { observedRelease: release } }
    );
  await event(done ? "operation_completed" : failed ? "rollout_paused" : "rollout_members_queued", {
    total: members.length,
    completed: complete
  });
}
async function reconcileRelease() {
  await fleet.purgeCredentials();
  const config = await fleet.cluster();
  await Cluster.updateOne({ _id: "fleet" }, { $set: { lastWorkerAt: new Date() } });
  await primary("policy", { revision: config.revision, autoUpdate: config.autoUpdate }).catch(() => {});
  if (config.state !== "unconfigured") await reconcileRouting().catch(() => {});
  const waiting = await Operation.find({
    action: "rollout",
    state: "blocked",
    "error.code": { $in: ["members_updating", "rollout_paused"] }
  })
    .limit(10)
    .lean();
  for (const op of waiting) {
    if (!config.autoUpdate && !op.actor) continue;
    const jobs = await Operation.find({ action: "rebuild", "input.rollout": String(op._id) }).lean();
    const failedChild = jobs.find(j => String(j._id) === op.result?.failedOperation);
    const failedMember = failedChild?.node ? await Node.findById(failedChild.node).lean() : null;
    if (
      op.error?.code === "rollout_paused" &&
      failedMember?.activeRegistration &&
      !failedMember.maintenance &&
      failedMember.observed?.release?.sha !== op.input.release?.sha &&
      !jobs.some(j => String(j._id) === op.result?.failedOperation && j.state === "succeeded")
    )
      continue;
    if (!jobs.some(j => ["queued", "running"].includes(j.state)))
      await Operation.updateOne(
        { _id: op._id, state: "blocked", "error.code": op.error.code },
        { $set: { state: "queued", nextAttemptAt: new Date() } }
      );
  }
  if (config.state !== "active" || !config.autoUpdate) return;
  const status = await primary("release-check");
  await Cluster.updateOne(
    { _id: "fleet" },
    { $set: { lastReleaseCheckAt: new Date(), releaseSource: status.catchup || null } }
  );
  if (JSON.stringify(config.releaseSource || null) !== JSON.stringify(status.catchup || null)) await fleet.changed();
  const release = status.release;
  if (!release) return;
  const incomplete = await Node.exists({
    activeRegistration: true,
    maintenance: false,
    "observed.release.sha": { $ne: release.sha }
  });
  if (release.sha !== config.desiredRelease?.sha || incomplete) {
    await Cluster.updateOne({ _id: "fleet", revision: config.revision }, { $set: { desiredRelease: release } });
    await fleet.enqueue(null, "rollout", null, { release }, "release_" + release.sha);
  }
}
async function reconcileRouting() {
  // One controller sample is shared by every dashboard; viewers never open SSH sessions.
  const status = await primary("status"),
    checkedAt = new Date(status.checkedAt || Date.now());
  if (!status.configured || !Number.isFinite(checkedAt.getTime())) return;
  for (const [id, info] of Object.entries(status.nodes || {})) {
    if (!policy.id(id)) continue;
    const observed = {
      healthy: info.healthy === true,
      ready: info.ready === true,
      excluded: info.excluded === true,
      checkedAt,
      sha: policy.sha(info.sha) ? info.sha : null
    };
    await Node.updateOne(
      { _id: id, activeRegistration: true },
      { $set: { "observed.routing": observed, ...(observed.healthy ? { lastSeenAt: checkedAt } : {}) } }
    );
  }
  await fleet.changed();
}
function createWorker() {
  let stopped = false,
    running = null,
    activity = [],
    lastCheck = 0;
  return {
    async tick() {
      if (stopped || running) return;
      running = (async () => {
        if (Date.now() - lastCheck > 20000) {
          lastCheck = Date.now();
          await reconcileRelease().catch(() => {});
        }
        const next = await claim();
        if (next) {
          const { job } = next;
          activity = [
            { id: String(job._id), name: job.action, startedAt: job.startedAt || new Date(), attempt: job.attempt }
          ];
          await runClaim(next);
        }
      })().finally(() => {
        activity = [];
        running = null;
      });
      return running;
    },
    workerActivity: () => ({ health: stopped ? "stopped" : "up", concurrency: 1, activity }),
    async stop() {
      stopped = true;
      await running;
    }
  };
}
module.exports = {
  createWorker,
  runClaim,
  claim,
  reconcileRelease,
  reconcileRouting,
  runtimeEnvironment,
  manualAction,
  networkKeys
};
