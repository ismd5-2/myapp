"use strict";
// Producers never import the dispatcher or wait for a provider.
const { EventEmitter } = require("node:events");
const events = new EventEmitter();
function emit(name, payload) {
  events.emit(name, payload);
}
const change = owner => emit("changed", owner);
const telegram = new EventEmitter();
for (const event of ["task", "personal", "monitor", "alert"])
  events.on(event, value => {
    if (value?.topic !== "addon") telegram.emit(event, value);
  });
module.exports = {
  events,
  emit,
  change,
  telegram: {
    events: telegram,
    emit: (name, payload) => telegram.emit(name, payload),
    change: owner => telegram.emit("changed", owner)
  }
};
