"use strict";
// Only the chosen branch of a union and enabled optional objects are mounted.
// In particular, a recursive rich text object must not eagerly build its children.
window.telegramApiFields = (helpers, schema, host, method, preset = {}) => {
  const { t, el, box, button, select, field, caption } = helpers;
  const { methods, types } = schema;
  const error = key => {
    throw new Error(t("apiInvalid") + " · " + key);
  };
  const choice = (raw, key) => {
    if (key === "callback_query_mode") return ["default", "auto", "inline"];
    if (key === "inline_feedback_share_denominator") return ["0", "1", "10", "100", "1000"];
    if (key === "type" && method === "sendPoll" && raw === "String") return ["regular", "quiz"];
    if (key.endsWith("parse_mode")) return ["HTML", "MarkdownV2", "Markdown"];
    if (key === "style") return ["primary", "success", "danger"];
    if (key === "action" && method === "sendChatAction")
      return [
        "typing",
        "upload_photo",
        "record_video",
        "upload_video",
        "record_voice",
        "upload_voice",
        "upload_document",
        "choose_sticker",
        "find_location",
        "record_video_note",
        "upload_video_note"
      ];
    return null;
  };
  const mimeKeys = new Set([
    "media",
    "thumbnail",
    "cover",
    "photo",
    "video",
    "animation",
    "sticker",
    "document",
    "audio",
    "video_note",
    "voice",
    "live_photo"
  ]);
  const fits = (n, v) => {
    const obj = types[n];
    if (!obj) return false;
    if (Array.isArray(obj)) return obj.some(k => fits(k, v));
    return (
      v &&
      typeof v === "object" &&
      Object.keys(v).every(k => Object.hasOwn(obj, k)) &&
      Object.entries(obj).every(([k, f]) => !f.startsWith("!=") || f.slice(2) === v[k])
    );
  };
  const input = (node, key, raw, value, depth, needed) => {
    if (depth > 18) error(key);
    const [name, size] = raw.split("#");
    if (name.startsWith("=")) {
      el(node, "span", name.slice(1), "badge badge-light-info");
      return () => name.slice(1);
    }
    if (name === "True") {
      el(node, "span", "true", "badge badge-light-success");
      return () => true;
    }
    if (name.startsWith("[]")) {
      const list = box(node),
        rows = new Map();
      const add = v => {
        const row = box(list, "d-flex flex-column gap-2 p-3 border rounded min-w-0");
        button(
          row,
          t("apiRemove"),
          () => {
            rows.delete(row);
            row.remove();
          },
          "light-danger"
        );
        rows.set(row, input(row, key, name.slice(2), v, depth + 1, true));
      };
      if (Array.isArray(value)) value.forEach(add);
      else if (needed && depth < 5) add(undefined);
      button(node, t("apiAdd"), () => add(undefined));
      return files => Array.from(rows.values(), f => f(files));
    }
    if (name === "Boolean") {
      const n = select(
        node,
        [
          [true, t("apiYes")],
          [false, t("apiNo")]
        ],
        value ?? false
      );
      return () => n.value === "true";
    }
    const options = choice(name, key);
    if (options) {
      const n = select(
        node,
        options.map(v => [v, v]),
        value ?? options[0]
      );
      return () => (name === "Integer" ? Number(n.value) : n.value);
    }
    const union = Array.isArray(types[name])
      ? types[name]
      : name.includes("|") && !["Integer|String", "InputFile|String"].includes(name)
        ? name.split("|")
        : null;
    if (union) {
      const selected = union.find(k => fits(k, value)) || union[0];
      const n = select(
          node,
          union.map(k => [k, k]),
          selected
        ),
        sub = box(node);
      let read;
      function render(v) {
        sub.replaceChildren();
        read = input(sub, key, n.value, v, depth + 1, true);
      }
      n.addEventListener("change", () => render(undefined));
      render(value);
      return files => read(files);
    }
    if (Object.hasOwn(types, name)) return object(node, types[name], value || {}, depth + 1);
    const numeric = ["Integer", "Float"].includes(name);
    const secret = key.includes("token");
    const multiline = [
      "text",
      "caption",
      "description",
      "html",
      "markdown",
      "bio",
      "payload",
      "explanation",
      "provider_data",
      "question"
    ].includes(key);
    const n = field(node, "", value ?? "", secret ? "password" : multiline ? "textarea" : numeric ? "number" : "text");
    n.name = key;
    if (numeric) n.step = name === "Integer" ? "1" : "any";
    const upload = name.includes("InputFile") || (mimeKeys.has(key) && name === "String");
    if (size) {
      const max = Number.parseInt(size.split("-")[1], 10);
      if (!size.endsWith("b")) n.maxLength = max;
      const count = el(node, "small", "", "text-muted");
      const update = () =>
        (count.textContent =
          (size.endsWith("b") ? new TextEncoder().encode(n.value).length : Array.from(n.value).length) +
          " / " +
          max +
          (size.endsWith("b") ? " B" : ""));
      n.addEventListener("input", update);
      update();
    }
    let file;
    if (upload) {
      n.placeholder = t("apiFileHint");
      file = field(node, t("apiUpload"), "", "file");
      file.addEventListener("change", () => (n.disabled = !!file.files[0]));
      if (name === "InputFile") n.hidden = true;
    }
    return files => {
      if (file?.files[0]) {
        const f = file.files[0];
        if (!f.size || f.size > 52428800 || files.length >= 20) error(key);
        files.push(f);
        return "attach://f" + (files.length - 1);
      }
      if (numeric) {
        const x = Number(n.value);
        if (!n.value.trim() || !Number.isFinite(x) || (name === "Integer" && !Number.isSafeInteger(x))) error(key);
        return x;
      }
      if (name === "Integer|String" && /^-?\d+$/.test(n.value.trim())) {
        const x = Number(n.value);
        if (!Number.isSafeInteger(x)) error(key);
        return x;
      }
      if (name === "InputFile" || n.value.startsWith("attach://")) error(key);
      return n.value;
    };
  };
  function object(parent, def, values, depth) {
    const reads = new Map();
    const keys = Object.keys(def)
      .filter(
        k =>
          depth ||
          method !== "setWebhook" ||
          !["url", "certificate", "ip_address", "secret_token", "drop_pending_updates"].includes(k)
      )
      .filter(k => depth || method !== "deleteWebhook" || k !== "drop_pending_updates");
    let advanced;
    const main = k =>
      def[k].startsWith("!") ||
      Object.hasOwn(values, k) ||
      (!depth &&
        [
          "chat_id",
          "message_id",
          "caption",
          "parse_mode",
          "message_thread_id",
          "reply_markup",
          "name",
          "description",
          "short_description",
          "language_code",
          "commands",
          "scope",
          "menu_button",
          "rights",
          "text",
          "icon_custom_emoji_id"
        ].includes(k)) ||
      keys.length <= 5 ||
      (!depth && method === "setMySettings");
    for (const key of keys.sort((a, b) => Number(main(b)) - Number(main(a)))) {
      const val = values[key],
        spec = def[key];
      const required = spec.startsWith("!"),
        raw = spec.replace(/^!/, "");
      if (!main(key) && !advanced) {
        advanced = el(parent, "details", "", "border rounded p-3");
        el(advanced, "summary", t("apiOptions"), "cursor-pointer fw-semibold text-primary");
      }
      const outer = box(advanced || parent, "d-flex flex-column gap-2 min-w-0 py-2");
      const row = box(outer, "d-flex align-items-center gap-2 flex-wrap");
      const label = el(row, "label", "", "d-flex align-items-center gap-2 min-w-0 text-break");
      const active = required || val !== undefined;
      let toggle;
      if (!required) {
        toggle = el(label, "input", "", "form-check-input flex-shrink-0");
        toggle.type = "checkbox";
        toggle.checked = active;
        toggle.dataset.enable = key;
      }
      el(label, "span", caption(key) + (required ? " *" : ""), "fw-semibold text-gray-800");
      if (caption(key) !== key) el(row, "small", key, "text-muted text-break");
      const part = box(outer, "d-flex flex-column gap-2 min-w-0" + (depth > 0 ? " ps-2 border-start" : ""));
      let read;
      function mount() {
        const show = required || toggle.checked;
        part.classList.toggle("d-none", !show);
        if (show && !read) read = input(part, key, raw, val, depth, required);
      }
      if (toggle) toggle.onchange = mount;
      mount();
      reads.set(key, files => (required || toggle.checked ? read(files) : undefined));
    }
    return files => {
      const data = {};
      for (const [k, f] of reads) {
        const v = f(files);
        if (v !== undefined) data[k] = v;
      }
      return data;
    };
  }
  const read = object(host, methods[method], preset, 0);
  return () => {
    const files = [],
      params = read(files);
    if (files.reduce((v, f) => v + f.size, 0) > 52428800) error(t("apiUpload"));
    return { params, files };
  };
};
