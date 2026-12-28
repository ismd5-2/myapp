"use strict";

const fs = require("node:fs");
const path = require("node:path");

function loadDictionary(lang) {
  const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), "utf8"));
  const dictionary = read(`${lang}.json`);
  dictionary.request_failure = read(`request-failures/${lang}.json`);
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
  const recovery = read(`recovery-preparation/${lang}.json`);
  Object.assign(dictionary.backup_recovery, recovery.recovery);
  Object.assign(dictionary.frontend.task_center_v2, recovery.statuses);
  Object.assign(dictionary.admin, recovery.errors);
  dictionary.system_guide.backups.steps += `\n${recovery.backupGuide}`;
  const taskHeader = read(`task-center-header/${lang}.json`);
  dictionary.system_guide.tasks.controls += `\n${taskHeader.controls}`;
  const { guide, ...studio } = read(`workflow-studio/${lang}.json`);
  dictionary.core_help.githubCenter.controls += `\n${guide}`;
  Object.assign(dictionary.workflow_studio, studio);
  const mika = read("mika/" + lang + ".json");
  Object.assign(dictionary.mcp, mika.mcp);
  dictionary.mika = mika.messages;
  Object.assign(dictionary.android_agent, mika.android);
  dictionary.android_agent.guide += " " + mika.android.mikaGuide;
  const journey = read(`user-journey/${lang}.json`);
  Object.assign(dictionary.api_monitor_ui, journey.messages);
  for (const [field, value] of Object.entries(journey.help)) dictionary.core_help.apiMonitor[field] += `\n${value}`;
  const timeline = read(`change-timeline/${lang}.json`);
  Object.assign(dictionary.nc, timeline.messages);
  for (const [field, value] of Object.entries(timeline.help)) dictionary.core_help.incidents[field] += `\n${value}`;
  const map = read(`system-map/${lang}.json`);
  Object.assign(dictionary.vps, map.messages);
  for (const [field, value] of Object.entries(map.help)) dictionary.core_help.loadbalancer[field] += `\n${value}`;
  dictionary.language_catalog = read("language-catalog/" + lang + ".json");
  const zalo = read("zalo/" + lang + ".json");
  dictionary.zalo = zalo.messages;
  dictionary.egress.zalo = zalo.messages.title;
  dictionary.core_help.zalo = zalo.help;
  Object.assign(dictionary.mcp, zalo.mcp);
  dictionary.core_help.mcp.controls += "\n" + zalo.mcp.zalo_group_sendHint;
  for (const [field, value] of Object.entries(zalo.mcpHelp)) dictionary.core_help.mcp[field] += "\n" + value;
  const telegram = read("telegram/" + lang + ".json");
  // Common console labels and separate Telegram instructions. Preserve OTP commands.
  dictionary.telegram = { ...zalo.messages, ...telegram.messages, ...dictionary.telegram };
  dictionary.egress.telegram = telegram.messages.title;
  dictionary.core_help.telegram = telegram.help;
  Object.assign(dictionary.mcp, telegram.mcp);
  dictionary.core_help.mcp.controls += "\n" + telegram.mcp.telegram_group_sendHint;
  for (const [field, value] of Object.entries(telegram.mcpHelp)) dictionary.core_help.mcp[field] += "\n" + value;
  const facebook = read("facebook/" + lang + ".json");
  Object.assign(dictionary.mcp, facebook.mcp);
  dictionary.core_help.facebook = facebook.guide;
  for (const [field, value] of Object.entries(facebook.help)) dictionary.core_help.mcp[field] += "\n" + value;
  return dictionary;
}

module.exports = loadDictionary;
