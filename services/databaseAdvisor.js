"use strict";

const mongoose = require("mongoose");
const AppError = require("./appError");
const workbench = require("./databaseWorkbench");
const documents = require("./databaseDocuments");
const explorer = require("./databaseExplorer");

const EXPLAIN_MS = 1500;
const MAX_INPUT_BYTES = 8192;
const MAX_INDEXES = 100;
const SENSITIVE =
  /(pass(word)?|token|secret|(?:api|access)[_-]?key|authorization|cookie|session|otp|credential|private[_-]?key)/i;
const deny = (status = 400, key = "errors.validation") => {
  throw new AppError(status, key);
};

function scope(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Buffer.byteLength(JSON.stringify(body)) > MAX_INPUT_BYTES ||
    !Object.keys(body).every(key =>
      ["database", "collection", "conditions", "sort", "direction", "fields", "limit", "clock"].includes(key)
    )
  )
    deny();
  const database = explorer.validateDatabase(body.database);
  const collection = documents.safeCollection(body.collection);
  const limit = body.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) deny();
  return {
    database,
    collection,
    match: workbench.filter(body.conditions, { requireConditions: true, clock: body.clock }),
    options: { ...workbench.queryOptions(body), limit }
  };
}
function sensitive(path) {
  return String(path)
    .split(".")
    .some(part => SENSITIVE.test(part));
}
function inspectPlan(plan) {
  const stages = [],
    indexes = new Set();
  const seen = new WeakSet();
  function visit(item, depth = 0) {
    if (!item || typeof item !== "object" || depth > 18 || stages.length > 60 || seen.has(item)) return;
    seen.add(item);
    if (typeof item.stage === "string") {
      const name = item.stage.toUpperCase();
      if (/^[A-Z0-9_]{1,60}$/.test(name)) stages.push(name);
      if (typeof item.indexName === "string" && item.indexName.length <= 120 && !sensitive(item.indexName))
        indexes.add(item.indexName);
    }
    for (const [key, value] of Object.entries(item)) {
      if (["filter", "parsedQuery", "indexBounds", "query", "command", "slotBasedPlan", "queryShapeHash"].includes(key))
        continue;
      if (
        [
          "inputStage",
          "inputStages",
          "outerStage",
          "innerStage",
          "children",
          "shards",
          "winningPlan",
          "queryPlan",
          "executionStages",
          "child",
          "thenStage",
          "elseStage"
        ].includes(key)
      ) {
        if (Array.isArray(value)) value.slice(0, 16).forEach(entry => visit(entry, depth + 1));
        else if (key === "shards" && value && typeof value === "object")
          Object.values(value)
            .slice(0, 16)
            .forEach(entry => visit(entry, depth + 1));
        else visit(value, depth + 1);
      }
    }
  }
  visit(plan);
  return {
    stages: [...new Set(stages)].slice(0, 35),
    indexes: [...indexes].slice(0, 20),
    collectionScan: stages.includes("COLLSCAN"),
    indexScan: stages.some(x => ["IXSCAN", "EXPRESS_IXSCAN", "IDHACK"].includes(x))
  };
}
function suggest(conditions, plan, metadata) {
  function conjuncts(node) {
    if (Array.isArray(node)) return node;
    if (node.join === "and") return node.conditions.flatMap(conjuncts);
    return node.join === "or" ? [] : [node];
  }
  const candidates = conjuncts(conditions)
    .filter(
      x => !sensitive(x.field) && x.field !== "_id" && ["eq", "in", "gt", "gte", "lt", "lte", "prefix"].includes(x.op)
    )
    .sort((a, b) => Number(["eq", "in"].includes(b.op)) - Number(["eq", "in"].includes(a.op)))
    .map(x => x.field);
  const fields = [...new Set(candidates)].slice(0, 3);
  const alreadyCovered = metadata.some(
    index =>
      !index.hidden && !index.partial && fields.length && fields.every((field, i) => index.fields[i]?.field === field)
  );
  const advice = [];
  if (plan.collectionScan) advice.push("collection_scan");
  if (plan.stages.includes("SORT")) advice.push("sort_stage");
  if (plan.indexScan) advice.push("index_used");
  if (metadata.length >= MAX_INDEXES) advice.push("index_list_truncated");
  if (plan.collectionScan && fields.length && !alreadyCovered) advice.push("candidate_index_review");
  if (!advice.length) advice.push("inspect_query_shape");
  return {
    codes: advice,
    candidate:
      plan.collectionScan && fields.length && !alreadyCovered ? fields.map(field => ({ field, direction: 1 })) : null,
    approximate: true,
    warning:
      "Heuristic only. Review workload, selectivity, write amplification, disk space and query shape before creating an index."
  };
}
function safeIndex(index) {
  const name =
    typeof index.name === "string" && index.name.length <= 120 && !sensitive(index.name) ? index.name : "(redacted)";
  const fields = Object.entries(index.key || {})
    .slice(0, 3)
    .map(([field, direction]) => ({
      field: sensitive(field) ? "(redacted)" : field,
      direction: direction === 1 || direction === -1 ? direction : 0
    }));
  return {
    name,
    fields,
    unique: !!index.unique,
    sparse: !!index.sparse,
    hidden: !!index.hidden,
    partial: !!index.partialFilterExpression,
    ttl: index.expireAfterSeconds !== undefined
  };
}
async function explain(body, connection = mongoose.connection) {
  const request = scope(body);
  const { col } = await documents.target(request, connection);
  const raw = await workbench
    .queryCursor(col, request.match, { ...request.options, maxTimeMS: EXPLAIN_MS })
    .explain("queryPlanner");
  const plan = inspectPlan(raw?.queryPlanner?.winningPlan?.queryPlan || raw?.queryPlanner?.winningPlan || {});
  const existing = (await col.listIndexes({ maxTimeMS: EXPLAIN_MS }).toArray()).slice(0, MAX_INDEXES).map(safeIndex);
  return {
    plan,
    advice: suggest(body.conditions, plan, existing),
    checkedAt: new Date().toISOString(),
    execution: "planner_only",
    maxTimeMS: EXPLAIN_MS,
    sampleDocumentsReturned: 0
  };
}
async function usage(input, connection = mongoose.connection, capture) {
  if (
    !input ||
    typeof input !== "object" ||
    !Object.keys(input).every(k => ["database", "collection", "cursor", "limit", "q"].includes(k))
  )
    deny();
  const { limit, offset } = explorer.page({ cursor: input.cursor, limit: input.limit || "10" });
  if (limit > 20 || offset > 100) deny();
  const database = explorer.validateDatabase(input?.database);
  const collection = documents.safeCollection(input?.collection);
  const { col } = await documents.target({ database, collection }, connection);
  const term = input.q ?? "";
  if (typeof term !== "string" || term.length > 100) deny();
  const available = await col.listIndexes({ maxTimeMS: EXPLAIN_MS }).toArray();
  const metadata = available
    .slice(0, MAX_INDEXES)
    .filter(index => index.name.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()));
  let counters,
    status = "available",
    reason = null,
    sampleState = "available";
  try {
    counters = await col.aggregate([{ $indexStats: {} }], { maxTimeMS: EXPLAIN_MS, allowDiskUse: false }).toArray();
  } catch (error) {
    if (
      error.code !== 13 &&
      error.codeName !== "Unauthorized" &&
      error.codeName !== "CommandNotSupported" &&
      error.code !== 115 &&
      error.code !== 303
    )
      throw error;
    counters = [];
    status = "unavailable";
    reason = "permission_or_server_support";
    sampleState = error.code === 13 || error.codeName === "Unauthorized" ? "permission" : "unavailable";
  }
  let sampled;
  if (capture && !offset && !term)
    sampled = await capture({
      database,
      collection,
      col,
      counters,
      state: sampleState
    });
  const byName = new Map(counters.slice(0, MAX_INDEXES).map(x => [x.name, x]));
  return {
    checkedAt: new Date().toISOString(),
    usageStatus: status,
    ...(sampled === undefined ? {} : { sampled }),
    reason,
    scope: "node_local",
    total: Math.min(metadata.length, MAX_INDEXES),
    nextCursor: offset + limit < Math.min(metadata.length, MAX_INDEXES) ? String(offset + limit) : null,
    items: metadata.slice(offset, Math.min(offset + limit, MAX_INDEXES)).map(index => {
      const entry = byName.get(index.name);
      const rawCount = entry?.accesses?.ops;
      const count =
        typeof rawCount === "number" && Number.isSafeInteger(rawCount) && rawCount >= 0
          ? rawCount
          : rawCount?.toNumber?.();
      const validCount = Number.isSafeInteger(count) && count >= 0;
      const since = entry?.accesses?.since;
      return {
        ...safeIndex(index),
        accesses: validCount ? count : null,
        since: since instanceof Date && Number.isFinite(since.getTime()) ? since.toISOString() : null
      };
    }),
    truncated: available.length > MAX_INDEXES
  };
}
module.exports = { scope, sensitive, inspectPlan, suggest, safeIndex, explain, usage };
