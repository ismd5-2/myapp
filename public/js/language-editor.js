"use strict";
/** Form-based translation editor. Keys and variables come from the server schema. */
window.renderLanguageEditor = async (panel, vi) => {
  const tr = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    return element;
  };
  const request = async (path = "", options = {}) => (await App.request("/api/admin/languages" + path, options)).data;
  let schema = await request("/schema");
  const root = node("section");
  root.dataset.languageEditor = "1";
  panel.replaceChildren(root);
  let items = schema.languages,
    selected = null,
    values = {},
    dirty = false,
    page = 0,
    saving = false;
  const pageSize = 25;
  const toolbar = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-5");
  toolbar.append(node("h2", tr("Quản lý ngôn ngữ", "Manage languages"), "fs-2 mb-0"));
  const button = (text, action, cls = "btn btn-sm btn-light") => {
    const element = node("button", text, cls);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  };
  const list = node("div", "", "d-flex flex-column gap-3 mb-7");
  const form = node("form", "", "border rounded p-4 p-md-6");
  const heading = node("h3", "", "fs-3 mb-5");
  const metadata = node("div", "", "row g-4 mb-5");
  const field = (caption, control, target = metadata, cls = "col-md-6") => {
    const wrap = node("label", "", cls);
    wrap.append(node("span", caption, "form-label d-block"), control);
    target.append(wrap);
  };
  const code = node("input", "", "form-control");
  code.required = true;
  code.pattern = "[a-z]{2}";
  code.maxLength = 2;
  code.placeholder = "vi, en, fr…";
  code.dataset.languageCode = "1";
  const name = node("input", "", "form-control");
  name.required = true;
  name.maxLength = 80;
  name.dataset.languageName = "1";
  field(tr("Mã ngôn ngữ (2 chữ cái)", "Language code (2 letters)"), code);
  field(tr("Tên hiển thị", "Display name"), name);
  const copy = node("select", "", "form-select");
  const emptyCopy = node("option", tr("Không sao chép", "Do not copy"));
  emptyCopy.value = "";
  copy.append(emptyCopy);
  const copyWrap = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-5");
  field(tr("Sao chép bản dịch từ", "Copy translations from"), copy, copyWrap, "flex-grow-1");
  const copyButton = button(
    tr("Sao chép", "Copy"),
    async () => {
      if (!copy.value || saving) return;
      if (
        dirty &&
        !(await App.confirm(
          tr("Thay bản dịch đang nhập bằng bản sao?", "Replace your current translations with a copy?")
        ))
      )
        return;
      values = { ...items.find(item => item.code === copy.value).values };
      dirty = true;
      draw();
    },
    "btn btn-sm btn-light-primary"
  );
  copyWrap.append(copyButton);
  const tools = node("div", "", "row g-3 mb-5");
  const search = node("input", "", "form-control");
  search.type = "search";
  search.placeholder = tr("Tìm nội dung hoặc khóa bản dịch…", "Search text or translation keys…");
  search.dataset.translationSearch = "1";
  const filter = node("select", "", "form-select");
  for (const [value, title] of [
    ["all", tr("Tất cả bản dịch", "All translations")],
    ["missing", tr("Chưa nhập bản dịch", "Empty translations")]
  ]) {
    const option = node("option", title);
    option.value = value;
    filter.append(option);
  }
  const source = node("select", "", "form-select");
  for (const [value, title] of [
    ["vi", "Tiếng Việt"],
    ["en", "English"]
  ]) {
    const option = node("option", title);
    option.value = value;
    source.append(option);
  }
  field(tr("Tìm kiếm", "Search"), search, tools, "col-md-6");
  field(tr("Hiển thị", "Show"), filter, tools, "col-md-3");
  field(tr("Văn bản tham khảo", "Reference text"), source, tools, "col-md-3");
  const hint = node(
    "p",
    tr(
      "Để trống để dùng bản dịch dự phòng. Các khóa chỉ đọc; giữ nguyên những biến được ghi dưới ô nhập.",
      "Leave a translation empty to use its fallback. Keys are read-only; preserve the variables listed below each input."
    ),
    "text-muted fs-7"
  );
  const counter = node("p", "", "text-muted fs-7");
  counter.setAttribute("aria-live", "polite");
  const rows = node("div", "", "d-flex flex-column gap-4");
  rows.dataset.translationRows = "1";
  const pagination = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 my-5");
  const status = node("span", "", "text-muted fs-7");
  const previous = button(tr("Trang trước", "Previous"), () => {
    page--;
    draw();
  });
  const next = button(tr("Trang sau", "Next"), () => {
    page++;
    draw();
  });
  pagination.append(previous, status, next);
  const actions = node("div", "", "d-flex justify-content-end gap-3 mt-5");
  const save = node("button", tr("Lưu ngôn ngữ", "Save language"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.languageSave = "1";
  const cancel = button(tr("Hủy thay đổi", "Cancel changes"), async () => {
    if (saving || !(await canDiscard())) return;
    open(selected ? items.find(item => item.code === selected) : null);
  });
  actions.append(cancel, save);
  form.append(heading, metadata, copyWrap, hint, tools, counter, rows, pagination, actions);
  root.append(toolbar, list, form);

  async function canDiscard() {
    return (
      !dirty ||
      (await App.confirm(
        tr("Bạn có thay đổi chưa lưu. Bỏ các thay đổi này?", "You have unsaved changes. Discard them?")
      ))
    );
  }
  function updateCounter() {
    counter.textContent =
      tr("Đã nhập", "Filled") +
      ": " +
      schema.keys.filter(item => values[item.key]?.trim()).length +
      "/" +
      schema.keys.length;
  }
  function draw() {
    const query = search.value.trim().toLowerCase();
    const matching = schema.keys.filter(
      item =>
        (filter.value !== "missing" || !values[item.key]?.trim()) &&
        [item.key, item.vi, item.en, values[item.key] || ""].some(text => text.toLowerCase().includes(query))
    );
    page = Math.max(0, Math.min(page, Math.ceil(matching.length / pageSize) - 1));
    updateCounter();
    rows.replaceChildren();
    for (const item of matching.slice(page * pageSize, (page + 1) * pageSize)) {
      const card = node("div", "", "bg-light rounded p-4");
      card.append(
        node("div", item.key, "text-muted fs-8 mb-2 text-break"),
        node("p", item[source.value], "fw-semibold mb-3 text-break")
      );
      const input = node("textarea", "", "form-control");
      input.rows = 2;
      input.maxLength = 10000;
      input.dataset.translationKey = item.key;
      input.value = values[item.key] || "";
      input.placeholder = item[selected === "en" ? "en" : "vi"];
      const check = () => {
        const actual = [...new Set([...input.value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map(match => match[1]))].sort();
        const valid = !input.value.trim() || JSON.stringify(actual) === JSON.stringify(item.variables);
        input.setCustomValidity(
          valid ? "" : tr("Giữ nguyên các biến: ", "Preserve these variables: ") + item.variables.join(", ")
        );
        input.classList.toggle("is-invalid", !valid);
        return valid;
      };
      input.addEventListener("input", () => {
        values[item.key] = input.value;
        dirty = true;
        updateCounter();
        check();
      });
      check();
      const wrap = node("label", "", "d-block");
      wrap.append(node("span", tr("Bản dịch", "Translation"), "form-label"), input);
      card.append(wrap);
      if (item.variables.length)
        card.append(
          node(
            "div",
            tr("Giữ nguyên: ", "Preserve: ") + item.variables.map(value => "{{" + value + "}}").join(" · "),
            "form-text text-break"
          )
        );
      rows.append(card);
    }
    if (!matching.length)
      rows.append(node("p", tr("Không có bản dịch phù hợp.", "No matching translations."), "text-muted"));
    previous.disabled = saving || page === 0;
    next.disabled = saving || (page + 1) * pageSize >= matching.length;
    status.textContent =
      tr("Trang", "Page") + " " + (page + 1) + "/" + Math.max(1, Math.ceil(matching.length / pageSize));
  }
  function open(item) {
    form.hidden = false;
    keyForm.hidden = true;
    selected = item?.code || null;
    values = { ...item?.values };
    dirty = false;
    page = 0;
    code.value = item?.code || "";
    code.disabled = Boolean(item);
    name.value = item?.name || "";
    heading.textContent = item
      ? tr("Sửa ngôn ngữ: ", "Edit language: ") + item.name
      : tr("Thêm ngôn ngữ", "Add language");
    source.value = selected === "vi" ? "en" : "vi";
    search.value = "";
    filter.value = "all";
    copy.value = "";
    draw();
  }
  function drawList() {
    list.replaceChildren();
    while (copy.options.length > 1) copy.remove(1);
    for (const item of items) {
      const option = node("option", item.name);
      option.value = item.code;
      copy.append(option);
      const row = node(
        "div",
        "",
        "d-flex flex-wrap justify-content-between align-items-center gap-3 border rounded p-4"
      );
      row.append(
        node(
          "span",
          item.name +
            " (" +
            item.code +
            ")" +
            (item.code === schema.defaultLanguage ? tr(" · Mặc định", " · Default") : "")
        )
      );
      row.append(
        App.actionMenu(
          [
            {
              label: tr("Sửa", "Edit"),
              action: async () => {
                if (!saving && (await canDiscard())) {
                  open(item);
                  name.focus();
                }
              }
            },
            { divider: true },
            {
              label: tr("Xóa", "Delete"),
              danger: true,
              action: async () => {
                if (
                  saving ||
                  !(await canDiscard()) ||
                  !(await App.confirm(tr("Xóa ngôn ngữ ", "Delete language ") + item.name + "?"))
                )
                  return;
                try {
                  await request("/" + item.code, { method: "DELETE" });
                  items = items.filter(value => value.code !== item.code);
                  drawList();
                  open(null);
                  App.toast(tr("Đã xóa ngôn ngữ.", "Language deleted."));
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            }
          ],
          { label: tr("Thao tác", "Actions") }
        )
      );
      list.append(row);
    }
  }
  toolbar.append(
    button(
      tr("Thêm ngôn ngữ", "Add language"),
      async () => {
        if (!saving && (await canDiscard())) {
          open(null);
          code.focus();
        }
      },
      "btn btn-sm btn-primary"
    )
  );
  const keyForm = node("form", "", "border rounded p-4 p-md-6 mb-6");
  keyForm.hidden = true;
  keyForm.dataset.languageKeyForm = "1";
  const key = node("input", "", "form-control");
  key.required = true;
  key.maxLength = 160;
  key.pattern = "[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)*";
  key.placeholder = "system";
  key.dataset.newTranslationKey = "1";
  const keyFields = node("div", "", "row g-4 mb-5");
  const keySave = node("button", tr("Lưu key và bản dịch", "Save key and translations"), "btn btn-sm btn-primary");
  keySave.type = "submit";
  keyForm.append(node("h3", tr("Thêm key bản dịch", "Add translation key"), "fs-3 mb-5"));
  field(tr("Key mới", "New key"), key, keyForm, "d-block mb-4");
  keyForm.append(
    node(
      "p",
      tr(
        "Nhập bản dịch cho từng ngôn ngữ. Key phải duy nhất; nhập ít nhất một bản dịch và giữ cùng các biến {{...}}.",
        "Enter translations for each language. Use a unique key, at least one translation and matching {{...}} variables."
      ),
      "text-muted fs-7"
    ),
    keyFields,
    keySave
  );
  keyForm.append(
    button(
      tr("Hủy", "Cancel"),
      async () => {
        if (saving || !(await canDiscard())) return;
        keyForm.hidden = true;
        form.hidden = false;
        open(selected ? items.find(item => item.code === selected) : null);
      },
      "btn btn-sm btn-light ms-3"
    )
  );
  root.insertBefore(keyForm, form);
  toolbar.append(
    button(
      tr("Thêm key bản dịch", "Add translation key"),
      async () => {
        if (saving || !(await canDiscard())) return;
        open(selected ? items.find(item => item.code === selected) : null);
        form.hidden = true;
        keyForm.hidden = false;
        key.value = "";
        keyFields.replaceChildren();
        for (const item of items) {
          const input = node("textarea", "", "form-control");
          input.rows = 2;
          input.maxLength = 10000;
          input.dataset.newKeyLanguage = item.code;
          input.placeholder = item.code === "vi" ? "Việt Nam" : item.code === "en" ? "Vietnam" : "";
          field(item.name + " (" + item.code + ")", input, keyFields);
        }
        key.focus();
      },
      "btn btn-sm btn-light-primary"
    )
  );
  keyForm.addEventListener("input", () => {
    dirty = true;
  });
  keyForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !keyForm.reportValidity()) return;
    saving = true;
    const controls = [...keyForm.querySelectorAll("input, textarea, button")];
    controls.forEach(input => {
      input.disabled = true;
    });
    try {
      await request("/keys", {
        method: "POST",
        body: {
          key: key.value,
          translations: [...keyFields.querySelectorAll("textarea")].map(input => ({
            code: input.dataset.newKeyLanguage,
            value: input.value
          }))
        }
      });
      const fresh = await request("/schema");
      if (!root.isConnected) return;
      schema = fresh;
      items = fresh.languages;
      keyForm.hidden = true;
      form.hidden = false;
      drawList();
      const added = key.value.trim();
      open(items.find(item => item.code === selected) || items[0]);
      search.value = added;
      draw();
      App.toast(tr("Đã thêm key và bản dịch.", "Key and translations added."));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saving = false;
      controls.forEach(input => {
        input.disabled = false;
      });
      draw();
    }
  });
  code.addEventListener("input", () => {
    code.value = code.value.toLowerCase();
    dirty = true;
  });
  name.addEventListener("input", () => {
    dirty = true;
  });
  for (const control of [search, filter, source])
    control.addEventListener(control === search ? "input" : "change", () => {
      page = 0;
      draw();
    });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving) return;
    // Check every row, including values on filtered or paginated-out pages.
    const invalid = schema.keys.find(item => {
      const value = values[item.key] || "";
      const vars = [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map(match => match[1]))].sort();
      return value.trim() && JSON.stringify(vars) !== JSON.stringify(item.variables);
    });
    if (invalid) {
      search.value = invalid.key;
      filter.value = "all";
      page = 0;
      draw();
      rows.querySelector("textarea").focus();
      rows.querySelector("textarea").reportValidity();
      App.toast(tr("Kiểm tra biến trong bản dịch: ", "Check variables in translation: ") + invalid.key, true);
      return;
    }
    if (!form.reportValidity()) return;
    saving = true;
    save.disabled = true;
    save.textContent = tr("Đang lưu…", "Saving…");
    // Keep inputs stable while the request is in flight without losing edit/create state.
    for (const input of form.querySelectorAll("input, textarea, select, button"))
      input.dataset.wasDisabled = input.disabled ? "1" : "0";
    for (const input of form.querySelectorAll("input, textarea, select, button")) input.disabled = true;
    try {
      const item = await request(selected ? "/" + selected : "", {
        method: selected ? "PUT" : "POST",
        body: {
          code: code.value,
          name: name.value,
          translations: schema.keys.map(item => ({ key: item.key, value: values[item.key] || "" }))
        }
      });
      const fresh = await request("/schema");
      items = fresh.languages;
      schema = fresh;
      if (!root.isConnected) return;
      drawList();
      open(items.find(value => value.code === item.code));
      App.toast(tr("Đã lưu ngôn ngữ.", "Language saved."));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saving = false;
      for (const input of form.querySelectorAll("input, textarea, select, button"))
        input.disabled = input.dataset.wasDisabled === "1";
      code.disabled = Boolean(selected);
      save.disabled = false;
      save.textContent = tr("Lưu ngôn ngữ", "Save language");
      draw();
    }
  });
  drawList();
  open(items[0] || null);
};
