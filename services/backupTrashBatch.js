"use strict";
const AppError = require("./appError");

function validate(items, key) {
  if (!Array.isArray(items) || !items.length || items.length > 50 || new Set(items.map(key)).size !== items.length)
    throw new AppError(400, "errors.validation");
}

// Run serially under the caller's backup lease. Only a known, item-specific
// refusal is safe to skip. Stop on lost ownership, audit or storage failures.
async function run(rows, purge, assert, report) {
  const items = [];
  for (const row of rows) {
    assert();
    const target = row.handle ? { id: row.id, handle: row.handle } : { id: row.id };
    try {
      await purge(row);
      items.push({ ...target, status: "purged" });
    } catch (error) {
      assert();
      if (!(error instanceof AppError) || ![404, 409].includes(error.statusCode)) throw error;
      items.push({ ...target, status: "blocked", reason: error.i18nKey });
    }
    await report?.(items);
  }
  return { items };
}
// Admit the task before returning 202. A dead worker is marked interrupted by
// Task Center. Never replay a destructive request from a stale session.
async function submit(req, info, work) {
  const tasks = require("./systemTasks");
  if (req.body?.background !== true) return tasks.observe(info, () => work());
  const task = await tasks.start(info);
  const total = info.total;
  const report = async items => {
    const row = items.at(-1);
    await task.update(
      { completed: items.length, total, unit: "items", stage: row.status + " " + row.id },
      row.reason || row.status
    );
  };
  async function execute() {
    try {
      const { items } = await work(report, task.assertLease);
      const blocked = items.filter(row => row.status === "blocked").length;
      await task.success(
        items.length - blocked + "/" + total,
        { result: items.map(({ id, status, reason }) => ({ id, status, reason })) },
        blocked ? "partial_success" : "success"
      );
      return { items };
    } catch (error) {
      await task.fail(error).catch(() => {});
      return { failed: true, reason: error.i18nKey || "errors.internal" };
    }
  }
  // Keep the ordinary response for fast completions. Long operations continue
  // independently and report via the existing private task channel.
  const finished = execute();
  const result = await Promise.race([finished, new Promise(resolve => setTimeout(resolve, 300).unref())]);
  if (result?.failed) throw new AppError(409, result.reason);
  if (result) return result;
  void finished
    .then(outcome => require("./realtime").emitLocalUser(info.actor, "backup:batch", { taskId: task.id, ...outcome }))
    .catch(() => {});
  return { taskId: task.id };
}
module.exports = { validate, run, submit };
