"use strict";

// Shared, fail-closed contract for Admin → System and Advanced System.
// The list of required guides is discovered from the actual menu registrations,
// never from a manually maintained whitelist.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const loadDictionary = require("../locales");

const root = path.resolve(__dirname, "..");
const systemFields = ["purpose", "prerequisites", "controls", "steps", "scenario", "verification", "errors", "safety"];
const coreFields = [
  "summary",
  "prepare",
  "controls",
  "states",
  "steps",
  "scenario",
  "check",
  "fix",
  "checklist",
  "warning"
];

function readProject() {
  const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
  return {
    admin: read("admin-assets/js/admin.js"),
    navigation: read("admin-assets/js/admin-navigation.js"),
    core: read("admin-assets/js/core-platform.js"),
    system: read("admin-assets/js/admin/system.js"),
    systemGuide: read("admin-assets/js/system-guide.js"),
    coreGuide: read("admin-assets/js/core-platform-guide.js"),
    vi: loadDictionary("vi"),
    en: loadDictionary("en")
  };
}

function extractEntries(source, expression, section) {
  const match = source.match(expression);
  if (!match) throw new Error(section + ": không tìm được danh sách tab thực tế (menu registration changed)");
  const entries = [...match[1].matchAll(/\[\s*"([A-Za-z0-9_-]+)"\s*,/g)].map(item => item[1]);
  if (!entries.length || new Set(entries).size !== entries.length) {
    throw new Error(section + ": danh sách tab trống hoặc trùng ID");
  }
  return entries;
}

function lines(value) {
  return value
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean).length;
}

function verifyContent(errors, lang, section, id, guide, keys, checks) {
  if (!guide || typeof guide !== "object" || Array.isArray(guide)) {
    errors.push(lang + " " + section + "." + id + ": thiếu hướng dẫn của chức năng mới");
    return;
  }
  for (const key of keys) {
    const value = guide[key];
    const name = lang + " " + section + "." + id + "." + key;
    if (typeof value !== "string" || value.trim().length < 40) {
      errors.push(name + ": thiếu nội dung chi tiết (ít nhất 40 ký tự)");
      continue;
    }
    if (/^(?:todo|tbd|placeholder|coming soon|đang cập nhật|chưa có hướng dẫn)[\s.!]*$/i.test(value.trim())) {
      errors.push(name + ": không chấp nhận nội dung placeholder");
    }
  }
  for (const [field, minimum] of Object.entries(checks)) {
    if (typeof guide[field] === "string" && lines(guide[field]) < minimum) {
      errors.push(lang + " " + section + "." + id + "." + field + ": cần ít nhất " + minimum + " ý/bước riêng");
    }
  }
  if (typeof guide.scenario === "string" && guide.scenario.trim().length < 110) {
    errors.push(lang + " " + section + "." + id + ".scenario: cần ví dụ thực tế tối thiểu 110 ký tự");
  }
}

