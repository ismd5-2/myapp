const AppError = require("../appError");
const Settings = require("../../models/SupportSettings");
const User = require("../../models/User");
const permissions = require("../permissionEngine");

const DEFAULTS = {
  inApp: { mode: "all", users: [] },
  email: { mode: "all", users: [] },
  escalation: { mode: "all", users: [] },
  replyHours: 24,
  autoCloseDays: 7,
  categories: [
    { id: "account", vi: "Tài khoản", en: "Account", assignees: [] },
    { id: "technical", vi: "Kỹ thuật", en: "Technical", assignees: [] },
    { id: "other", vi: "Khác", en: "Other", assignees: [] }
  ],
  templates: []
};

const isId = value => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const isStaff = user =>
  Boolean(
    user &&
    ["admin", "moderator"].includes(user.role) &&
    user.status === "active" &&
    user.active !== false &&
    user.permissions?.login !== false &&
    permissions.can(user, "support.write")
  );

async function get() {
  const stored = await Settings.findById("support").lean();
  return { ...DEFAULTS, ...stored?.values };
}
async function staff() {
  const users = await User.find({
    role: { $in: ["admin", "moderator"] },
    status: "active",
    active: { $ne: false },
    "permissions.login": { $ne: false }
  })
    .select("name email role status active permissions settings language")
    .sort({ name: 1, _id: 1 })
    .lean();
  return users.filter(isStaff);
}
function recipients(team, rule) {
  return rule.mode === "all" ? team : team.filter(user => rule.users.includes(String(user._id)));
}
function bad() {
  throw new AppError(400, "errors.validation");
}
function text(value, max) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) bad();
  return value.trim();
}
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) bad();
  return value;
}
function validate(input, team, previous) {
  if (!input || typeof input !== "object" || Array.isArray(input)) bad();
  const allowed = new Set(team.map(user => String(user._id)));
  const users = (values, retained = []) => {
    if (!Array.isArray(values) || values.length > 200) bad();
    const keep = new Set(retained);
    return [
      ...new Set(
        values.map(value => {
          if (!isId(value) || (!allowed.has(value) && !keep.has(value))) bad();
          return value;
        })
      )
    ];
  };
  const rule = (value, old) => {
    if (!value || !["all", "selected"].includes(value.mode)) bad();
    const ids = value.mode === "all" ? [] : users(value.users, old.users);
    if (value.mode === "selected" && !ids.some(id => allowed.has(id))) bad();
    return { mode: value.mode, users: ids };
  };
  if (!Array.isArray(input.categories) || !input.categories.length || input.categories.length > 30) bad();
  const previousCategories = new Map(previous.categories.map(item => [item.id, item]));
  const categories = input.categories.map(item => {
    if (!item || typeof item.id !== "string" || !/^[a-z][a-z0-9-]{0,29}$/.test(item.id)) bad();
    return {
      id: item.id,
      vi: text(item.vi, 70),
      en: text(item.en, 70),
      assignees: users(item.assignees ?? [], previousCategories.get(item.id)?.assignees)
    };
  });
  if (new Set(categories.map(item => item.id)).size !== categories.length) bad();
  if (!Array.isArray(input.templates) || input.templates.length > 50) bad();
  const templates = input.templates.map(item => ({
    label: text(item?.label, 100),
    text: text(item?.text, 10000),
    language: ["en", "vi"].includes(item?.language) ? item.language : bad()
  }));
  return {
    inApp: rule(input.inApp, previous.inApp),
    email: rule(input.email, previous.email),
    escalation: rule(input.escalation, previous.escalation),
    replyHours: integer(input.replyHours, 1, 720),
    autoCloseDays: integer(input.autoCloseDays, 1, 90),
    categories,
    templates
  };
}
function publicCategories(settings) {
  return settings.categories.map(({ id, vi, en }) => ({ id, vi, en }));
}
function publicStaff(team) {
  return team.map(({ _id, name, role }) => ({ id: String(_id), name, role }));
}
async function inspect(team = null) {
  team ||= await staff();
  const settings = await get();
  const preview = {};
  for (const key of ["inApp", "email", "escalation"]) preview[key] = publicStaff(recipients(team, settings[key]));
  return { settings, preview, staff: publicStaff(team) };
}
async function save(req, input) {
  const team = await staff();
  const previous = await get();
  const settings = validate(input, team, previous);
  await require("../audit").transaction(
    req,
    { action: "support.settings", resource: "support", target: "routing" },
    async ({ session }) => {
      await Settings.updateOne({ _id: "support" }, { $set: { values: settings } }, { session, upsert: true });
    }
  );
  return inspect(team);
}

module.exports = { get, staff, isStaff, isId, recipients, publicCategories, publicStaff, inspect, save };
