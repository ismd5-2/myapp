/** Instantiate checked-in addon factories for isolated service tests; production loads only installed ZIPs. */
const path = require("node:path");
const native = require("../../services/addons/native");
const contexts = new Map();
function context(id) {
  if (!contexts.has(id))
    contexts.set(id, native.context({ _id: id }, path.resolve(__dirname, "../../examples/addons", id)));
  return contexts.get(id);
}
function model(id, name) {
  const host = context(id);
  return (host.models[name] ||= require(`../../examples/addons/${id}/models/${name}`)(host));
}
function service(id, name) {
  const host = context(id);
  if (id === "qr-studio") for (const name of ["AddonQrCode", "AddonQrScan", "AddonQrFile"]) model(id, name);
  if (id === "file-manager") model(id, "ManagedFile");
  return require(`../../examples/addons/${id}/services/${name}`)(host);
}
module.exports = { context, model, service };
