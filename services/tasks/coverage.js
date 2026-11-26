"use strict";
const fs = require("node:fs");
const path = require("node:path");
const manifestPath = path.join(__dirname, "../../config/task-coverage.json");
const VALID_DISPOSITIONS = new Set(["full", "partial", "missing", "excluded", "not-implemented", "blocked"]);
function load() {
  try {
    return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT")
      return { activities: [], activityCount: 0, requiredCount: 110, auditCompleteness: "missing" };
    throw error;
  }
}
function auditPaths(manifest = load()) {
  const root = path.resolve(__dirname, "../..");
  const activities = Array.isArray(manifest.activities) ? manifest.activities : [];
  const resolvedPaths = new Set();
  const missingResolvedPaths = new Set();
  const invalidResolvedPaths = new Set();
  const unresolvedByReference = new Map();
  const unaccountedByReference = new Map();
  const invalidUnresolvedByReference = new Map();
  let referencesChecked = 0;
  for (const item of activities) {
    const refs = Array.isArray(item.sourceRefs) ? item.sourceRefs : [];
    const unresolved = Array.isArray(item.unresolvedSourceRefs) ? item.unresolvedSourceRefs : [];
    const resolved = Array.isArray(item.resolvedSourcePaths) ? item.resolvedSourcePaths : [];
    const resolvedBasenames = new Set();
    for (const candidate of resolved) {
      if (typeof candidate !== "string" || !candidate || path.isAbsolute(candidate)) {
        invalidResolvedPaths.add(String(candidate));
        continue;
      }
      const absolute = path.resolve(root, candidate);
      if (absolute === root || !absolute.startsWith(root + path.sep)) {
        invalidResolvedPaths.add(candidate);
        continue;
      }
      let stat = null;
      try {
        stat = fs.statSync(absolute);
      } catch {}
      if (!stat?.isFile()) {
        missingResolvedPaths.add(candidate);
        continue;
      }
      const normalized = path.relative(root, absolute).split(path.sep).join("/");
      resolvedPaths.add(normalized);
      resolvedBasenames.add(path.basename(normalized).toLowerCase());
    }
    for (const reference of unresolved) {
      if (typeof reference !== "string" || !reference || !refs.includes(reference)) {
        const key = String(reference);
        const affected = invalidUnresolvedByReference.get(key) || [];
        affected.push(item.id);
        invalidUnresolvedByReference.set(key, affected);
        continue;
      }
      const affected = unresolvedByReference.get(reference) || [];
      affected.push(item.id);
      unresolvedByReference.set(reference, affected);
    }
    for (const reference of refs) {
      referencesChecked++;
      if (unresolved.includes(reference)) continue;
      if (typeof reference !== "string" || !resolvedBasenames.has(path.basename(String(reference)).toLowerCase())) {
        const key = String(reference);
        const affected = unaccountedByReference.get(key) || [];
        affected.push(item.id);
        unaccountedByReference.set(key, affected);
      }
    }
  }
  const summarize = map =>
    [...map]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([reference, activityIds]) => ({
        reference,
        activityIds,
        activityCount: activityIds.length
      }));
  return {
    resolvedPathCount: resolvedPaths.size,
    referencesChecked,
    missingResolvedPaths: [...missingResolvedPaths].sort(),
    invalidResolvedPaths: [...invalidResolvedPaths].sort(),
    unresolvedReferences: summarize(unresolvedByReference),
    unaccountedSourceRefs: summarize(unaccountedByReference),
    invalidUnresolvedSourceRefs: summarize(invalidUnresolvedByReference)
  };
}
function validate(manifest = load()) {
  const errors = [];
  const activities = Array.isArray(manifest.activities) ? manifest.activities : [];
  const pathAudit = auditPaths(manifest);
  if (activities.length !== 110 || manifest.activityCount !== activities.length || manifest.requiredCount !== 110)
    errors.push("coverage_count_mismatch");
  for (const path of pathAudit.missingResolvedPaths) errors.push("coverage_source_path_missing:" + path);
  for (const path of pathAudit.invalidResolvedPaths) errors.push("coverage_source_path_invalid:" + path);
  for (const item of pathAudit.unaccountedSourceRefs) errors.push("coverage_source_ref_unaccounted:" + item.reference);
  for (const item of pathAudit.invalidUnresolvedSourceRefs)
    errors.push("coverage_unresolved_source_ref_invalid:" + item.reference);
  if (manifest.sourceReferenceCount !== pathAudit.referencesChecked)
    errors.push("coverage_source_reference_count_mismatch");
  if (manifest.resolvedSourcePathCount !== pathAudit.resolvedPathCount)
    errors.push("coverage_resolved_source_path_count_mismatch");
  const ids = new Set();
  const kinds = new Set();
  for (const item of activities) {
    if (!/^(BK|UP|DB|IF|ST|SR|EM|AD|OT)\d{2}$/.test(item.id || ""))
      errors.push("coverage_id_invalid:" + String(item.id));
    if (ids.has(item.id)) errors.push("coverage_id_duplicate:" + item.id);
    ids.add(item.id);
    if (!/^[a-z][a-z0-9_.:-]{1,119}$/.test(item.kind || "")) errors.push("coverage_kind_invalid:" + item.id);
    if (kinds.has(item.kind)) errors.push("coverage_kind_duplicate:" + item.kind);
    kinds.add(item.kind);
    if (!VALID_DISPOSITIONS.has(item.disposition)) errors.push("coverage_disposition_invalid:" + item.id);
    if (!Array.isArray(item.sourceRefs) || item.sourceRefs.length === 0)
      errors.push("coverage_evidence_missing:" + item.id);
    if (!Array.isArray(item.acceptance) || item.acceptance.length === 0)
      errors.push("coverage_acceptance_missing:" + item.id);
    if (item.disposition === "excluded" && !item.reason) errors.push("coverage_exclusion_reason_missing:" + item.id);
  }
  return {
    valid: errors.length === 0,
    errors,
    count: activities.length,
    pathAudit,
    dispositionCounts: activities.reduce(
      (out, item) => ((out[item.disposition] = (out[item.disposition] || 0) + 1), out),
      {}
    )
  };
}
function publicSummary() {
  const manifest = load();
  const validation = validate(manifest);
  const activities = manifest.activities || [];
  const byGroup = {};
  for (const item of activities) {
    const group = item.id.slice(0, 2);
    byGroup[group] ||= { total: 0, full: 0, partial: 0, missing: 0, blocked: 0, excluded: 0, notImplemented: 0 };
    byGroup[group].total++;
    const key = item.disposition === "not-implemented" ? "notImplemented" : item.disposition;
    if (Object.hasOwn(byGroup[group], key)) byGroup[group][key]++;
  }
  return {
    schemaVersion: manifest.schemaVersion,
    baseline: manifest.baseline,
    auditCompleteness: manifest.auditCompleteness,
    runtimeVerified: manifest.runtimeVerified === true,
    total: validation.count,
    dispositionCounts: validation.dispositionCounts,
    byGroup,
    validation: { valid: validation.valid, errors: validation.errors },
    limitations: manifest.limitations || []
  };
}
function detail(id) {
  const manifest = load();
  return (manifest.activities || []).find(item => item.id === id || item.kind === id) || null;
}
module.exports = { load, validate, auditPaths, publicSummary, detail, VALID_DISPOSITIONS };
