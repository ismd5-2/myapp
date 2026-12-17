/** Public information pages in Website Studio: share the layout draft/publish workflow. */
(() => {
  let editorModulePromise = null;
  const pages = ["about", "privacy", "terms"];
  const languages = ["vi", "en"];
  const node = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  };
  function uploadImage(file, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
      const reader = new FileReader();
      const abort = () => reader.abort();
      signal.addEventListener("abort", abort, { once: true });
      reader.onload = () => {
        signal.removeEventListener("abort", abort);
        resolve(String(reader.result).split(",")[1]);
      };
      reader.onerror = () => {
        signal.removeEventListener("abort", abort);
        reject(reader.error || new Error("Image upload failed"));
      };
      reader.onabort = () => {
        signal.removeEventListener("abort", abort);
        reject(new DOMException("Aborted", "AbortError"));
      };
      reader.readAsDataURL(file);
    });
  }
  async function editorModule(runtime) {
    if (!editorModulePromise) {
      const base = "/api/admin/layout/vendor/";
      const version = encodeURIComponent(runtime.ckeditorVersion);
      if (!document.querySelector("link[data-studio-ckeditor-css]")) {
        const style = node("link");
        style.rel = "stylesheet";
        style.href = base + "ckeditor.css?v=" + version;
        style.dataset.studioCkeditorCss = "1";
        document.head.append(style);
      }
      editorModulePromise = import(base + "ckeditor.js?v=" + version).catch(error => {
        editorModulePromise = null;
        throw error;
      });
    }
    return editorModulePromise;
  }
  window.renderStudioLegalPages = async ({
    host,
    getDraft,
    changed,
    canWrite,
    language = "vi",
    active,
    request,
    selectionChanged,
    preview
  }) => {
    let disposed = false;
    let generation = 0;
    let editor = null;
    let page = "about";
    let lang = languages.includes(language) ? language : "vi";
    const alive = () => !disposed && active() && host.isConnected;
    const getValue = () => getDraft().legalPages?.[page]?.[lang] || "";
    const setValue = value => {
      if (!alive() || !canWrite()) return;
      const current = getDraft();
      current.legalPages ||= {};
      current.legalPages[page] ||= { vi: "", en: "" };
      if (value === current.legalPages[page][lang]) return;
      current.legalPages[page][lang] = value;
      changed();
    };
    const formRow = (label, control) => {
      const col = node("div", "", "col-12 col-md-6");
      const caption = node("label", label, "form-label");
      control.id = "studio-legal-" + Math.random().toString(36).slice(2);
      caption.htmlFor = control.id;
      col.append(caption, control);
      return col;
    };
    const intro = node("p", App.t("legal.edit_hint"), "text-muted mb-4");
    const controls = node("div", "", "row g-4 mb-4");
    const pageSelect = node("select", "", "form-select");
    pageSelect.dataset.legalPageSelect = "1";
    const pageTitles = { about: App.t("legal.about"), privacy: App.t("legal.privacy"), terms: App.t("legal.terms") };
    for (const key of pages) {
      const option = node("option", pageTitles[key]);
      option.value = key;
      pageSelect.append(option);
    }
    const langSelect = node("select", "", "form-select");
    langSelect.dataset.legalLanguageSelect = "1";
    for (const key of languages) {
      const option = node("option", App.t(key === "vi" ? "legal.language_vi" : "legal.language_en"));
      option.value = key;
      langSelect.append(option);
    }
    langSelect.value = lang;
    controls.append(
      formRow(App.t("legal.studio_page"), pageSelect),
      formRow(App.t("legal.editor_language"), langSelect)
    );
    const toolbar = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4");
    const previewButton = node("button", App.t("legal.preview_draft"), "btn btn-sm btn-primary");
    previewButton.type = "button";
    previewButton.dataset.legalPreviewDraft = "1";
    const publicLink = node("a", App.t("legal.open_public"), "btn btn-sm btn-light-primary disable-smooth");
    publicLink.href = "/about";
    publicLink.target = "_blank";
    publicLink.rel = "noopener noreferrer";
    toolbar.append(previewButton, publicLink);
    const editorHost = node("div", "", "studio-legal-ckeditor mb-4");
    const fallback = node("textarea", "", "form-control font-monospace");
    fallback.rows = 14;
    fallback.dataset.legalHtmlFallback = "1";
    fallback.readOnly = !canWrite();
    fallback.addEventListener("input", () => setValue(fallback.value));
    host.replaceChildren(intro, controls, toolbar, editorHost, fallback);

    const closeEditor = () => {
      const old = editor;
      editor = null;
      if (old) Promise.resolve(old.destroy()).catch(() => {});
    };
    const refresh = async () => {
      const token = ++generation;
      selectionChanged?.(page, lang);
      closeEditor();
      editorHost.replaceChildren();
      fallback.hidden = false;
      fallback.value = getValue();
      fallback.readOnly = !canWrite();
      publicLink.href = "/" + page;
      const selectedPage = page;
      const selectedLang = lang;
      const element = node("div", "", "studio-ckeditor-host");
      editorHost.append(element);
      try {
        const runtime = await request("/studio-runtime");
        if (!alive() || generation !== token) return;
        const richModule = await editorModule(runtime);
        if (!alive() || generation !== token) return;
        let initializing = true;
        const instance = await richModule.createRichEditor(element, {
          language: selectedLang,
          licenseKey: runtime.licenseKey,
          readOnly: !canWrite(),
          upload: async (file, signal) => {
            if (!canWrite()) throw new Error("Read-only editor");
            const base64 = await uploadImage(file, signal);
            return (
              await App.request("/api/admin/site-assets", {
                method: "POST",
                body: { name: file.name, base64 },
                signal
              })
            ).data.url;
          },
          onChange: html => {
            if (initializing || generation !== token || !alive() || page !== selectedPage || lang !== selectedLang)
              return;
            setValue(html);
            fallback.value = html;
          }
        });
        if (!alive() || generation !== token) {
          await instance.destroy();
          return;
        }
        editor = instance;
        instance.setData(richModule.cleanContent(getValue()));
        initializing = false;
        fallback.hidden = true;
      } catch (error) {
        if (alive() && generation === token) {
          editorHost.replaceChildren();
          App.toast(error.message, true);
        }
      }
    };
    pageSelect.addEventListener("change", () => {
      page = pageSelect.value;
      refresh();
    });
    langSelect.addEventListener("change", () => {
      lang = langSelect.value;
      refresh();
    });
    previewButton.addEventListener("click", async () => {
      previewButton.disabled = true;
      try {
        await preview(page, lang);
      } catch (error) {
        if (alive() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        previewButton.disabled = false;
      }
    });
    refresh();
    return () => {
      disposed = true;
      generation += 1;
      closeEditor();
    };
  };
})();
