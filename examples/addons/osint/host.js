/** One package owns five isolated tool controllers and their lifecycle. */
const createTool = require("./osint");
module.exports = host => {
  const api = host.express.Router();
  const Migration = host.model("Migration", new host.mongoose.Schema({ _id: String, copiedAt: Date }));
  const tools = ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"].map(name => {
    const controller = createTool(host, name);
    api.use("/tools/" + name, controller.api);
    return controller;
  });
  let timer;
  return {
    api,
    async init() {
      for (const tool of tools) await tool.init();
      timer = host.services.cron.every(10, async () => {
        for (const tool of tools) await tool.reconcile();
      });
    },
    async stop() {
      if (timer) host.services.cron.clear(timer);
      await Promise.all(tools.map(tool => tool.stop()));
    },
    async removeData() {
      await Promise.all([...tools.map(tool => tool.removeData()), Migration.deleteMany({})]);
    }
  };
};
