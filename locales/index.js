"use strict";

const fs = require("node:fs");
const path = require("node:path");

function loadDictionary(lang) {
  const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), "utf8"));
  const dictionary = read(`${lang}.json`);
  const cache = read(`cache/${lang}.json`);
  const blocklist = read(`url-blocklist/${lang}.json`);
  Object.assign(dictionary.frontend.core_platform, cache.frontend.core_platform);
  Object.assign(dictionary.admin_ops, cache.admin_ops);
  dictionary.core_help.cache = cache.core_help.cache;
  Object.assign(dictionary.url_blocklist, blocklist.url_blocklist);
  dictionary.system_guide.defense.steps += `\n${blocklist.guideSteps}`;
  const cloudflare = read(`cloudflare-manager/${lang}.json`);
  Object.assign(dictionary.cloudflare_manager, cloudflare.messages);
  Object.assign(dictionary.core_help.cloudflare, cloudflare.help);
  return dictionary;
}

module.exports = loadDictionary;
