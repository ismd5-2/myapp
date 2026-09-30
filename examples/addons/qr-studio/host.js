module.exports = host => {
  for (const name of ["AddonQrCode", "AddonQrScan", "AddonQrFile"])
    host.models[name] = require("./models/" + name)(host);
  host.service = require("./services/qrStudio")(host);
  const routes = require("./routers")(host);
  return { ...routes, removeData: host.service.removeAddon };
};
