"use strict";
window.renderZaloComposer = (
  form,
  { channel, t, el, box, button, field, options, submit, attach, accept, target, alive, markDirty }
) => {
  const format = window.ZaloFormat;
  const telegram = channel === "telegram";
  form.classList.add("zalo-compose");
  form.dataset.uiNative = "";
  const mode = options(
    form,
    "formatting",
    [["", t("plainText")], ["rich", t("visual")], ["html", "HTML"], ...(telegram ? [] : [["markdown", "Markdown"]])],
    ""
  );
  mode.dataset.zaloMode = "";
  const tools = box("zalo-tools"),
    switches = [];
  form.append(tools);
  const help = el("small", "", "text-gray-600");
  form.append(help);
  const text = field(form, "text", "textarea");
  text.rows = 3;
  text.maxLength = 2000;
  const count = el("small", "", "text-end text-gray-600");
  form.append(count);
  const file = field(form, "media", "file");
  file.accept = accept;
  const remove = button("removeFile", () => {
    file.value = "";
    file.dispatchEvent(new Event("change"));
  });
  remove.hidden = true;
  form.append(remove);
  const split = field(form, "split", "checkbox");
  const splitLabel = split.parentElement;
  splitLabel.hidden = true;
  const captionHint = el("small", "", "text-gray-700");
  form.append(captionHint);
  const sticker = field(form, "sticker");
  const preview = box("zalo-preview");
  const title = el("strong", t("preview"), "fs-7 text-gray-700");
  const image = el("img", "", "zalo-preview-image");
  image.alt = t("photoPreview");
  const info = el("small", "", "text-gray-700");
  const bubble = box("zalo-bubble"),
    hint = el("small", "", "text-danger");
  bubble.dir = "auto";
  hint.setAttribute("role", "status");
  preview.append(title, image, info, bubble);
  form.append(preview, hint);
  const eventId = crypto.randomUUID().replaceAll("-", "").slice(0, 24);
  let photo = null,
    loading = false,
    loadError = "",
    sequence = 0,
    marks = [],
    active = [],
    last = "",
    draft,
    submitting = false;
  const send = button("send", sendMessage, "primary", "send");
  form.append(send);
  function tool(key, code, label, color) {
    const b = el("button", label, "btn btn-sm btn-light zalo-tool");
    b.type = "button";
    b.dataset.style = code;
    b.title = t(key);
    b.setAttribute("aria-label", t(key));
    if (color) {
      const dot = box("zalo-dot");
      dot.style.backgroundColor = "#" + color;
      b.append(dot);
    }
    // Keep the textarea selection when the toolbar is touched.
    b.addEventListener("mousedown", e => e.preventDefault());
    b.addEventListener("click", () => toggle(code));
    switches.push(b);
    return b;
  }
  function group(label) {
    const node = box("zalo-tool-group");
    node.setAttribute("role", "group");
    node.setAttribute("aria-label", t(label));
    tools.append(node);
    return node;
  }
  const effects = group("formatting");
  for (const [key, code] of [
    ["bold", "b"],
    ["italic", "i"],
    ["underline", "u"],
    ["strike", "s"]
  ])
    effects.append(tool(key, code, code.toUpperCase()));
  if (telegram) effects.append(tool("clearStyle", "clear", "Tx"));
  else {
    const palette = group("colors");
    for (const [key, color] of Object.entries(format.colors)) palette.append(tool(key, "c_" + color, "", color));
    const sizes = group("fontSize");
    for (const size of format.sizes) sizes.append(tool("size" + size, "f_" + size, String(size)));
    sizes.append(tool("clearStyle", "clear", "Tx"));
  }
  const selected = () =>
    text.selectionStart === text.selectionEnd ? [0, text.value.length] : [text.selectionStart, text.selectionEnd];
  function on(code) {
    if (code === "clear") return false;
    const [start, end] = selected();
    if (!end) return active.includes(code);
    for (let i = start; i < end; i++) if (!marks[i]?.includes(code)) return false;
    return true;
  }
  function pressed() {
    for (const b of switches) b.setAttribute("aria-pressed", String(on(b.dataset.style)));
  }
  function toggle(code) {
    if (mode.disabled || loading || submitting) return;
    const [start, end] = selected(),
      add = !on(code);
    const update = st => (code === "clear" ? [] : format.apply(st || [], code, add));
    if (!end) active = update(active);
    for (let i = start; i < end; i++) marks[i] = update(marks[i]);
    mode.value = "rich";
    markDirty();
    refresh();
  }
  function edit() {
    // Match the unchanged prefix and suffix in UTF-16, the coordinate unit used by both providers.
    const value = text.value;
    let start = 0,
      tail = 0;
    while (start < Math.min(value.length, last.length) && value[start] === last[start]) start++;
    while (tail < Math.min(value.length, last.length) - start && value.at(-tail - 1) === last.at(-tail - 1)) tail++;
    const inserted = value.length - start - tail;
    const inherited = marks[start - 1] || marks[start] || active;
    marks.splice(start, last.length - start - tail, ...Array(inserted).fill(inherited));
    for (let i = 1; i < value.length; i++) if (/[\udc00-\udfff]/.test(value[i])) marks[i] = marks[i - 1];
    last = value;
    if (draft) draft = null;
    refresh();
  }
  function encoded() {
    if (mode.value === "html") return format.html(text.value, channel);
    if (mode.value === "markdown") return format.markdown(text.value);
    if (mode.value === "rich") return format.pack(text.value, marks);
    return { text: text.value };
  }
  function caption() {
    const plain = !telegram && !!file.files[0] && !split.checked;
    if (plain && !mode.disabled) {
      if (mode.value) {
        draft = { mode: mode.value, raw: text.value, marks, active };
        try {
          text.value = encoded().text;
        } catch {
          // Keep invalid source for correction. Never silently send raw markup as a caption.
          draft.invalid = true;
        }
        mode.value = "";
        marks = [];
        active = [];
        last = text.value;
      }
    } else if (!plain && draft) {
      mode.value = draft.mode;
      text.value = last = draft.raw;
      marks = draft.marks;
      active = draft.active;
      draft = null;
    }
    mode.disabled = plain;
  }
  function showText(data) {
    const plain = data.text || "";
    bubble.replaceChildren();
    let at = 0,
      ordinal = 0;
    for (const { start, len, st } of data.text_styles || []) {
      if (at < start) bubble.append(plain.slice(at, start));
      const part = el("span", plain.slice(start, start + len));
      if (st.includes("b")) part.style.fontWeight = "700";
      if (st.includes("i")) part.style.fontStyle = "italic";
      part.style.textDecoration = [st.includes("u") && "underline", st.includes("s") && "line-through"]
        .filter(Boolean)
        .join(" ");
      for (const item of st) {
        if (item.startsWith("c_")) part.style.color = "#" + item.slice(2);
        if (item.startsWith("f_")) part.style.fontSize = item.slice(2) + "px";
        if ((start === 0 || plain[start - 1] === "\n") && item.startsWith("lst_"))
          bubble.append(item === "lst_2" ? ++ordinal + ". " : "• ");
      }
      bubble.append(part);
      at = start + len;
    }
    bubble.append(plain.slice(at));
    bubble.hidden = !plain;
  }
  function problem() {
    if (loadError) return loadError;
    if (loading) return "";
    if (sticker.value && (text.value || file.files[0])) return "stickerAlone";
    if (sticker.value && (!/^[\w-]+$/.test(sticker.value) || sticker.value.length > (telegram ? 512 : 80)))
      return "stickerInvalid";
    if (text.value && !text.value.trim()) return "emptyText";
    if (split.checked && !text.value.trim()) return "splitInvalid";
    if (draft?.invalid) return "captionInvalid";
    if (!telegram && text.value && !photo && /\.aac$/i.test(file.files[0]?.name || "")) return "voiceAlone";
    return "";
  }
  function refresh() {
    const source = mode.value === "html" || mode.value === "markdown";
    tools.hidden = mode.disabled || source;
    help.hidden = mode.disabled;
    help.textContent = t(source ? (mode.value === "html" ? "htmlHint" : "markdownHint") : "visualHint");
    pressed();
    count.textContent = text.value.length + " / 2000";
    remove.hidden = !file.files[0];
    image.hidden = !photo;
    info.hidden = !photo;
    splitLabel.hidden = !photo;
    captionHint.hidden = !file.files[0];
    captionHint.textContent = loading ? t("preparing") : loadError ? "" : t(split.checked ? "splitHint" : "plainHint");
    preview.hidden = !photo && !text.value;
    preview.classList.toggle("is-split", split.checked);
    title.textContent = t(split.checked ? "previewSplit" : "preview");
    let error = problem();
    try {
      const data = text.value ? encoded() : { text: "" };
      if (telegram && file.files[0] && !split.checked && data.text.length > 1024) error ||= "captionLimit";
      if (telegram && data.text_styles?.reduce((n, run) => n + run.st.length, 0) > 100) error ||= "styleLimit";
      showText(data);
    } catch (e) {
      error ||= e.message;
      showText({ text: "" });
    }
    hint.textContent = error ? t(error) : "";
    hint.hidden = !error;
    send.disabled = loading || !!error || submitting;
    return error;
  }
  async function selectFile() {
    const token = ++sequence,
      selected = file.files[0];
    markDirty();
    photo = null;
    loadError = "";
    image.removeAttribute("src");
    split.checked = false;
    loading = !!selected;
    caption();
    refresh();
    if (!selected) return;
    try {
      const result = await window.ZaloPhoto.prepare(selected);
      if (token !== sequence || !alive() || !form.isConnected) return;
      photo = result;
      if (photo) {
        image.src = photo.src;
        info.textContent = [
          photo.media.format.toUpperCase(),
          Math.ceil(photo.bytes / 1024) + " KiB",
          photo.converted ? t("converted") : ""
        ]
          .filter(Boolean)
          .join(" · ");
      }
    } catch (e) {
      if (token !== sequence || !alive() || !form.isConnected) return;
      loadError = ["photoAnimated", "photoFormat", "photoLarge", "photoDecode", "fileEmpty", "fileRead"].includes(
        e.message
      )
        ? e.message
        : "fileRead";
      App.toast(t(loadError), true);
    } finally {
      if (token === sequence) {
        loading = false;
        refresh();
      }
    }
  }
  async function sendMessage() {
    if (loading || submitting) return;
    const error = refresh();
    if (error) throw new Error(t(error));
    if (!file.files[0] && !text.value && !sticker.value) throw new Error(t("sendEmpty"));
    const input = { target, eventId };
    if (text.value) {
      input.text = text.value;
      if (mode.value === "rich") Object.assign(input, encoded());
      if (mode.value === "html" || mode.value === "markdown") input.parse_mode = mode.value;
    }
    if (split.checked) input.separate = true;
    submitting = true;
    const controls = Array.from(form.querySelectorAll("input,select,textarea,button")).filter(n => !n.disabled);
    for (const n of controls) n.disabled = true;
    try {
      if (photo) input.media = photo.media;
      else await attach(input, file, sticker);
      if (alive() && form.isConnected) await submit("send", input, input.separate ? "splitAsk" : "sendAsk");
    } finally {
      for (const n of controls) n.disabled = false;
      submitting = false;
      refresh();
    }
  }
  file.addEventListener("change", selectFile);
  split.addEventListener("change", () => {
    markDirty();
    caption();
    refresh();
  });
  mode.addEventListener("change", () => {
    markDirty();
    marks = [];
    active = [];
    refresh();
  });
  text.addEventListener("input", edit);
  for (const key of ["select", "keyup", "pointerup"]) text.addEventListener(key, pressed);
  sticker.addEventListener("input", refresh);
  refresh();
};
