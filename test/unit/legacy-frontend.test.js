const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");

test("container.ejs is the active Metronic shell", () => {
  const layout = read("views/themes/default/container.ejs");
  assert.match(layout,/id="kt_app_body"/);
  assert.match(layout,/plugins\/global\/plugins\.bundle\.css/);
  assert.match(layout,/include\('header\/content'\)/);
  assert.match(layout,/systemData\.render_content/);
});

test("active legacy shell contains no banking or obsolete crypto references", () => {
  const text=["views/themes/default/container.ejs","views/themes/default/header/navbar.ejs","public/js/scripts.js"].map(read).join("\n").toLowerCase();
  for(const term of ["techcombank","vietcombank","mbbank","jsencrypt","crypto-js"]) assert.equal(text.includes(term),false,term);
});

test("legacy UI asset bundles are shipped",()=>{
  for(const p of ["public/plugins/global/plugins.bundle.css","public/plugins/global/plugins.bundle.js","public/css/style.bundle.css","public/css/custom.css"]) assert.equal(fs.existsSync(path.join(root,p)),true,p);
});
