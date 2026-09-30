module.exports = host => {
  for (const name of ["ManagedFile"]) host.models[name] = require("./models/" + name)(host);
  host.service = require("./services/files")(host);
  const routes = require("./routers")(host);
  return { ...routes, removeData: () => host.models.ManagedFile.deleteMany({}) };
};
