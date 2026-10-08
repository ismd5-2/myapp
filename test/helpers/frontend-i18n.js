const i18n = require("../../services/i18n");
/** Include only translations actually referenced by the UI under test. */
function localizedSource(source) {
  const labels = [...source.matchAll(/App\.t\("([^"]+)"/g)].map(([, key]) => {
    if (!i18n.has("vi", key) || !i18n.has("en", key)) throw new Error("Missing UI key: " + key);
    return "\n/* i18n " + key + ": " + i18n.translate("vi", key) + " | " + i18n.translate("en", key) + " */";
  });
  return source + labels.join("");
}
const frontendApp = {
  t: (key, vars) => i18n.translate("vi", key, vars),
  escapeHtml: value =>
    String(value ?? "").replace(
      /[&<>"']/g,
      char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
    ),
  refreshTranslations: async () => {}
};
module.exports = { localizedSource, frontendApp };
