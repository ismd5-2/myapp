"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const { Server, utils } = require("ssh2");
const ssh = require("../../services/vpsSsh"),
  plan = require("../../services/vpsPlan");
const hostKey = ssh.keypair(),
  clientKey = ssh.keypair();
let server, address, fingerprint;
const compressionHandshakes = [],
  transferPayload = Buffer.from("verified immutable helper bytes\n".repeat(32768));
const legacyReads = [];
const password = "ephemeral-test-secret";
test.before(async () => {
  server = new Server(
    { hostKeys: [hostKey.privateKey], algorithms: { compress: ["zlib@openssh.com", "none"] } },
    client => {
      client.on("error", () => {});
      client.on("handshake", info => compressionHandshakes.push(info.cs.compress));
      client.on("authentication", context =>
        context.method === "password" && context.password === password ? context.accept() : context.reject()
      );
      client.on("ready", () =>
        client.on("session", accept => {
          const session = accept();
          session.on("exec", (accept, reject, info) => {
            const stream = accept();
            if (info.command === "export-fixture") {
              stream.on("data", () => {});
              stream.on("end", () => {
                stream.write(transferPayload);
                stream.exit(0);
                stream.end();
              });
            } else if (info.command === "import-fixture") {
              const chunks = [];
              stream.on("data", chunk => chunks.push(chunk));
              stream.on("end", () => {
                stream.write(
                  JSON.stringify({ digest: crypto.createHash("sha256").update(Buffer.concat(chunks)).digest("hex") })
                );
                stream.exit(0);
                stream.end();
              });
            } else if (info.command === "cat /etc/machine-id") {
              stream.write("a".repeat(32) + "\n");
              stream.exit(0);
              stream.end();
            } else if (info.command === "ismd5-fleet inspect") {
              stream.on("data", () => {});
              stream.on("end", () => {
                stream.write(JSON.stringify({ machineId: "identity", ready: true }) + "\n");
                stream.exit(0);
                stream.end();
              });
            } else if (info.command.endsWith(" legacy-read")) {
              legacyReads.push(info.command);
              const old = info.command === "quangit-fleet legacy-read";
              stream.on("data", () => {});
              stream.on("end", () => {
                stream.write(JSON.stringify(old ? { ready: true } : { error: { code: "command_not_allowed" } }) + "\n");
                stream.exit(old ? 0 : 1);
                stream.end();
              });
            } else if (info.command === "timeout") {
              /* Deliberately never completes. */
            } else if (info.command === "budget") {
              stream.write("x".repeat(10000));
              stream.exit(0);
              stream.end();
            } else {
              stream.write(JSON.stringify({ error: { code: "host_identity_changed" } }) + "\n");
              stream.exit(1);
              stream.end();
            }
          });
        })
      );
    }
  );
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  address = { address: "127.0.0.1", port: server.address().port, username: "root", password };
  fingerprint = ssh.fp(utils.parseKey(hostKey.privateKey).getPublicSSH());
});
test.after(async () => {
  await new Promise(resolve => server.close(resolve));
});
test("TOFU observation rejects authentication and returns the exact observed host fingerprint", async () => {
  const result = await ssh.observe(address.address, address.port);
  assert.equal(result.fingerprint, fingerprint);
  assert.equal(result.verification, "observed_tofu");
});
test("pinned SSH transport refuses identity drift and bad authentication", async () => {
  await assert.rejects(ssh.connect({ ...address, fingerprint: "SHA256:" + "b".repeat(43) }), {
    code: "host_identity_changed"
  });
  await assert.rejects(ssh.connect({ ...address, fingerprint, password: "wrong" }), {
    code: "ssh_authentication_failed"
  });
});
test("dedicated artifact streams negotiate compression and preserve every uncompressed byte", async () => {
  compressionHandshakes.length = 0;
  let bytes = 0;
  const result = await ssh.transfer(
    { ...address, fingerprint },
    { ...address, fingerprint },
    {
      sourceCommand: "export-fixture",
      targetCommand: "import-fixture",
      onBytes: count => {
        bytes = count;
      }
    }
  );
  assert.equal(bytes, transferPayload.length);
  assert.equal(result.bytes, transferPayload.length);
  assert.equal(JSON.parse(result.answer).digest, crypto.createHash("sha256").update(transferPayload).digest("hex"));
  assert.deepEqual(compressionHandshakes, ["zlib@openssh.com", "zlib@openssh.com"]);
});
test("read-only machine preflight precedes installation and structured failures retain their code", async () => {
  const connection = { ...address, fingerprint };
  assert.equal(
    await ssh.bootstrapIdentity(connection),
    crypto.createHash("sha256").update("a".repeat(32)).digest("hex")
  );
  assert.equal((await ssh.call(connection, "inspect")).ready, true);
  await assert.rejects(ssh.call(connection, "invalid"), { code: "host_identity_changed" });
});
test("fleet negotiation retains a legacy command only on the verified connection", async () => {
  const connection = { ...address, fingerprint };
  for (let i = 0; i < 2; i++) assert.equal((await ssh.call(connection, "legacy-read")).ready, true);
  assert.deepEqual(legacyReads, ["ismd5-fleet legacy-read", "quangit-fleet legacy-read", "quangit-fleet legacy-read"]);
  assert.equal(ssh.fleetCommand(connection, "inspect"), "quangit-fleet inspect");
  assert.equal(ssh.fleetCommand({ ...connection }, "inspect"), "ismd5-fleet inspect");
});
test("SSH commands have a deadline, output budget and abort semantics", async () => {
  const client = await ssh.connect({ ...address, fingerprint });
  try {
    await assert.rejects(ssh.execute(client, "timeout", "", { timeoutMs: 20 }), { code: "ssh_command_timeout" });
    await assert.rejects(ssh.execute(client, "budget", "", { maxBytes: 100 }), { code: "ssh_output_budget" });
    await assert.rejects(ssh.execute(client, "timeout", "", { signal: AbortSignal.abort() }), {
      code: "operation_interrupted"
    });
  } finally {
    client.destroy();
  }
});
test("sudo passwords survive validated credential storage while malformed private keys are rejected", () => {
  assert.deepEqual(plan.credential({ password, sudoPassword: "sudo-test" }), { password, sudoPassword: "sudo-test" });
  assert.throws(() => plan.credential({}), { i18nKey: "vps.errors.bootstrap_credential_required" });
  const encrypted = utils.generateKeyPairSync("ed25519", { cipher: "aes256-ctr", passphrase: password, rounds: 1 });
  for (const privateKey of ["bad", clientKey.publicKey, encrypted.private])
    assert.throws(() => plan.credential({ privateKey }), {
      code: "invalid_private_key",
      i18nKey: "vps.errors.invalid_private_key"
    });
  assert.equal(plan.credential({ privateKey: encrypted.private, passphrase: password }).passphrase, password);
  assert.ok(plan.credential({ privateKey: clientKey.privateKey }).privateKey);
});
test("managed SSH key generation rejects malformed encoder output before storing or installing an identity", t => {
  const good = { private: hostKey.privateKey, public: hostKey.publicKey };
  let calls = 0;
  t.mock.method(utils, "generateKeyPairSync", () => (++calls === 1 ? { ...good, private: "malformed-key" } : good));
  assert.deepEqual(ssh.keypair(), { privateKey: good.private, publicKey: good.public });
  assert.equal(calls, 2);
  assert.equal(ssh.validPrivateKey("malformed-key"), false);
});
test("managed SSH key generation fails explicitly if no valid matching identity can be produced", t => {
  t.mock.method(utils, "generateKeyPairSync", () => ({ private: "bad", public: "bad" }));
  assert.throws(() => ssh.keypair(), { code: "managed_key_generation_failed" });
});
