/** Restaurant code is imported only from an installed, enabled addon revision. */
module.exports = host => {
  const Menu = require("./models/Menu")(host);
  const Order = require("./models/Order")(host);
  const service = require("./services/restaurant")({ host, Menu, Order });
  const { api, publicPages, tables } = require("./routers/index")({ host, service });
  return {
    api,
    publicPages,
    tables,
    async init() {
      await Promise.all([Menu.init(), Order.init()]);
      await service.initialize();
    },
    stop: () => service.stop(),
    async removeData() {
      await Promise.all([Menu.deleteMany({}), Order.deleteMany({})]);
    }
  };
};
