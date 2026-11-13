"use strict";
function unknown(error) {
  if (error?.deliveryOutcome === "unknown") return true;
  if (
    !error ||
    error.responseCode ||
    ["EAUTH", "EENVELOPE", "EMESSAGESUPPRESSED", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"].includes(error.code) ||
    error.syscall === "connect"
  )
    return false;
  return (
    /DATA/i.test(String(error.command || "")) ||
    (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "ECONNRESET", "EPIPE"].includes(error.code) &&
      !/^(AUTH|EHLO|HELO|STARTTLS)$/i.test(String(error.command || "")))
  );
}
module.exports = { unknown };
