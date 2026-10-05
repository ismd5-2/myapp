const test = require("node:test");
const assert = require("node:assert/strict");
const s3 = require("../../services/storageS3");
test("Object Storage masked settings do not decrypt damaged credentials and fingerprint raw config", () => {
  const prior = globalThis.configs;
  try {
    globalThis.configs = {
      storage_s3_bucket: "media-test",
      storage_s3_access_key: "v1.broken",
      storage_s3_secret_key: "v1.broken"
    };
    const first = s3.settings();
    assert.equal(first.configured, true);
    assert.equal(first.accessKey, "");
    assert.equal(first.secretKey, "");
    assert.equal(first.secretKeyConfigured, true);
    assert.equal(s3.settings().version, first.version);
    globalThis.configs = { ...globalThis.configs, storage_s3_prefix: "changed/" };
    assert.notEqual(s3.settings().version, first.version);
  } finally {
    globalThis.configs = prior;
  }
});
test("Object Storage validates endpoint, namespace prefix and required S3 credentials", () => {
  const base = {
    driver: "local",
    endpoint: "",
    region: "auto",
    bucket: "media-test",
    prefix: "media/",
    accessKey: "",
    secretKey: ""
  };
  for (const endpoint of ["https://storage.example", "http://127.0.0.1:9000", "http://[::1]:9000"]) {
    assert.equal(s3.validate({ ...base, endpoint }).endpoint, endpoint);
  }
  for (const endpoint of [
    "http://external.example",
    "https://user:pass@storage.example",
    "https://storage.example/bucket",
    "https://storage.example?token=x",
    "file:///tmp"
  ]) {
    assert.throws(
      () => s3.validate({ ...base, endpoint }),
      e => e.statusCode === 400
    );
  }
  for (const prefix of ["../media/", "media", "/media/", "media//../"]) {
    assert.throws(
      () => s3.validate({ ...base, prefix }),
      e => e.statusCode === 400
    );
  }
  assert.throws(
    () => s3.validate({ ...base, driver: "s3" }),
    e => e.i18nKey === "storage.not_configured"
  );
  assert.equal(
    s3.validate({ ...base, driver: "s3", accessKey: "fixture-access", secretKey: "fixture-secret" }).driver,
    "s3"
  );
});
