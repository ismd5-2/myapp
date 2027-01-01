"use strict";

window.renderStudioSystemPages = ({
  allowed,
  button,
  changed,
  content,
  getDraft,
  el,
  field,
  input,
  selectPage,
  request,
  runScripts,
  showPreview,
  systemSelection
}) => {
  content.append(el("p", App.t("system_studio.help"), "text-gray-600"));
  const selector = el("select", "", "form-select");
  selector.dataset.systemPageSelect = "1";
  for (const key of Object.keys(getDraft().systemPages)) {
    const option = el("option", App.t(["system_studio", key].join(".")));
    option.value = key;
    option.selected = key === systemSelection;
    selector.append(option);
  }
  selector.onchange = () => {
    selectPage(selector.value);
  };
  field(App.t("system_studio.page"), selector);
  const pageKey = systemSelection;
  getDraft().systemPages[pageKey] = {
    mode: "safe",
    html: "{{authContent}}",
    css: "",
    js: "",
    ...getDraft().systemPages[pageKey]
  };
  // Save/undo replaces the draft object; callbacks must use the current page.
  const item = () => getDraft().systemPages[pageKey];
  field(
    App.t("frontend.layout_editor.enable_custom_content"),
    input(item().enabled, value => (item().enabled = value), "checkbox")
  );
  field(
    App.t("system_studio.accent"),
    input(item().accent, value => (item().accent = value), "color")
  );
  const layout = el("select", "", "form-select");
  for (const value of ["split", "center"]) {
    const option = el("option", App.t(["system_studio", value].join(".")));
    option.value = value;
    option.selected = item().layout === value;
    layout.append(option);
  }
  layout.disabled = !allowed("layout.write");
  layout.onchange = () => {
    item().layout = layout.value;
    changed();
  };
  field(App.t("system_studio.layout"), layout);
  for (const lang of ["vi", "en"]) {
    const group = el("fieldset", "", "border rounded p-5 mb-5");
    group.append(el("legend", lang.toUpperCase(), "fs-5 fw-bold float-none w-auto px-2"));
    for (const key of ["title", "description", "content"]) {
      const control =
        key === "title"
          ? input(item()[key][lang], value => (item()[key][lang] = value))
          : el("textarea", "", "form-control");
      if (key !== "title") {
        control.rows = key === "content" ? 6 : 3;
        control.value = item()[key][lang];
        control.disabled = !allowed("layout.write");
        control.oninput = () => {
          item()[key][lang] = control.value;
          changed();
        };
      }
      control.dataset.systemField = key + ":" + lang;
      field(App.t(["system_studio", key].join(".")), control, group);
    }
    content.append(group);
  }
  const deep = el("fieldset", "", "border rounded p-5 mb-5");
  deep.dataset.systemDeepEditor = "1";
  deep.append(el("legend", App.t("system_studio.deep_title"), "fs-5 fw-bold float-none w-auto px-2"));
  deep.append(el("p", App.t("system_studio.deep_help"), "text-gray-600"));
  const fullMode = input(
    item().mode === "full",
    value => {
      item().mode = value ? "full" : "safe";
    },
    "checkbox"
  );
  fullMode.dataset.systemFullMode = "1";
  fullMode.disabled = !allowed("layout.code") || !allowed("layout.write");
  field(App.t("system_studio.deep_enable"), fullMode, deep);
  for (const type of ["html", "css", "js"]) {
    const editor = el("textarea", "", "form-control font-monospace fs-7");
    editor.rows = type === "html" ? 14 : 9;
    editor.spellcheck = false;
    editor.value = item()[type];
    editor.dataset.systemCode = type;
    editor.readOnly = !allowed("layout.code") || !allowed("layout.write");
    editor.oninput = () => {
      item()[type] = editor.value;
      changed();
    };
    field(App.t(["system_studio", "code_" + type].join(".")), editor, deep);
    if (allowed("layout.code") && allowed("layout.write")) {
      deep.append(
        button(App.t("system_studio.format_check"), async () => {
          const formatted = await request("/format", { type, code: editor.value });
          item()[type] = formatted.code;
          editor.value = formatted.code;
          changed();
          App.toast(App.t("system_studio.syntax_ok"));
        })
      );
    }
  }
  content.append(deep);
  if (allowed("layout.code"))
    content.append(
      button(App.t("system_studio.script_preview"), async () => {
        if (!(await App.confirm(App.t("system_studio.script_preview_confirm")))) return;
        runScripts.checked = true;
        await showPreview(false, false);
      })
    );
  content.append(button(App.t("frontend.layout_editor.appearance_preview"), () => showPreview(false, true)));
};
