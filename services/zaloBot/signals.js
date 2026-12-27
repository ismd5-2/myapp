"use strict";
// Producers never import the dispatcher or wait for a provider.
const { EventEmitter } = require("node:events");
const events = new EventEmitter();
function emit(name, payload) {
  events.emit(name, payload);
}
const change = owner => emit("changed", owner);
module.exports = { events, emit, change };
