"use strict";
const createSiteTime = require("../public/js/site-time");
module.exports = createSiteTime(() => ({
  timeZone: globalThis.configs?.site_time_zone,
  dateTimeFormat: globalThis.configs?.site_date_time_format
}));
