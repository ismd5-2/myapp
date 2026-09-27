const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const configured = String(process.env.LOG_LEVEL || (process.env.NODE_ENV === "production" ? "info" : "debug")).toLowerCase();
const threshold = LEVELS[configured] || LEVELS.info;

function serializeError(error) {
  if (!error) return undefined;
  return {
    name: error.name,
    message: error.message,
    stack: process.env.NODE_ENV === "production" ? undefined : error.stack,
    code: error.code
  };
}

function write(level, message, meta = {}) {
  if (LEVELS[level] < threshold) return;
  const payload = { time: new Date().toISOString(), level, message, ...meta };
  if (payload.error instanceof Error) payload.error = serializeError(payload.error);
  const line = JSON.stringify(payload);
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

module.exports = {
  debug: (message, meta) => write("debug", message, meta),
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta),
  child(base = {}) {
    return {
      debug: (message, meta = {}) => write("debug", message, { ...base, ...meta }),
      info: (message, meta = {}) => write("info", message, { ...base, ...meta }),
      warn: (message, meta = {}) => write("warn", message, { ...base, ...meta }),
      error: (message, meta = {}) => write("error", message, { ...base, ...meta })
    };
  }
};
