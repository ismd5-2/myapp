"use strict";
/** UI5: selection/preview/editing only. Existing controllers own authenticated writes. */
(() => {
  const App = (window.App ||= {});
  if (!App.ui || App.media) return;
  const uploads = new WeakMap();
  const editors = new WeakMap();
  const t = key => App.t(key);
  const notify = (element, name, detail) => element.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));

  function upload(element, options = {}) {
    if (uploads.has(element)) return uploads.get(element);
    if (element.dropzone) throw new TypeError("Upload already has an external owner");
    const input = options.input || element.querySelector('input[type="file"]');
    if (!input) throw new TypeError("Upload input required");
    const maxFiles = options.maxFiles === 0 ? Infinity : Math.max(1, options.maxFiles || 1);
    let maxBytes = options.maxBytes === 0 ? Infinity : options.maxBytes || 2 * 1024 * 1024;
    const states = new WeakMap();
    const original = {
      className: element.className,
      hidden: input.hidden,
      multiple: input.multiple,
      dropzone: element.classList.contains("dropzone")
    };
    const controller = new AbortController();
    let disposed = false,
      selected = [],
      zone;
    const changed = () => {
      if (disposed) return;
      const transfer = new DataTransfer();
      selected.forEach(file => transfer.items.add(file));
      input.files = transfer.files;
      notify(element, "ui:files-changed", [...selected]);
    };
    const accepted = file => {
      const rules = (input.accept || "")
        .split(",")
        .map(value => value.trim().toLowerCase())
        .filter(Boolean);
      return (
        !rules.length ||
        rules.some(rule =>
          rule.startsWith(".")
            ? file.name.toLowerCase().endsWith(rule)
            : rule.endsWith("/*")
              ? file.type.startsWith(rule.slice(0, -1))
              : file.type === rule
        )
      );
    };
    const validate = file => file.size <= maxBytes && accepted(file);
    input.multiple = maxFiles > 1;
    const make = (tag, cls, text) => {
      const value = document.createElement(tag);
      value.className = cls;
      if (text !== undefined) value.textContent = text;
      return value;
    };
    const bytes = value => {
      const units = ["B", "KiB", "MiB", "GiB", "TiB"];
      let i = 0;
      while (value >= 1024 && i < units.length - 1) {
        value /= 1024;
        i++;
      }
      return (
        value.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1 }) + " " + units[i]
      );
    };
    element.classList.remove("border-dashed", "border-primary");
    element.classList.add("bg-body", "border", "border-gray-200", "rounded-4", "p-5");
    const heading = make("div", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-5");
    const limits = make("span", "text-muted fs-7 text-break");
    heading.append(make("h3", "fs-3 fw-bold mb-0", App.t("nc.upload_title")), limits);
    element.prepend(heading);
    const footer = make("div", "d-flex flex-wrap align-items-center gap-3 mt-5");
    const summary = make("span", "text-muted text-break me-auto");
    summary.setAttribute("aria-live", "polite");
    const clearButton = make("button", "btn btn-light text-nowrap", App.t("nc.upload_clear"));
    clearButton.type = "button";
    footer.append(summary, clearButton);
    let sourceAction = null,
      actionPlaceholder = null,
      actionClass = "";
    const syncAction = () => {
      clearButton.disabled = input.disabled || !selected.length;
    };
    const paintLimits = () => {
      limits.textContent =
        (Number.isFinite(maxBytes)
          ? App.t("nc.upload_limit", { size: bytes(maxBytes) })
          : App.t("nc.upload_policy_limit")) +
        " · " +
        App.t(maxFiles === 1 ? "nc.upload_single" : "nc.upload_multiple");
    };
    paintLimits();
    const list = document.createElement("div");
    list.className = "d-flex flex-column gap-2 mt-3";
    const paint = () => {
      list.replaceChildren();
      const total = selected.reduce((n, file) => n + file.size, 0);
      summary.textContent = selected.length
        ? App.t("nc.upload_selected", { count: selected.length, size: bytes(total) })
        : App.t("nc.upload_empty");
      if (total && selected.some(file => states.has(file))) {
        const acknowledged = selected.reduce((n, file) => n + (file.size * (states.get(file)?.percent || 0)) / 100, 0);
        summary.textContent += " · " + Math.floor((acknowledged / total) * 100) + "%";
      }
      syncAction();
      selected.forEach(file => {
        const row = document.createElement("div"),
          name = document.createElement("span"),
          remove = document.createElement("button");
        row.className = "d-flex align-items-center gap-3 border rounded p-3";
        name.className = "text-break flex-grow-1";
        name.textContent = file.name + " · " + bytes(file.size);
        remove.type = "button";
        remove.disabled = input.disabled;
        remove.className = "btn btn-sm btn-light-danger flex-shrink-0";
        remove.textContent = t("ui_media.remove");
        remove.setAttribute("aria-label", t("ui_media.remove") + ": " + file.name);
        remove.onclick = () => {
          if (input.disabled || disposed) return;
          if (zone) zone.removeFile(file);
          else {
            selected = selected.filter(item => item !== file);
            changed();
            paint();
          }
        };
        row.append(name, remove);
        const state = states.get(file);
        if (state) {
          const progress = document.createElement("progress"),
            label = document.createElement("span");
          progress.max = 100;
          progress.value = state.percent;
          progress.className = "w-100";
          progress.setAttribute("aria-label", file.name);
          label.textContent = state.text;
          const detail = document.createElement("div");
          detail.className = "flex-grow-1 min-w-0";
          detail.append(name, progress, label);
          row.replaceChildren(detail, remove);
        }
        list.append(row);
      });
    };
    element.append(list, footer);
    const add = file => {
      if (disposed || input.disabled) {
        zone?.removeFile(file);
        return;
      }
      if (!validate(file) || selected.length >= maxFiles) {
        App.toast(t("ui_media.invalid_file"), true);
        zone?.removeFile(file);
        return;
      }
      selected.push(file);
      changed();
      paint();
    };
    const onInput = () => {
      const incoming = [...input.files];
      if (zone) incoming.forEach(file => zone.addFile(file));
      else {
        selected = [];
        incoming.forEach(add);
        changed();
        paint();
      }
    };
    input.addEventListener("change", onInput, { signal: controller.signal });
    let trigger;
    if (typeof window.Dropzone === "function" && !element.dropzone) {
      trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className =
        "btn btn-light-primary border border-dashed border-primary rounded-4 w-100 text-wrap py-15 d-flex flex-column align-items-center gap-4";
      trigger.append(
        (() => {
          const icon = make("i", "ki-duotone ki-cloud-add fs-3x text-primary");
          for (let n = 1; n <= 5; n++) icon.append(make("span", "path" + n));
          icon.setAttribute("aria-hidden", "true");
          return icon;
        })(),
        make("span", "fw-bold fs-2 text-gray-900", App.t("nc.upload_drop")),
        make("span", "fs-6 text-muted", App.t(maxFiles === 1 ? "nc.upload_touch_single" : "nc.upload_touch_multiple"))
      );
      heading.after(trigger);
      element.classList.add("dropzone");
      input.hidden = true;
      // Never call Dropzone's transport. The caller retains App.request, CSRF and recent-auth.
      zone = new Dropzone(element, {
        url: "/__selection_only",
        autoProcessQueue: false,
        autoQueue: false,
        clickable: trigger,
        previewsContainer: false,
        createImageThumbnails: false,
        maxFiles: Number.isFinite(maxFiles) ? maxFiles : null,
        maxFilesize: Number.isFinite(maxBytes) ? maxBytes / 1024 / 1024 : Infinity,
        acceptedFiles: input.accept || null,
        dictDefaultMessage: t("ui_media.choose_files"),
        dictCancelUpload: t("ui_media.cancel"),
        accept(file, done) {
          if (!disposed && !input.disabled && validate(file) && selected.length < maxFiles) {
            done();
            add(file);
          } else {
            done(t("ui_media.invalid_file"));
          }
        }
      });
      zone.on("error", file => {
        if (!disposed) App.toast(t("ui_media.invalid_file"), true);
        zone.removeFile(file);
      });
      zone.on("removedfile", file => {
        selected = selected.filter(item => item !== file);
        changed();
        paint();
      });
      zone.hiddenFileInput?.setAttribute("aria-label", t("ui_media.choose_files"));
      zone.hiddenFileInput?.setAttribute("accept", input.accept);
      // Dropzone replaces its hidden input after selection; selection gates above remain authoritative.
      trigger.addEventListener(
        "click",
        event => {
          if (input.disabled) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        },
        { capture: true, signal: controller.signal }
      );
    }
    const disabledState = () => {
      if (trigger) trigger.disabled = input.disabled;
      list.querySelectorAll("button").forEach(button => (button.disabled = input.disabled));
      syncAction();
    };
    const observer = new MutationObserver(disabledState);
    observer.observe(input, { attributes: true, attributeFilter: ["disabled"] });
    disabledState();
    const clear = () => {
      if (disposed) return;
      zone?.removeAllFiles(true);
      selected = [];
      input.value = "";
      changed();
      paint();
    };
    clearButton.addEventListener("click", clear, { signal: controller.signal });
    input.form?.addEventListener("reset", clear, { signal: controller.signal });
    const destroy = () => {
      if (disposed) return;
      disposed = true;
      controller.abort();
      observer.disconnect();
      if (sourceAction && actionPlaceholder?.parentNode) {
        actionPlaceholder.replaceWith(sourceAction);
        sourceAction.className = actionClass;
      }
      actionPlaceholder?.remove();
      zone?.destroy();
      trigger?.remove();
      list.remove();
      heading.remove();
      footer.remove();
      element.className = original.className;
      input.hidden = original.hidden;
      input.multiple = original.multiple;
      input.value = "";
      selected = [];
      uploads.delete(element);
    };
    const remove = file => {
      if (disposed) return;
      if (zone) zone.removeFile(file);
      else {
        selected = selected.filter(item => item !== file);
        changed();
        paint();
      }
    };
    const api = {
      bindAction(button, { label = "" } = {}) {
        if (disposed || !button || sourceAction) return;
        sourceAction = button;
        actionClass = button.className;
        if (button.parentNode) {
          actionPlaceholder = document.createComment("upload action");
          button.before(actionPlaceholder);
        }
        button.classList.remove("btn-primary", "btn-light-primary", "btn-light");
        button.classList.add("btn-success", "fw-bold", "flex-grow-1", "flex-sm-grow-0");
        const caption = button.querySelector(".indicator-label");
        if (label) {
          if (caption) caption.textContent = label;
          else button.textContent = label;
        }
        footer.append(button);
      },
      remove,
      files: () => [...selected],
      clear,
      destroy,
      enhanced: !!zone,
      setMaxBytes(value) {
        maxBytes = value === 0 ? Infinity : value;
        if (zone) zone.options.maxFilesize = maxBytes / 1024 / 1024;
        paintLimits();
      },
      progress(file, percent, text) {
        states.set(file, { percent: Math.min(100, Math.max(0, percent)), text: String(text) });
        paint();
      }
    };
    uploads.set(element, api);
    paint();
    return api;
  }

  App.ui.register("image-input", {
    selector: "[data-ui-image]",
    mount(element, ctx) {
      const input = element.querySelector('input[type="file"]'),
        preview = element.querySelector(".image-input-wrapper");
      if (!input || !preview || window.KTImageInput?.getInstance(element)) return;
      const cancel = element.querySelector('[data-kt-image-input-action="cancel"]');
      const children = [...preview.children].map(node => [node, node.hidden]);
      const background = preview.style.backgroundImage;
      const wasEmpty = element.classList.contains("image-input-empty");
      let reader = null,
        revision = 0,
        instance;
      const bindings = [];
      // Metronic 8.2.1 destroy() only drops its data entry; retain its exact native bindings for teardown.
      if (typeof window.KTImageInput === "function") {
        const original = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (event, handler, options) {
          if ([input, cancel, element.querySelector('[data-kt-image-input-action="remove"]')].includes(this))
            bindings.push([this, event, handler, options]);
          return original.call(this, event, handler, options);
        };
        try {
          instance = new KTImageInput(element);
        } finally {
          EventTarget.prototype.addEventListener = original;
        }
        const id = instance.on("kt.imageinput.change", () => false);
        ctx.onCleanup(() => instance.off("kt.imageinput.change", id));
      }
      const reset = () => {
        revision++;
        reader?.abort();
        reader = null;
        input.value = "";
        preview.style.backgroundImage = background;
        children.forEach(([node, hidden]) => (node.hidden = hidden));
        element.classList.remove("image-input-changed");
        element.classList.toggle("image-input-empty", wasEmpty);
        notify(element, "ui:image-ready", null);
      };
      if (cancel)
        ctx.listen(cancel, "click", event => {
          event.preventDefault();
          reset();
        });
      if (input.form) ctx.listen(input.form, "reset", reset);
      ctx.listen(input, "change", () => {
        const file = input.files?.[0];
        reset();
        if (!file) return;
        const favicon = element.dataset.uiImagePolicy === "favicon";
        const unlimited = App.adminEditorUnlimited && element.closest("[data-admin-root]");
        const invalid = favicon
          ? !file.name.toLowerCase().endsWith(".ico") || (!unlimited && file.size > 512 * 1024)
          : !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
            (!unlimited && file.size > 2 * 1024 * 1024);
        if (invalid) {
          App.toast(t(favicon ? "ui_media.invalid_favicon" : "ui_media.invalid_image"), true);
          return;
        }
        const version = revision;
        reader = new FileReader();
        reader.onload = () => {
          if (!ctx.isActive() || version !== revision) return;
          const data = String(reader.result);
          preview.style.backgroundImage = 'url("' + data + '")';
          children.forEach(([node]) => (node.hidden = true));
          element.classList.add("image-input-changed");
          element.classList.remove("image-input-empty");
          notify(element, "ui:image-ready", { file, data });
          reader = null;
        };
        reader.onerror = () => {
          if (ctx.isActive() && version === revision) {
            reset();
            App.toast(t("ui_media.read_failed"), true);
          }
        };
        reader.readAsDataURL(file);
      });
      ctx.onCleanup(() => {
        revision++;
        reader?.abort();
        reader = null;
        bindings.forEach(([node, event, handler, options]) => node.removeEventListener(event, handler, options));
        instance?.destroy();
        element.removeAttribute("data-kt-image-input");
        preview.style.backgroundImage = background;
        children.forEach(([node, hidden]) => (node.hidden = hidden));
        element.classList.remove("image-input-changed");
        element.classList.toggle("image-input-empty", wasEmpty);
        input.value = "";
      });
    }
  });

  App.ui.register("rich-editor", {
    selector: "textarea[data-ui-rich-editor]",
    mount(input, ctx) {
      if (typeof window.Quill !== "function" || editors.has(input)) return;
      const hidden = input.hidden,
        wrapper = document.createElement("div"),
        editor = document.createElement("div");
      wrapper.className = "app-rich-editor border rounded min-w-0";
      editor.setAttribute("aria-label", input.getAttribute("aria-label") || t("ui_media.rich_text"));
      wrapper.append(editor);
      input.after(wrapper);
      const quill = new Quill(editor, {
        theme: "snow",
        formats: ["bold", "italic", "underline", "header", "list", "link"],
        modules: {
          toolbar: [
            [{ header: [1, 2, false] }],
            ["bold", "italic", "underline"],
            [{ list: "ordered" }, { list: "bullet" }],
            ["link", "clean"]
          ]
        }
      });
      quill.root.setAttribute("role", "textbox");
      quill.root.setAttribute("aria-multiline", "true");
      quill.root.setAttribute("aria-label", editor.getAttribute("aria-label"));
      const labels = {
        bold: "ui_media.bold",
        italic: "ui_media.italic",
        underline: "ui_media.underline",
        header: "ui_media.heading",
        list: "ui_media.list",
        link: "ui_media.link",
        clean: "ui_media.clean"
      };
      wrapper.querySelectorAll(".ql-toolbar button, .ql-toolbar select").forEach(control => {
        const key = Object.keys(labels).find(name => control.classList.contains("ql-" + name));
        if (key) {
          const label =
            key === "list"
              ? control.value === "ordered"
                ? "ui_media.ordered_list"
                : "ui_media.bullet_list"
              : labels[key];
          control.setAttribute("aria-label", t(label));
          control.title = t(label);
        }
      });
      wrapper.querySelectorAll(".ql-picker-item, .ql-picker-label").forEach(item => {
        const value = item.dataset.value;
        item.dataset.label = value ? t("ui_media.heading") + " " + value : t("ui_media.normal");
        item.setAttribute("aria-label", item.dataset.label);
      });
      const tooltip = wrapper.querySelector(".ql-tooltip");
      if (tooltip) {
        tooltip.dataset.visit = t("ui_media.visit");
        tooltip.dataset.enter = t("ui_media.enter_link");
        tooltip.dataset.edit = t("ui_media.edit");
        tooltip.dataset.save = t("ui_media.save");
        tooltip.dataset.remove = t("ui_media.remove_link");
        tooltip.querySelector(".ql-action")?.setAttribute("data-edit", t("ui_media.edit"));
        tooltip.querySelector(".ql-action")?.setAttribute("data-save", t("ui_media.save"));
        tooltip.querySelector(".ql-remove")?.setAttribute("data-remove", t("ui_media.remove_link"));
        tooltip.querySelector("input")?.setAttribute("aria-label", t("ui_media.enter_link"));
      }
      // Explicit rich-text fields only. Never pass source HTML/JS/template fields through Quill.
      const set = value => {
        quill.clipboard.dangerouslyPasteHTML(String(value || ""), "silent");
        quill.enable(!input.disabled && !input.readOnly);
      };
      set(input.value);
      const sync = () => {
        if (!ctx.isActive()) return;
        input.value = quill.getText().trim() ? quill.root.innerHTML : "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      quill.on("text-change", sync);
      input.hidden = true;
      editors.set(input, { set, quill });
      ctx.listen(input, "change", () => set(input.value));
      const observer = new MutationObserver(() => quill.enable(!input.disabled && !input.readOnly));
      observer.observe(input, { attributes: true, attributeFilter: ["disabled", "readonly"] });
      ctx.onCleanup(() => {
        observer.disconnect();
        quill.off("text-change", sync);
        quill.disable();
        wrapper.remove();
        input.hidden = hidden;
        editors.delete(input);
      });
      if (input.form)
        ctx.listen(input.form, "reset", () => {
          const timer = setTimeout(() => {
            release();
            if (ctx.isActive()) set(input.value);
          }, 0);
          const release = ctx.onCleanup(() => clearTimeout(timer));
        });
    }
  });
  App.media = Object.freeze({ upload });
})();
