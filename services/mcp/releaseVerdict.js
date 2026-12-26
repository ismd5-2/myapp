"use strict";
function verdict(proof, timeline, threshold, target) {
  const { before, after, item } = timeline || {};
  if (!proof || proof.expectedSha !== target || !target || !item?.success || item.sha !== target) return "incomplete";
  if (proof.state === "mismatch" || proof.state === "unready") return "regression";
  const valid = w =>
    w && !w.limited && w.samples > 0 && w.reporters === proof.expectedReporters && Number.isFinite(w.ratePct);
  if (proof.state !== "verified" || !valid(before) || !valid(after)) return "incomplete";
  return after.ratePct - before.ratePct > threshold ? "regression" : "healthy";
}
module.exports = verdict;
