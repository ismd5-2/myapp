"use strict";

const { randomUUID } = require("node:crypto");

const FLUSH_MS = 15_000;
const MAX_GROUPS = 2048;
const BATCH_SIZE = 128;
const REQUEST_SAMPLE_SIZE = 8;

function createBuffer({ write, clock = Date.now, maxGroups = MAX_GROUPS }) {
  const producer = "p" + randomUUID().replaceAll("-", "");
  const pending = new Map();
  let retry = [];
  let writing = null;
  let sequence = 0;
  let dropped = 0;

  function hit({ ip, quarantine, requestId, endpointGroup, host, scope = "" }) {
    const group = "quarantine.request:" + quarantine.id + ":" + quarantine.revision + (scope ? ":" + scope : "");
    const now = clock();
    let item = pending.get(group);
    if (!item) {
      if (pending.size >= maxGroups) {
        dropped++;
        return;
      }
      item = {
        group,
        ip,
        scope,
        reason: quarantine.reason,
        expiresAt: quarantine.expiresAt,
        first: now,
        count: 0,
        requestIds: [],
        metadata: { quarantineId: quarantine.id, revision: quarantine.revision }
      };
      pending.set(group, item);
    }
    item.count++;
    item.last = now;
    item.requestId = typeof requestId === "string" ? requestId.slice(0, 100) : "";
    if (item.requestId) item.requestIds[(item.count - 1) % REQUEST_SAMPLE_SIZE] = item.requestId;
    Object.assign(item.metadata, { endpointGroup, host, rule: quarantine.mode });
  }

  function flush() {
    if (writing) return writing;
    if (!pending.size && !retry.length) return Promise.resolve();
    writing = (async () => {
      let saved = 0;
      if (!retry.length) {
        retry = Array.from(pending.values(), item => ({ ...item, producer, sequence: ++sequence }));
        pending.clear();
      }
      while (retry.length) {
        const batch = retry.slice(0, BATCH_SIZE);
        await write(batch);
        retry.splice(0, batch.length);
        saved += batch.length;
      }
      return saved;
    })().finally(() => {
      writing = null;
    });
    return writing;
  }

  return { hit, flush, status: () => ({ pending: pending.size + retry.length, dropped }) };
}

function writeBatch(collection, batch) {
  const literal = value => ({ $literal: value });
  return collection.bulkWrite(
    batch.map(item => {
      const { group, producer, sequence, first, last, count, requestId, requestIds, metadata, ip, reason } = item;
      const watermark = "quarantineBatches." + producer;
      const fresh = { $lt: [{ $ifNull: ["$" + watermark, 0] }, sequence] };
      const latest = { $lte: [{ $ifNull: ["$lastSeenAt", new Date(0)] }, new Date(last)] };
      return {
        updateOne: {
          filter: { group },
          upsert: true,
          update: [
            {
              $set: {
                type: "quarantine.request",
                level: "suspicious",
                ip: literal(ip),
                message: literal(reason || ""),
                createdAt: { $min: [{ $ifNull: ["$createdAt", new Date(first)] }, new Date(first)] },
                updatedAt: "$$NOW",
                lastSeenAt: { $max: [{ $ifNull: ["$lastSeenAt", new Date(last)] }, new Date(last)] },
                requestId: { $cond: [latest, literal(requestId), "$requestId"] },
                requestIds: {
                  $cond: [
                    fresh,
                    {
                      $slice: [
                        { $concatArrays: [{ $ifNull: ["$requestIds", []] }, literal(requestIds)] },
                        -REQUEST_SAMPLE_SIZE
                      ]
                    },
                    "$requestIds"
                  ]
                },
                metadata: { $cond: [latest, literal(metadata), "$metadata"] },
                occurrences: { $add: [{ $ifNull: ["$occurrences", 0] }, { $cond: [fresh, count, 0] }] },
                [watermark]: { $max: [{ $ifNull: ["$" + watermark, 0] }, sequence] }
              }
            }
          ]
        }
      };
    }),
    { ordered: false }
  );
}

module.exports = { FLUSH_MS, createBuffer, writeBatch };
