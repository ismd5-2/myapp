"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const tasks = require("../../services/tasks");
const review = require("../../services/tasks/restoreReview");
const dispatch = require("../../services/recoveryDispatch");

// These legacy fixtures keep testing admin features after they restore their
// scratch databases. Exercise the same review and release as a real operator.
module.exports = async function reviewRestoredQueues(user) {
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
  assert.ok(["app_ci", "app_ci_studio"].includes(mongoose.connection.name));
  assert.equal(user.role, "admin");
  assert.equal(await dispatch.held(), true);
  const req = { user, ip: "127.0.0.1", get: () => "" };
  try {
    await tasks.init({ runOnStart: true });
    const marker = await review.notice();
    req.body = { boundary: marker.lastAttemptAt.toISOString(), reviewed: true };
    await review.acknowledge(req);
    assert.equal(await dispatch.held(), true);
    const state = await dispatch.summary(await review.notice(), user);
    assert.equal(state.canRelease, true);
    req.body = { boundary: state.boundary, counts: state.counts, confirmed: true, reviewedExternal: true };
    await dispatch.resume(req);
    assert.equal(await dispatch.held(), false);
  } finally {
    await tasks.stop();
  }
};
