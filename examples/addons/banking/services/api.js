"use strict";
const { BankingError } = require("./validation");
module.exports = (options = {}) => {
  const http = options.http || require("./http")();
  const tcb = require("./banks/tcb")(http.request, options.tcb);
  const vcb = require("./banks/vcb")(http.request);
  const mb = require("./banks/mb")(http.request);
  let stopped = false;
  return {
    async call(settings, bank, operation, payload = {}) {
      if (stopped) throw new BankingError("disabled", 503);
      if (!["tcb", "mb", "vcb"].includes(bank)) throw new BankingError("unsupported", 409);
      if (!settings?.enabled) throw new BankingError("api_disabled", 409);
      return (bank === "tcb" ? tcb : bank === "mb" ? mb : vcb).call(settings, operation, payload);
    },
    cancelLogin: tcb.cancel,
    async stop() {
      stopped = true;
      http.stop();
      await tcb.stop();
    }
  };
};
