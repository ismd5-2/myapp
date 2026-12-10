"use strict";
const { parentPort, workerData } = require("node:worker_threads");

if (parentPort)
  require("prettier")
    .format(workerData.source, workerData.options)
    .then(
      text => parentPort.postMessage({ text: workerData.checkOnly ? "" : text }),
      () => parentPort.postMessage({ invalid: true })
    );
