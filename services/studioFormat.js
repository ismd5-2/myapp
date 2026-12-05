"use strict";
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const prettier = require("prettier");
const AppError = require("./appError");

let tail = Promise.resolve();
let queued = 0;

async function format(source, options, { checkOnly = false } = {}) {
  if (Buffer.byteLength(source) <= 256 * 1024) return prettier.format(source, options);
  if (queued >= 3) throw new AppError(503, "layout.format_busy");
  queued++;
  const job = tail.then(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, "studioFormatWorker.js"), {
          workerData: { source, options, checkOnly },
          resourceLimits: { maxOldGenerationSizeMb: 384 }
        });
        const failed = () => reject(new AppError(503, "layout.format_busy"));
        const timer = setTimeout(() => {
          void worker.terminate();
          failed();
        }, 30000);
        worker.once("message", result => {
          if (result.invalid) reject(new AppError(400, "admin.custom_code_invalid"));
          else resolve(result.text);
        });
        worker.once("error", failed);
        worker.once("exit", () => {
          clearTimeout(timer);
          failed();
        });
      })
  );
  tail = job.catch(() => {});
  try {
    return await job;
  } finally {
    queued--;
  }
}

module.exports = { format };
