"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { settings } = require("../../scripts/trash-provider-acceptance");
const env = {
  TRASH_ACCEPTANCE_BUCKET: "qit-trash-acceptance-fixture",
  TRASH_ACCEPTANCE_CONFIRM: "qit-trash-acceptance-fixture",
  TRASH_ACCEPTANCE_ENDPOINT: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
  TRASH_ACCEPTANCE_ACCESS_KEY: "fixture",
  TRASH_ACCEPTANCE_SECRET_KEY: "fixture"
};
test("real provider acceptance refuses production names, missing confirmation, custom endpoints and ambient backup credentials", () => {
  assert.throws(() => settings({}));
  assert.throws(() =>
    settings({ ...env, TRASH_ACCEPTANCE_BUCKET: "production", TRASH_ACCEPTANCE_CONFIRM: "production" })
  );
  assert.throws(() => settings({ ...env, TRASH_ACCEPTANCE_CONFIRM: "wrong" }));
  assert.throws(() => settings({ ...env, TRASH_ACCEPTANCE_ENDPOINT: "https://example.invalid" }));
  assert.throws(() => settings({ ...env, TRASH_ACCEPTANCE_ACCESS_KEY: "", BACKUP_S3_ACCESS_KEY: "ambient" }));
  const first = settings(env),
    second = settings(env);
  assert.equal(first.provider, "cloudflare-r2");
  assert.equal(first.region, "auto");
  assert.match(first.prefix, /^acceptance\/[a-f0-9-]{36}\/$/);
  assert.notEqual(first.prefix, second.prefix);
  const aws = settings({
    ...env,
    TRASH_ACCEPTANCE_ENDPOINT: "https://s3.ap-southeast-1.amazonaws.com",
    TRASH_ACCEPTANCE_REGION: "ap-southeast-1"
  });
  assert.equal(aws.provider, "s3");
  assert.equal(aws.region, "ap-southeast-1");
});
