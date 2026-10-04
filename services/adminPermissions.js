/** Compatibility facade for the centralized Permission Engine. */
const engine = require("./permissionEngine");

module.exports = {
  get GRANTS() {
    return engine.grants();
  },
  can: engine.can,
  any: engine.any,
  normalize: engine.normalize,
  forRequest: engine.forRequest
};
