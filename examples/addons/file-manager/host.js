module.exports = host => {
  for (const name of ["ManagedFile", "ManagedUpload"]) host.models[name] = require("./models/" + name)(host);
  host.service = require("./services/files")(host);
  host.uploads = require("./services/uploads")(host);
  const routes = require("./routers")(host);
  let cleaner;
  return {
    ...routes,
    init() {
      cleaner = host.services.cron.every(300, task => host.uploads.cleanup(task));
    },
    stop() {
      if (cleaner) host.services.cron.clear(cleaner);
    },
    async removeData() {
      await host.models.ManagedFile.deleteMany({});
      await host.models.ManagedUpload.deleteMany({});
      await host.uploads.drop();
    }
  };
};
