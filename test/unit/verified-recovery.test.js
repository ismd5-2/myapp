const test = require("node:test");
const assert = require("node:assert/strict");
const dr = require("../../services/disasterRecovery");
const { checkSecrets } = require("../../services/backupVerification");
const secrets = require("../../services/secretCrypto");

test("recovery evidence rejects old drills, another point, stale/future dates and changed manifest", () => {
  const point = { id: "point", recoveryReady: true };
  const valid = {
    evidenceVersion: 2,
    status: "success",
    source: "local",
    backupId: "point",
    recoveryDigest: "digest",
    scope: "isolated-data-files-credentials",
    rtoMet: true,
    checkedAt: new Date().toISOString()
  };
  assert.equal(dr.matchesDrill(point, valid, "local", "digest"), true);
  for (const change of [
    { evidenceVersion: undefined },
    { backupId: "old" },
    { source: "offsite" },
    { status: "failed" },
    { recoveryDigest: "changed" },
    { rtoMet: false },
    { checkedAt: new Date(Date.now() + 60000).toISOString() },
    { checkedAt: new Date(Date.now() - 169 * 3600000).toISOString() }
  ])
    assert.equal(dr.matchesDrill(point, { ...valid, ...change }, "local", "digest"), false);
  assert.equal(dr.matchesDrill({ ...point, recoveryReady: false }, valid, "local", "digest"), false);
  assert.equal(dr.fresh(null, 24), false);
  assert.equal(dr.fresh(new Date(Date.now() + 60000), 24), false);
});

test("restored credentials decrypt without exposing plaintext, and wrong/corrupt keys fail closed", () => {
  const previous = process.env.TOTP_ENCRYPTION_KEY;
  try {
    process.env.TOTP_ENCRYPTION_KEY = "a".repeat(64);
    const ciphertext = secrets.encrypt("recovery-private-probe");
    const counters = { encrypted: 0, legacyPlaintext: 0 };
    checkSecrets({ key: "smtp_password", value: ciphertext, settings: { f2a: { secret: ciphertext } } }, counters);
    assert.deepEqual(counters, { encrypted: 2, legacyPlaintext: 0 });
    assert.equal(JSON.stringify(counters).includes("recovery-private-probe"), false);
    checkSecrets({ key: "smtp_password", value: "legacy" }, counters);
    assert.equal(counters.legacyPlaintext, 1);
    checkSecrets({ note: "v1.release", version: "v1.2.3.4" }, counters);
    assert.throws(
      () => checkSecrets({ settings: { f2a: { secret: "broken" } } }, counters, "users"),
      /decryptability failed/
    );
    process.env.TOTP_ENCRYPTION_KEY = "b".repeat(64);
    assert.throws(() => checkSecrets({ value: ciphertext }, counters), /decryptability failed/);
    assert.throws(() => checkSecrets({ key: "smtp_password", value: "v1.corrupt" }, counters), /decryptability failed/);
  } finally {
    if (previous === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    else process.env.TOTP_ENCRYPTION_KEY = previous;
  }
});
