"use strict";
const net = require("node:net");
const tls = require("node:tls");
const fs = require("node:fs");
const AppError = require("../appError");
const { host } = require("./policy");
const socketPath = "/run/realtime-ops/control.sock";
const actions = ["start", "stop", "status", "upgrade", "rollback"];
function installed() {
  try {
    return fs.statSync(socketPath).isSocket();
  } catch {
    return false;
  }
}
function checkTls() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: true });
    function fail() {
      socket.destroy();
      reject(new AppError(503, "rt.tlsFailed"));
    }
    socket.setTimeout(4500, fail);
    socket.once("error", fail);
    socket.once("secureConnect", () => {
      const expires = Date.parse(socket.getPeerCertificate().valid_to);
      if (!(expires > Date.now() + 86400000)) return fail();
      socket.end();
      resolve({ expires, latency: Date.now() - started });
    });
  });
}
async function execute(action) {
  if (!actions.includes(action)) throw new AppError(400, "errors.validation");
  const tlsInfo = action === "stop" ? null : await checkTls();
  if (!installed()) {
    if (action === "status" && require("./metrics").status().online) return tlsInfo;
    throw new AppError(503, "rt.noOperator");
  }
  await new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    function fail() {
      socket.destroy();
      reject(new AppError(503, "rt.operatorFailed"));
    }
    socket.setTimeout(105000, fail);
    socket.once("error", fail);
    socket.once("connect", () => socket.write(action + "\n"));
    let response = "";
    socket.on("data", chunk => {
      response += chunk;
      if (response.length > 32) fail();
    });
    socket.on("end", () => (response === "ok" ? resolve() : fail()));
  });
  return tlsInfo;
}
module.exports = { execute, installed, checkTls };
