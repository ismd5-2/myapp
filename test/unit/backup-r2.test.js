"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { S3Client } = require("@aws-sdk/client-s3");
const config = require("../../services/config");
const offsite = require("../../services/backupOffsite");
const endpoint = "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com";

test("R2 uses its canonical account endpoint and auto region without exposing keys", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: endpoint + "/",
    backup_s3_region: "us-east-1",
    backup_s3_bucket: "quangit-backups",
    backup_s3_prefix: "prod/",
    backup_s3_access_key: "fixture-access",
    backup_s3_secret_key: "fixture-secret"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  assert.equal(offsite.settings().provider, "cloudflare-r2");
  assert.equal(offsite.settings().endpoint, endpoint);
  assert.equal(offsite.settings().region, "auto");
  assert.equal(offsite.settings().accessKey, "");
  assert.equal(offsite.settings().secretKey, "");
  assert.equal(offsite.settings().hasCredentials, true);
  t.mock.method(S3Client.prototype, "send", async function (command) {
    assert.equal(await this.config.region(), "auto");
    assert.equal(command.constructor.name, "ListObjectsV2Command");
    assert.deepEqual(command.input, { Bucket: "quangit-backups", Prefix: "prod/", MaxKeys: 1 });
    return {};
  });
  assert.deepEqual(await offsite.test(), { connected: true });
});

test("R2 settings reject invalid endpoints and credential reuse across endpoints", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: "https://s3.example.org",
    backup_s3_bucket: "quangit-backups",
    backup_s3_access_key: "old-access",
    backup_s3_secret_key: "old-secret"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  let saved;
  t.mock.method(config, "setMany", async values => {
    saved = values;
  });
  for (const invalid of [
    "http://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
    endpoint + "/bucket",
    endpoint + "?x=1",
    endpoint + ".example.org",
    "not a URL",
    "https://user:password@" + "a".repeat(32) + ".r2.cloudflarestorage.com"
  ]) {
    await assert.rejects(() => offsite.update({ provider: "cloudflare-r2", endpoint: invalid }), { statusCode: 400 });
  }
  await assert.rejects(() => offsite.update({ provider: "cloudflare-r2", endpoint }), { statusCode: 400 });
  await assert.rejects(() => offsite.update({ provider: "s3", endpoint }), { statusCode: 400 });
  assert.equal(saved, undefined);
  await offsite.update({
    provider: "cloudflare-r2",
    endpoint: endpoint + "/",
    region: "us-east-1",
    accessKey: "new-access",
    secretKey: "new-secret"
  });
  assert.equal(saved.find(v => v.key === "backup_s3_endpoint").value, endpoint);
  assert.equal(saved.find(v => v.key === "backup_s3_region").value, "auto");
  globalThis.configs.backup_s3_endpoint = endpoint;
  await offsite.update({ provider: "cloudflare-r2", endpoint, accessKey: "", secretKey: "" });
  assert.equal(saved.find(v => v.key === "backup_s3_secret_key").value, "old-secret");
});

test("Generic S3 retains its custom region and HeadBucket connection probe", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: "https://s3.example.org",
    backup_s3_region: "eu-west-1",
    backup_s3_bucket: "fixture",
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  assert.equal(offsite.settings().provider, "s3");
  t.mock.method(S3Client.prototype, "send", async function (command) {
    assert.equal(await this.config.region(), "eu-west-1");
    assert.equal(command.constructor.name, "HeadBucketCommand");
    return {};
  });
  assert.deepEqual(await offsite.test(), { connected: true });
});
