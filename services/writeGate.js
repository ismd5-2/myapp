const AppError = require("./appError");
const active = new Set();
async function middleware(req, res, next) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  // A drain racing with the asynchronous lock read must see this request.
  active.add(req);
  const finished = () => {
    active.delete(req);
    res.off("finish", finished);
    res.off("close", finished);
  };
  res.once("finish", finished);
  res.once("close", finished);
  try {
    const lock = await require("./operationLock").active();
    if (lock && ["restore", "backup"].includes(lock.kind)) throw new AppError(409, "admin.backup_busy");
    if (res.destroyed || res.writableEnded) return finished();
    next();
  } catch (error) {
    finished();
    next(error);
  }
}
async function drain(exclude) {
  const deadline = Date.now() + 30000;
  while ([...active].some(req => req !== exclude)) {
    if (Date.now() >= deadline) throw new AppError(409, "admin.backup_busy");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
module.exports = { middleware, drain };
