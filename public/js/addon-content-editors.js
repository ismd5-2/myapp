"use strict";

(() => {
  const ckeditor = "/js/vendor/support-ckeditor";
  const monaco = "/js/vendor/addon-monaco/";
  const revision = document.querySelector('script[src*="/js/scripts.js?v="]')?.src;
  const version = revision ? new URL(revision).search : "";
  const language = document.documentElement.lang === "vi" ? "vi" : "en";
  const styles = new Map();
  let richModule;
  let codeModule;

  function stylesheet(href) {
    if (!styles.has(href)) {
      styles.set(
        href,
        new Promise((resolve, reject) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = href;
          link.onload = resolve;
          link.onerror = () => {
            link.remove();
            styles.delete(href);
            reject(new Error("Editor stylesheet unavailable"));
          };
          document.head.append(link);
        })
      );
    }
    return styles.get(href);
  }

  function loadRich() {
    richModule ||= Promise.all([import(ckeditor + ".js" + version), stylesheet(ckeditor + ".css" + version)])
      .then(([api]) => api)
      .catch(error => {
        richModule = undefined;
        throw error;
      });
    return richModule;
  }

  function textToHtml(text) {
    return text
      .split(/\r\n|\r|\n/)
      .map(line => {
        const paragraph = document.createElement("p");
        paragraph.textContent = line;
        if (!line) paragraph.append(document.createElement("br"));
        return paragraph.outerHTML;
      })
      .join("");
  }

  function rich(input, initialHtml, signal) {
    const initialText = input.value;
    let editor;
    let baseline;
    let originalText = initialText;
    let clear = () => {};
    void loadRich()
      .then(async ({ createRichEditor, cleanContent }) => {
        if (signal.aborted || !input.isConnected) return;
        const mount = document.createElement("div");
        input.after(mount);
        clear = () => {
          mount.remove();
          input.hidden = false;
        };
        const instance = await createRichEditor(mount, { language, profile: "simple" });
        if (signal.aborted || !input.isConnected) {
          await instance.destroy();
          clear();
          return;
        }
        originalText = input.value;
        if (originalText !== initialText) initialHtml = "";
        instance.setData(initialHtml ? cleanContent(initialHtml) : textToHtml(originalText));
        baseline = instance.getData();
        const editable = instance.ui.getEditableElement();
        editable.style.minHeight = "9rem";
        editable.setAttribute("aria-label", input.getAttribute("aria-label"));
        if (document.activeElement === input) instance.editing.view.focus();
        input.hidden = true;
        editor = instance;
      })
      .catch(() => clear());

    signal.addEventListener(
      "abort",
      () => {
        if (editor) void editor.destroy().catch(() => {});
        clear();
      },
      { once: true }
    );
    return {
      payload: () => {
        const html = editor?.getData();
        if (editor && html !== baseline) return { html };
        if (input.value === originalText && initialHtml) return { html: initialHtml };
        return { text: input.value };
      },
      reset() {
        input.value = "";
        originalText = "";
        initialHtml = "";
        editor?.setData("");
        baseline = editor?.getData();
      }
    };
  }

  function render(element, { text, html }) {
    element.textContent = text || "";
    element.classList.remove("ck-content");
    const key = {};
    element.richContent = key;
    if (!html) return;
    void loadRich()
      .then(({ cleanContent }) => {
        if (!element.isConnected || element.richContent !== key) return;
        element.innerHTML = cleanContent(html);
        element.classList.add("ck-content");
      })
      .catch(() => {});
  }

  function loadCode() {
    if (!codeModule) {
      window.MonacoEnvironment ||= {
        getWorker(_id, label) {
          const workers = {
            javascript: "ts",
            typescript: "ts",
            css: "css",
            scss: "css",
            less: "css",
            json: "json",
            html: "html",
            handlebars: "html",
            razor: "html"
          };
          const worker = Object.hasOwn(workers, label) ? workers[label] : "editor";
          return new Worker(monaco + worker + ".worker.js" + version, { type: "module" });
        }
      };
      codeModule = Promise.all([import(monaco + "editor.js" + version), stylesheet(monaco + "editor.css" + version)])
        .then(([api]) => api)
        .catch(error => {
          codeModule = undefined;
          throw error;
        });
    }
    return codeModule;
  }

  function code(input, languageInput, signal) {
    let editor;
    let updateLanguage = () => {};
    void loadCode()
      .then(({ editor: api, languages }) => {
        if (signal.aborted || !input.isConnected) return;
        const mount = document.createElement("div");
        mount.style.height = "18rem";
        input.after(mount);
        try {
          editor = api.create(mount, {
            value: input.value,
            language: "plaintext",
            automaticLayout: true,
            minimap: { enabled: false },
            theme: document.documentElement.dataset.bsTheme === "dark" ? "vs-dark" : "vs",
            ariaLabel: input.getAttribute("aria-label"),
            scrollBeyondLastLine: false
          });
        } catch (error) {
          mount.remove();
          throw error;
        }
        const model = editor.getModel();
        editor.updateOptions({ tabFocusMode: true });
        const aliases = {
          js: "javascript",
          ts: "typescript",
          py: "python",
          sh: "shell",
          bash: "shell",
          "c++": "cpp",
          "c#": "csharp"
        };
        updateLanguage = () => {
          const value = languageInput.value.trim().toLowerCase();
          const id = Object.hasOwn(aliases, value) ? aliases[value] : value;
          api.setModelLanguage(model, languages.getLanguages().some(item => item.id === id) ? id : "plaintext");
        };
        updateLanguage();
        input.hidden = true;
        signal.addEventListener(
          "abort",
          () => {
            editor.dispose();
            model.dispose();
            mount.remove();
            input.hidden = false;
          },
          { once: true }
        );
      })
      .catch(() => {});
    languageInput.addEventListener("input", () => updateLanguage(), { signal });
    return {
      read: () => editor?.getValue() ?? input.value,
      write(value) {
        input.value = value;
        editor?.setValue(value);
        updateLanguage();
      }
    };
  }

  window.AddonContentEditors = { rich, render, code };
})();