function checkAdminGuides(project = readProject()) {
  const errors = [];
  const system = extractEntries(project.admin, /system:\s*\{\s*tabs:\s*\[([\s\S]*?)\]\s*\}/, "Hệ Thống").filter(
    id => id !== "systemGuide"
  );
  const advanced = extractEntries(
    project.core,
    /const tabs = \[([\s\S]*?)\]\.filter\(\(\[, , grant\]\) => has\(grant\)\)/,
    "Hệ Thống Nâng Cao"
  ).filter(id => id !== "guide");

  // No hiding additional tabs by appending them outside the registered menu.
  const corePushes = [...project.core.matchAll(/\btabs\.(?:push|unshift|splice)\s*\(/g)];
  if (corePushes.length !== 1 || !project.core.includes('tabs.push(["guide"')) {
    errors.push("Hệ Thống Nâng Cao: mọi tab mới phải nằm trong const tabs; chỉ tab guide được thêm sau khi lọc quyền");
  }
  if (/\bgroups\.system\.tabs\.(?:push|unshift|splice)\s*\(/.test(project.admin)) {
    errors.push("Hệ Thống: thêm chức năng vào groups.system.tabs, không chèn ngầm sau khi tạo menu");
  }

  const viewRegistry = project.admin.match(/const viewModules = \{([\s\S]*?)\n    \};/);
  if (!viewRegistry) errors.push("Hệ Thống: không xác định được viewModules");
  for (const id of system) {
    const viewPattern = new RegExp('(?:^|\\n)\\s*(?:"' + id + '"|' + id + ")\\s*:", "m");
    if (viewRegistry && !viewPattern.test(viewRegistry[1])) {
      errors.push("Hệ Thống." + id + ": chưa đăng ký renderer trong viewModules");
    }
  }

  const grantsMatch = project.admin.match(/const corePlatformGrants = ([\s\S]*?);/);
  let parentGrants = [];
  if (grantsMatch) {
    try {
      const context = { window: {}, URLSearchParams, location: { search: "" } };
      vm.runInNewContext(project.navigation || "", context, { timeout: 1000 });
      parentGrants = vm.runInNewContext(
        "(() => { const value = " + grantsMatch[1] + "; return typeof value === 'function' ? value() : value; })()",
        context,
        { timeout: 1000 }
      );
      if (!Array.isArray(parentGrants)) throw new Error("invalid_parent_grants");
    } catch {
      errors.push("Hệ Thống Nâng Cao: không xác định được quyền menu cha từ navigation metadata");
    }
  }
  const coreTabBlock = project.core.match(/const tabs = \[([\s\S]*?)\]\.filter\(\(\[, , grant\]\) => has\(grant\)\)/);
  const declaredCore = coreTabBlock
    ? [...coreTabBlock[1].matchAll(/\[\s*"([A-Za-z0-9_-]+)"\s*,\s*App\.t\("[^"]+"\)\s*,\s*"([^"]+)"\s*\]/g)]
    : [];
  if (declaredCore.length !== advanced.length) {
    errors.push("Hệ Thống Nâng Cao: mỗi tab cần nhãn i18n và grant dạng khai báo tĩnh");
  }
  for (const item of declaredCore) {
    if (item[1] !== "assistant" && !parentGrants.includes(item[2])) {
      errors.push("Hệ Thống Nâng Cao." + item[1] + ": grant " + item[2] + " chưa cho phép hiện menu cha core");
    }
  }

  if (
    !project.admin.includes('parentTab(viewId) === "system" && viewId !== "systemGuide"') ||
    !project.admin.includes('App.t("system_guide.open")') ||
    !project.admin.includes("systemGuideTopics: groups.system.tabs.filter")
  ) {
    errors.push("Hệ Thống: thiếu cơ chế tự gắn nút hướng dẫn theo quyền cho mọi tab");
  }
  if (
    !project.core.includes('helpButton.addEventListener("click"') ||
    !project.core.includes('url.searchParams.set("guide", current)') ||
    !project.core.includes('const available = tabs.filter(([tab]) => tab !== "guide")')
  ) {
    errors.push("Hệ Thống Nâng Cao: thiếu nút hướng dẫn tự động theo coreTab và quyền");
  }
  if (
    !project.systemGuide.includes("App.navigate") ||
    !project.coreGuide.includes("App.navigate") ||
    /innerHTML|insertAdjacentHTML/.test(project.systemGuide + project.coreGuide)
  ) {
    errors.push("Hướng dẫn: chỉ sử dụng App.navigate và textContent (không HTML injection)");
  }

  for (const language of ["vi", "en"]) {
    const dictionary = project[language];
    if (!dictionary || !dictionary.system_guide || !dictionary.core_help) {
      errors.push(language + ": thiếu namespace system_guide hoặc core_help");
      continue;
    }
    for (const id of system) {
      verifyContent(errors, language, "system_guide", id, dictionary.system_guide[id], systemFields, {
        controls: 3,
        steps: 6,
        verification: 3,
        errors: 3
      });
    }
    for (const id of advanced) {
      verifyContent(errors, language, "core_help", id, dictionary.core_help[id], coreFields, {
        controls: 4,
        states: 4,
        steps: 8,
        fix: 3,
        checklist: 4
      });
    }
  }
  if (errors.length) throw new Error("ADMIN_GUIDES_REQUIRED:\n- " + errors.join("\n- "));
  return { system: system.length, advanced: advanced.length, locales: ["vi", "en"] };
}

if (require.main === module) {
  try {
    const result = checkAdminGuides();
    process.stdout.write(
      "OK: Admin guides " +
        result.system +
        " System + " +
        result.advanced +
        " Advanced System, fully documented in vi/en with contextual navigation\n"
    );
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}

module.exports = { checkAdminGuides, readProject };
