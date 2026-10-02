/**
 * Native host for a real composite utility.
 * Legacy component code is packaged inside one installed addon; scoped hosts keep
 * old Mongo collection/public-share namespaces so migration does not lose data.
 */
module.exports = parent => {
  const composition = require("./compose.json");
  const instances = [];
  const api = parent.express.Router();
  const result = { api };

  const safeModelKey = (legacyId, name) =>
    (legacyId.replace(/-/g, "_") + "_" + name).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 49);

  function scopedHost(legacyId) {
    const manager = {
      ...parent.services.manager,
      get: id => parent.services.manager.get(id === legacyId ? parent.id : id)
    };
    return {
      ...parent,
      id: legacyId,
      parentId: parent.id,
      directory: parent.directory + "/components/" + legacyId,
      models: { User: parent.models.User },
      services: { ...parent.services, manager },
      modelName(name) {
        return parent.modelName(safeModelKey(legacyId, name));
      },
      model(name, schema, collection) {
        return parent.model(
          safeModelKey(legacyId, name),
          schema,
          collection || "addon_" + legacyId + "_" + String(name).toLowerCase()
        );
      }
    };
  }

  for (const member of composition.members) {
    if (member.native === false) continue;
    const childHost = scopedHost(member.id);
    const factory = require("./components/" + member.id + "/host.js");
    const instance = factory(childHost);
    if (!instance || typeof instance !== "object") throw new Error("Invalid composite member: " + member.id);
    instances.push({ member, instance });
    if (instance.api) api.use(member.mount || "/" + member.id, instance.api);
    for (const route of member.public || []) {
      if (!instance[route.export]) throw new Error("Missing public export for " + member.id);
      result[route.as] = instance[route.export];
    }
  }

  result.init = async () => {
    for (const { instance } of instances) await instance.init?.();
  };
  result.stop = async () => {
    for (const { instance } of [...instances].reverse()) await instance.stop?.();
  };
  result.removeData = async () => {
    for (const { instance } of instances) await instance.removeData?.();
    return true;
  };

  return result;
};
