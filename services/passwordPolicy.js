const AppError = require("./appError");
function assertNew(value) {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 72)
    throw new AppError(400, "auth.password_byte_limit");
  return value;
}
module.exports = { assertNew };
