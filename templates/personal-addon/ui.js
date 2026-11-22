"use strict";

(() => {
  const root = document.querySelector('[data-addon-page="personal-addon"]');
  const mount = root?.querySelector("[data-addon-mount]");
  if (!mount || mount.dataset.ready) return;
  mount.dataset.ready = "1";

  const vi = root.dataset.lang === "vi";
  const form = document.createElement("form");
  form.className = "d-grid gap-3";
  const label = document.createElement("label");
  label.className = "form-label";
  label.textContent = vi ? "Văn bản" : "Text";
  const field = document.createElement("textarea");
  field.className = "form-control";
  field.maxLength = 2000;
  label.append(field);
  const mode = document.createElement("select");
  mode.className = "form-select";
  mode.setAttribute("aria-label", vi ? "Kiểu chuyển đổi" : "Conversion mode");
  mode.append(new Option(vi ? "Chữ hoa" : "Uppercase", "upper"), new Option(vi ? "Chữ thường" : "Lowercase", "lower"));
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "btn btn-primary";
  submit.textContent = vi ? "Chuyển đổi" : "Convert";
  const result = document.createElement("output");
  result.className = "text-break";
  form.append(label, mode, submit, result);
  mount.replaceChildren(form);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    result.textContent = "";
    try {
      const response = await App.request("/api/addons/personal-addon/run", {
        method: "POST",
        body: { text: field.value, mode: mode.value }
      });
      if (typeof response.data?.text !== "string") throw new Error("invalid_result");
      result.textContent = response.data.text;
    } catch {
      App.toast(vi ? "Không thể chuyển đổi văn bản." : "Could not convert the text.", true);
    } finally {
      submit.disabled = false;
    }
  });
})();
