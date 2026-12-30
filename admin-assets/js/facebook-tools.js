"use strict";
window.renderFacebookTools = ({
  area,
  item,
  catalog,
  revision,
  initial,
  close,
  signal,
  live,
  t,
  el,
  box,
  button,
  note
}) => {
  const title = item.label + " · " + item.account;
  const form = el("form", "", "card card-flush channel-card channel-editor");
  form.autocomplete = "off";
  const active = () => live() && form.isConnected;
  const head = box("d-flex flex-wrap align-items-center justify-content-between gap-3");
  const profile = box("min-w-0 text-break");
  profile.append(el("h4", t("fbTools"), "mb-2"), el("div", title, "fw-semibold text-gray-700"));
  const back = button("fbBack", "light", close, "arrow-left");
  head.append(profile, back);
  const label = el("label", t("fbOperation"), "form-label");
  const list = el("select", "", "form-select form-select-solid");
  list.id = label.htmlFor = "fb-operation";
  list.dataset.control = "select2";
  const groups = new Map();
  const visible = catalog.filter(op => item.e2ee || op.group !== "bridge");
  for (const op of visible) {
    if (!groups.has(op.group)) {
      const group = el("optgroup");
      group.label = t("fbGroup_" + op.group);
      groups.set(op.group, group);
      list.append(group);
    }
    groups.get(op.group).append(new Option(t("fbOp_" + op.name), op.name));
  }
  list.value = initial || "health";
  const picker = box("min-w-0");
  picker.append(label, list);
  const fields = el("fieldset", "", "channel-fields");
  const footer = box("channel-footer d-flex flex-wrap align-items-center justify-content-between gap-3");
  const submit = button("fbRun", "primary");
  submit.type = "submit";
  const status = el("span", "", "text-gray-700 fw-semibold fs-7");
  status.setAttribute("role", "status");
  footer.append(status, submit);
  const info = box("min-w-0");
  const output = box("min-w-0");
  output.dataset.fbResult = "";
  form.append(head, note("fbToolsHint", "info"), picker, info, fields, footer, output);
  area.append(form);
  let operation,
    busy = false;
  function addField(spec) {
    const { name, type, optional } = spec;
    const container = box("min-w-0");
    const check = type === "checkbox";
    const label = el("label", t("fbField_" + name), "form-label text-break" + (!check && !optional ? " required" : ""));
    const input = el(type === "select" ? "select" : type === "textarea" ? "textarea" : "input");
    input.id = label.htmlFor = "fb-arg-" + name;
    input.name = name;
    input.className = "form-control form-control-solid";
    input.required = !optional && !check;
    if (check) {
      input.type = "checkbox";
      input.className = "form-check-input";
      container.classList.add("form-check", "form-check-custom", "form-switch", "gap-3");
    } else if (type === "select") {
      input.dataset.control = "select2";
      input.className = "form-select form-select-solid";
      for (const option of spec.options) input.append(new Option(option, option));
    } else if (type === "file") {
      input.type = "file";
      const photo = ["goImage", "secureImage"].includes(operation.name);
      if (photo || operation.name === "upload") {
        if (photo) input.accept = ".jpg,.jpeg,.png,.webp";
        const preview = box("mt-2 text-break fs-7");
        preview.setAttribute("aria-live", "polite");
        container.append(preview);
        input.onchange = async () => {
          preview.replaceChildren();
          input.setCustomValidity("");
          const file = input.files[0];
          if (!file) return;
          try {
            const value = await picture(file, spec.max, photo);
            if (!value || !input.isConnected || file !== input.files[0]) return;
            const image = el("img", "", "rounded mw-100 mh-200px");
            image.alt = App.t("zalo.photoPreview");
            image.src = value.src;
            preview.append(image);
          } catch (err) {
            if (!input.isConnected || file !== input.files[0]) return;
            input.setCustomValidity(err.message);
            preview.textContent = err.message;
          }
        };
      }
    } else if (type === "number") {
      input.type = "number";
      input.min = spec.min;
      input.max = spec.max;
      input.step = name === "timestamp" ? "1" : "any";
    } else {
      if (type === "textarea") input.dataset.uiAutosize = "";
      if (type === "id") {
        input.pattern = "[1-9][0-9]{0,24}";
        input.inputMode = "numeric";
      }
      if (spec.max) {
        input.maxLength = spec.max;
        input.dataset.uiMaxlength = "";
      }
    }
    container.append(label, input);
    if (optional) container.append(el("div", t("fbOptional"), "form-text"));
    fields.append(container);
  }
  function build() {
    if (busy) return;
    operation = visible.find(op => op.name === list.value);
    App.ui.unmount(fields);
    fields.replaceChildren();
    info.replaceChildren();
    output.replaceChildren();
    if (operation.name === "conversations") info.append(note("fbChatsHint", "info"));
    else if (operation.group === "inbox") info.append(note("fbWatchHint", "info"));
    if (operation.group === "bridge") info.append(note("fbGoHint", "info"));
    if (operation.write) info.append(note("fbWriteHint"));
    for (const field of operation.fields) addField(field);
    status.textContent = t(operation.write ? "fbWrite" : "fbView");
    submit.className = "btn btn-sm btn-" + (operation.write ? "danger" : "primary");
    submit.textContent = t(operation.write ? "fbReview" : "fbRun");
    App.ui.mount(fields);
  }
  const photos = new WeakMap();
  async function picture(file, limit, required) {
    if (!photos.has(file)) photos.set(file, window.ZaloPhoto.prepare(file));
    const value = await photos.get(file).catch(err => {
      throw Error(App.t(["zalo", err.message].join(".")));
    });
    if (value?.bytes > limit) throw Error(t("fbFileLimit"));
    if (!value && required) throw Error(App.t("zalo.photoFormat"));
    return value;
  }
  async function fileValue(file, limit, name) {
    if (file && ["goImage", "secureImage", "upload"].includes(name)) {
      const photo = await picture(file, limit, name !== "upload");
      if (photo)
        return {
          name: "photo." + photo.media.format,
          mime: photo.src.slice(5, photo.src.indexOf(";")),
          data: photo.media.base64
        };
    }
    if (!file?.size || file.size > limit) throw Error(t("fbFileLimit"));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error(t("fbBadOperation")));
      reader.onload = () =>
        resolve({ name: file.name, mime: file.type || "application/octet-stream", data: reader.result.split(",")[1] });
      reader.readAsDataURL(file);
    });
  }
  async function valuesFor(op) {
    const values = {};
    for (const spec of op.fields) {
      const input = form.elements.namedItem(spec.name);
      const value = input.value.trim();
      if (spec.optional && !value) continue;
      switch (spec.type) {
        case "checkbox":
          values[spec.name] = input.checked;
          break;
        case "file":
          values[spec.name] = await fileValue(input.files[0], spec.max, op.name);
          break;
        case "number":
          values[spec.name] = input.valueAsNumber;
          break;
        case "list":
          values[spec.name] = value
            .split(",")
            .map(v => v.trim())
            .filter(Boolean);
          break;
        default:
          values[spec.name] = value;
      }
    }
    return values;
  }
  function showChats(rows) {
    if (!rows.length) return output.append(note("fbNoChats", "info"));
    const chats = el("ul", "", "list-unstyled d-flex flex-column gap-3");
    for (const chat of rows) {
      const card = el("li", "", "border rounded p-4 d-flex align-items-center justify-content-between flex-wrap gap-3");
      const identity = box("min-w-0 text-break");
      const kind = t(chat.isGroup ? "fbGroupChat" : "fbDirectChat");
      identity.append(
        el("div", chat.name || kind, "fw-bold text-gray-900"),
        el("div", kind + " · " + chat.thread, "fs-7 text-gray-600")
      );
      card.append(identity);
      if (chat.allowed) {
        const choose = name => {
          if (busy || !active()) return;
          list.value = name;
          window.jQuery?.(list).trigger("change.select2");
          build();
          const watch = name === "watch";
          const target = form.elements.namedItem(chat.isGroup || watch ? "thread" : "peer");
          target.value = chat.thread;
          if (watch) form.elements.namedItem("isGroup").checked = chat.isGroup;
          info.prepend(el("div", (chat.name || kind) + " · " + chat.thread, "fw-semibold text-break mb-3"));
          (form.elements.namedItem("text") || target).focus();
        };
        const buttons = box("d-flex flex-wrap gap-2");
        const compose = chat.isGroup ? "sendGroup" : "send";
        buttons.append(button("fbCompose", "light-primary", () => choose(compose), "message-text"));
        if (item.e2ee && !chat.isGroup)
          buttons.append(
            App.actionMenu(
              [
                { label: t("fbOp_secureSend"), action: () => choose("secureSend") },
                { label: t("fbOp_watch"), action: () => choose("watch") }
              ],
              { label: t("actions") }
            )
          );
        else buttons.append(button("fbOp_watch", "light", () => choose("watch")));
        card.append(buttons);
      } else card.append(el("span", t("fbRestricted"), "badge badge-light-warning text-wrap"));
      chats.append(card);
    }
    output.append(chats);
  }
  function showResult(name, raw) {
    output.replaceChildren(el("h5", t("fbOp_" + name), "mt-4 mb-3 text-break"));
    if (name === "download") {
      const blob = new Blob([Uint8Array.from(atob(raw), c => c.charCodeAt(0))], { type: "application/octet-stream" });
      output.append(
        button(
          "fbDownload",
          "light-primary",
          () => {
            const link = el("a");
            link.href = URL.createObjectURL(blob);
            link.download = "messenger.bin";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
          },
          "file-down"
        )
      );
      return;
    }
    const value = JSON.parse(raw);
    if (name === "conversations") return showChats(value);
    const result = el(
      "pre",
      JSON.stringify(value, null, 2),
      "bg-light text-gray-900 p-4 rounded fs-7 text-break overflow-auto"
    );
    result.style.whiteSpace = "pre-wrap";
    result.style.maxHeight = "28rem";
    output.append(result);
  }
  list.onchange = build;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!active() || busy || !form.reportValidity()) return;
    busy = true;
    const op = operation;
    fields.disabled = submit.disabled = list.disabled = back.disabled = true;
    output.replaceChildren();
    try {
      const values = await valuesFor(op);
      if (!active()) return;
      if (op.write) {
        const details = op.fields
          .filter(f => Object.hasOwn(values, f.name))
          .map(f => {
            const value = values[f.name];
            const text =
              f.type === "file" ? value.name : f.type === "checkbox" ? t(value ? "fbYes" : "fbNo") : String(value);
            return t("fbField_" + f.name) + " — " + text.slice(0, 120) + (text.length > 120 ? "…" : "");
          });
        if (
          !(await App.confirm([title, t("fbOp_" + op.name), ...details, t("fbConfirmWrite")].join("\n"))) ||
          !active()
        )
          return;
      }
      if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !active()) return;
      status.textContent = t("fbProcessing");
      const body = { slot: item.slot, revision, name: op.name, confirmed: op.write, values };
      const response = await App.request("/api/admin/core/mcp/facebook/operations", { method: "POST", signal, body });
      if (!active()) return;
      showResult(op.name, response.data.output);
      if (op.write) App.toast(t("fbOperationResult"));
    } catch (error) {
      if (active()) App.toast(error.message || t("fbUncertain"), true);
    } finally {
      busy = false;
      fields.disabled = submit.disabled = list.disabled = back.disabled = false;
      status.textContent = t(op.write ? "fbWrite" : "fbView");
    }
  });
  App.ui.mount(form);
  build();
  form.scrollIntoView({ block: "start" });
  if (initial === "conversations") form.requestSubmit();
};
