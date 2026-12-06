"use strict";
const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const AppError = require("../appError");
const operationLock = require("../operationLock");
const MAX_DEPTH = 8;
const MAX_NODES = 100;
function id(value) {
  if (!mongoose.Types.ObjectId.isValid(String(value || ""))) throw new AppError(400, "errors.validation");
  return new mongoose.Types.ObjectId(String(value));
}
async function validateEdges(taskId, dependencyIds = []) {
  const root = id(taskId);
  if (!Array.isArray(dependencyIds) || dependencyIds.length > MAX_NODES) throw new AppError(400, "errors.validation");
  const targets = [...new Set(dependencyIds.map(value => String(id(value))))];
  if (targets.includes(String(root)))
    throw Object.assign(new AppError(400, "errors.validation"), { code: "task_dependency_cycle" });
  const docs = await SystemTask.find({ _id: { $in: targets } })
    .select("_id resourceScope dependencyIds")
    .lean();
  if (docs.length !== targets.length) throw new AppError(404, "errors.not_found");
  const current = await SystemTask.findById(root).select("resourceScope").lean();
  if (!current) throw new AppError(404, "errors.not_found");
  if (docs.some(doc => current.resourceScope && doc.resourceScope && current.resourceScope !== doc.resourceScope))
    throw new AppError(403, "errors.forbidden");
  const visited = new Set();
  async function reaches(nodeId, depth, path) {
    if (String(nodeId) === String(root)) return true;
    if (depth > MAX_DEPTH || visited.size >= MAX_NODES)
      throw Object.assign(new AppError(400, "errors.validation"), { code: "task_dependency_graph_limit" });
    const key = String(nodeId);
    if (path.has(key)) throw Object.assign(new AppError(400, "errors.validation"), { code: "task_dependency_cycle" });
    if (visited.has(key)) return false;
    visited.add(key);
    const doc =
      docs.find(item => String(item._id) === key) || (await SystemTask.findById(nodeId).select("dependencyIds").lean());
    const nextPath = new Set(path);
    nextPath.add(key);
    for (const dependency of doc?.dependencyIds || []) if (await reaches(dependency, depth + 1, nextPath)) return true;
    return false;
  }
  for (const target of targets)
    if (await reaches(target, 0, new Set()))
      throw Object.assign(new AppError(400, "errors.validation"), { code: "task_dependency_cycle" });
  return targets.map(value => new mongoose.Types.ObjectId(value));
}
async function setDependencies(taskId, dependencyIds) {
  const root = id(taskId);
  return operationLock.run(
    "task-dependency-graph",
    async guard => {
      guard.assert();
      const deps = await validateEdges(root, dependencyIds);
      guard.assert();
      const current = await SystemTask.findById(root).select("version").lean();
      if (!current) throw new AppError(404, "errors.not_found");
      const versionFilter = Number.isFinite(Number(current.version))
        ? { version: Number(current.version) }
        : { version: { $exists: false } };
      const result = await SystemTask.updateOne(
        { _id: root, ...versionFilter },
        { $set: { dependencyIds: deps, version: (Number(current.version) || 1) + 1 } }
      );
      if (!result.matchedCount)
        throw Object.assign(new AppError(409, "errors.validation"), { code: "task_relation_contention" });
      const registry = require("./registry");
      await registry.recordEvent(root, {
        type: "task.dependencies_changed",
        safeMessage: "Task dependencies updated",
        metadataSafe: { dependencyCount: deps.length }
      });
      await registry.notify(root, "relation");
      return deps.map(String);
    },
    { key: "task-dependency-graph", busyMessage: "errors.task_relation_busy" }
  );
}
async function relations(taskId, { maxNodes = MAX_NODES, maxDepth = MAX_DEPTH, scope = {} } = {}) {
  const root = await SystemTask.findById(id(taskId)).select("_id parentTaskId dependencyIds").lean();
  if (!root) throw new AppError(404, "errors.not_found");
  const result = {
    parent: root.parentTaskId ? String(root.parentTaskId) : null,
    children: [],
    dependencies: [],
    truncated: false
  };
  const [children, dependencies] = await Promise.all([
    SystemTask.find({ $and: [scope, { parentTaskId: root._id }] })
      .select("_id")
      .sort({ createdAt: 1 })
      .limit(maxNodes + 1)
      .lean(),
    SystemTask.find({ $and: [scope, { _id: { $in: root.dependencyIds || [] } }] })
      .select("_id")
      .limit(maxNodes + 1)
      .lean()
  ]);
  result.children = children.slice(0, maxNodes).map(item => String(item._id));
  result.dependencies = dependencies.slice(0, maxNodes).map(item => String(item._id));
  result.truncated = children.length > maxNodes || dependencies.length > maxNodes || maxDepth < 1;
  return result;
}
module.exports = { validateEdges, setDependencies, relations, MAX_DEPTH, MAX_NODES };
