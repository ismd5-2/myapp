"use strict";
/**
 * BK15: version diff preview between the current release and a restore target.
 *
 * Produces a structured summary of what a restore would change: changed/added/
 * removed source files, changed runtime paths, and migration differences. This
 * is a read-only preview used by the restore confirm flow so operators see the
 * impact before approving a destructive restore. The coordinator computes the
 * actual git diff; this module normalizes and classifies the result.
 */
const RUNTIME_DIRS = ["public/uploads", "public/custom", "addon-data", "locales/runtime"];

function classify(name) {
  if (name.startsWith("migrations/")) return "migration";
  if (name.startsWith("docker-compose.yml") || name.startsWith("deploy/")) return "compose";
  if (RUNTIME_DIRS.some(dir => name === dir || name.startsWith(dir + "/"))) return "runtime";
  return "source";
}

/**
 * Build a diff summary from a list of changed file names.
 * @param {string[]} changedFiles - file names from `git diff --name-status`.
 * @returns structured summary grouped by category.
 */
function summarize(changedFiles) {
  const summary = {
    source: { changed: [], added: [], removed: [] },
    runtime: { changed: [] },
    compose: { changed: [] },
    migration: { added: [], changed: [], removed: [] },
    total: 0
  };
  for (const file of changedFiles) {
    summary.total++;
    const category = classify(file);
    if (category === "migration") {
      // migrations are added forward, removed on rollback; treat as changed set
      summary.migration.changed.push(file);
    } else if (category === "runtime") {
      summary.runtime.changed.push(file);
    } else if (category === "compose") {
      summary.compose.changed.push(file);
    } else {
      summary.source.changed.push(file);
    }
  }
  summary.source.changedCount = summary.source.changed.length;
  summary.runtime.changedCount = summary.runtime.changed.length;
  summary.compose.changedCount = summary.compose.changed.length;
  summary.migration.changedCount = summary.migration.changed.length;
  return summary;
}

/**
 * Compare two migration manifests (arrays of {id, checksum}).
 * Returns added/removed/changed migration identifiers.
 */
function compareMigrations(current, target) {
  const currentMap = new Map(current.map(m => [m.id, m.checksum]));
  const targetMap = new Map(target.map(m => [m.id, m.checksum]));
  const added = [...targetMap.keys()].filter(id => !currentMap.has(id));
  const removed = [...currentMap.keys()].filter(id => !targetMap.has(id));
  const changed = [...targetMap.entries()]
    .filter(([id, checksum]) => currentMap.has(id) && currentMap.get(id) !== checksum)
    .map(([id]) => id);
  return { added, removed, changed };
}

module.exports = { summarize, compareMigrations, classify, RUNTIME_DIRS };
