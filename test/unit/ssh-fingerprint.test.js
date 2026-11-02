"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ssh = require("../../services/sshTerminal");
const vpsSsh = require("../../services/vpsSsh");
const Known = require("../../models/SshKnownHost");
const Fleet = require("../../models/VpsNode");
const Managed = require("../../models/AdminOperationHost");

const keyA = "SHA256:" + "a".repeat(43);
const keyB = "SHA256:" + "b".repeat(43);
const socket = (id = "admin") => ({
  id,
  connected: true,
  data: { role: "admin", userId: "user-1" },
  emit() {}
});
const originals = {
  observe: vpsSsh.observe,
  known: Known.findOne,
  save: Known.findOneAndUpdate,
  fleet: Fleet.findOne,
  managed: Managed.findOne
};
let saved, fleet, managed, observed, requests, passwords;
function lookup(value) {
  return {
    select() {
      return this;
    },
    lean: async () => value || null
  };
}

test.beforeEach(() => {
  saved = null;
  fleet = null;
  managed = null;
  observed = keyA;
  requests = [];
  passwords = [];
  vpsSsh.observe = async (host, port) => {
    requests.push({ host, port });
    return { fingerprint: observed, verification: "observed_tofu" };
  };
  Known.findOne = () => lookup(saved && { fingerprint: saved });
  Fleet.findOne = () => lookup(fleet && { fingerprint: fleet });
  Managed.findOne = () => lookup(managed && { fingerprint: managed });
  Known.findOneAndUpdate = async (where, update, options) => {
    assert.equal(where.userId, "user-1");
    assert.equal(options.upsert, true);
    saved = update.$set.fingerprint;
  };
});
test.after(() => {
  vpsSsh.observe = originals.observe;
  Known.findOne = originals.known;
  Known.findOneAndUpdate = originals.save;
  Fleet.findOne = originals.fleet;
  Managed.findOne = originals.managed;
});

test("probe obtains SHA256 without requesting login credentials", async () => {
  const result = await ssh.probe(socket(), { host: "EXAMPLE.invalid", port: 22, password: "never-send-me" });
  assert.equal(result.fingerprint, keyA);
  assert.equal(result.verified, false);
  assert.deepEqual(requests, [{ host: "example.invalid", port: 22 }]);
});

test("previously trusted fingerprint is automatically verified", async () => {
  saved = keyA;
  assert.equal((await ssh.probe(socket(), { host: "example.invalid" })).verified, true);
  observed = keyB;
  const result = await ssh.probe(socket(), { host: "example.invalid" });
  assert.equal(result.changed, true);
  assert.equal(result.trustedFingerprint, keyA);
  assert.equal(result.verified, false);
});

test("registered VPS key is preferred and changed managed key cannot be overwritten", async () => {
  fleet = keyA;
  saved = keyB;
  assert.equal((await ssh.probe(socket(), { host: "example.invalid" })).verified, true);
  observed = keyB;
  await assert.rejects(
    ssh.trust(socket(), { host: "example.invalid", fingerprint: keyB, confirmed: true, replace: true }),
    e => e.publicCode === "managed_host_key_changed"
  );
  assert.equal(saved, keyB);
});

test("explicitly approved fingerprint is saved per admin and rechecked", async () => {
  await assert.rejects(ssh.trust(socket(), { host: "example.invalid", fingerprint: keyA }), e => e.statusCode === 400);
  await assert.rejects(
    ssh.trust(socket(), { host: "example.invalid", fingerprint: keyB, confirmed: true }),
    e => e.publicCode === "host_key_mismatch"
  );
  assert.equal(saved, null);
  const result = await ssh.trust(socket(), { host: "example.invalid", fingerprint: keyA, confirmed: true });
  assert.equal(result.verified, true);
  assert.equal(saved, keyA);
});

test("host key rotation requires explicit replacement confirmation", async () => {
  saved = keyA;
  observed = keyB;
  await assert.rejects(
    ssh.trust(socket(), { host: "example.invalid", fingerprint: keyB, confirmed: true }),
    e => e.publicCode === "host_key_changed"
  );
  await ssh.trust(socket(), { host: "example.invalid", fingerprint: keyB, confirmed: true, replace: true });
  assert.equal(saved, keyB);
});

test("non-admin and revoked sockets cannot probe or trust", async () => {
  const invalid = socket("revoked");
  invalid.data.sessionInvalid = true;
  await assert.rejects(ssh.probe(invalid, { host: "example.invalid" }), e => e.statusCode === 403);
  await assert.rejects(
    ssh.trust(invalid, { host: "example.invalid", fingerprint: keyA, confirmed: true }),
    e => e.statusCode === 403
  );
});

test("a manually provided fingerprint cannot override a registered or saved host key", async () => {
  fleet = keyA;
  const input = { host: "example.invalid", port: 22, fingerprint: keyB };
  await assert.rejects(ssh.verifyKnown(socket(), input), e => e.publicCode === "host_key_mismatch");
  input.fingerprint = keyA;
  await ssh.verifyKnown(socket(), input);
  fleet = null;
  saved = keyB;
  await assert.rejects(ssh.verifyKnown(socket(), input), e => e.publicCode === "host_key_mismatch");
});
