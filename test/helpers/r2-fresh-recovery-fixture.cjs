"use strict";

const assert = require("node:assert/strict");
const { createReadStream, statSync } = require("node:fs");
const { S3Client, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } = require("@aws-sdk/client-s3");

// Replace only the transport. Exercise the production QIT decryption,
// capacity checks and fresh-target restore without any external credentials.
assert.equal(process.env.NODE_ENV, "test");
assert.match(
  process.env.MONGO_URI || "",
  /^mongodb:\/\/127\.0\.0\.1:37109\/app_ci_(?:task_boundary_portable|dr_target)$/
);
const fixture = process.env.R2_ENCRYPTED_FIXTURE;
assert.ok(fixture);
S3Client.prototype.send = async function (command) {
  if (command instanceof ListObjectsV2Command) {
    assert.ok(["fixture/", "fixture/.qit-trash/"].includes(command.input.Prefix));
    return {
      Contents:
        command.input.Prefix === "fixture/"
          ? [
              {
                Key: "fixture/" + process.env.R2_FIXTURE_BACKUP_ID + ".qit.enc",
                Size: statSync(fixture).size,
                ETag: '"fixture"',
                LastModified: statSync(fixture).mtime
              }
            ]
          : []
    };
  }
  if (command instanceof HeadObjectCommand) {
    assert.match(command.input.Key, /\.qit-trash\//);
    throw Object.assign(new Error("missing marker"), { $metadata: { httpStatusCode: 404 } });
  }
  assert.ok(command instanceof GetObjectCommand);
  assert.equal(command.input.Key, "fixture/" + process.env.R2_FIXTURE_BACKUP_ID + ".qit.enc");
  return { Body: createReadStream(fixture), ContentLength: statSync(fixture).size, ETag: '"fixture"' };
};
