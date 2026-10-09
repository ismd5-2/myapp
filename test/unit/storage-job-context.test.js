const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const job = require("../../services/storageJobContext");
const s3 = require("../../services/storageS3");
test("abort interrupts a stalled checksum body and keeps concurrent operations isolated", async () => {
  const controller = new AbortController();
  const stream = new PassThrough();
  const stopped = new Error("job_runtime_timeout");
  const reading = job.run({ signal: controller.signal }, () => s3.digest(stream));
  stream.write("partial");
  controller.abort(stopped);
  await assert.rejects(reading, /job_runtime_timeout/);
  assert.equal(stream.destroyed, true);
  assert.doesNotThrow(() => job.check());
  const other = new PassThrough();
  const digest = s3.digest(other);
  other.end("ok");
  assert.equal(await digest, require("node:crypto").createHash("sha256").update("ok").digest("hex"));
});
test("job and storage lease assertions fence continuations after awaited work", async () => {
  let active = true;
  await assert.rejects(
    job.run(
      {
        assertLease() {
          if (!active) throw new Error("async_lease_lost");
        }
      },
      async () => {
        job.bindLease({ assert() {} });
        await Promise.resolve();
        active = false;
        job.check();
      }
    ),
    /async_lease_lost/
  );
  assert.throws(
    () =>
      job.run({}, () =>
        job.bindLease({
          assert() {
            throw new Error("storage_lease_lost");
          }
        })
      ),
    /storage_lease_lost/
  );
});
