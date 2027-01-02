// Imported by both Nginx configurations. Only HTML error locations read this
// variable. Use a fixed local directory, never a URI or an upstream value.
import fs from "fs";

function active(r) {
  try {
    const root = r.variables.ismd5_update_root;
    if (!root) return "0";
    const stat = fs.lstatSync(root + "/locales/runtime/.managed-production-update");
    const age = Date.now() - stat.mtimeMs;
    if (!(stat.isFile() && stat.mtimeMs > 0 && age >= -5000 && age < 90000)) return "0";
    // A rollback can check out an older tree without the static update page.
    const page = root + "/deploy/error-pages/updating.html";
    if (!fs.lstatSync(page).isFile()) return "0";
    fs.accessSync(page, fs.constants.R_OK);
    return "1";
  } catch (error) {
    return "0";
  }
}

export default { active };
