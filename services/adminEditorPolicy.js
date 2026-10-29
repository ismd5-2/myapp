"use strict";
const context = new (require("node:async_hooks").AsyncLocalStorage)();
const unlimited = () => context.getStore()?.unlimited === true;
const run = (user, callback) => context.run({ unlimited: user?.role === "admin" }, callback);
const stored = callback => context.run({ unlimited: true }, callback);
const cap = value => (unlimited() ? Infinity : value);
module.exports = { unlimited, run, stored, cap };
