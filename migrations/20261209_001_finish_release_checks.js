"use strict";

module.exports = {
  id: "20261209_001_finish_release_checks",
  description: "Mark historical release check results complete while preserving the release gate reason.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db.collection("systemtasks").updateMany(
      {
        kind: "update.check",
        sourceNamespace: "updates",
        sourceId: /^analysis:[a-f0-9]{64}:\d+$/,
        status: "blocked",
        nativeStatus: { $in: ["blocked", "drift", "unknown"] },
        isTerminal: { $ne: true },
        erasedAt: null
      },
      [
        {
          $set: {
            isTerminal: true,
            finishedAt: {
              $ifNull: [
                "$finishedAt",
                { $convert: { input: "$sourceVersion", to: "date", onNull: "$createdAt", onError: "$createdAt" } }
              ]
            },
            version: { $add: [{ $ifNull: ["$version", 1] }, 1] }
          }
        }
      ]
    );
  }
};
