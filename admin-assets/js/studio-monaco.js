"use strict";
(() => {
  let monacoReady;
  function loadMonaco(ctx) {
    if (window.monaco?.editor) return Promise.resolve(window.monaco);
    if (!monacoReady)
      monacoReady = (async () => {
        const base = "/api/admin/code-editor/vendor/";
        const shell = document.querySelector('script[src*="/js/scripts.js?v="]');
        const release = shell ? new URL(shell.src).searchParams.get("v") : "dev";
        const query = "?v=" + encodeURIComponent(release || "dev");
        window.MonacoEnvironment = {
          getWorker(_id, label) {
            const worker =
              {
                javascript: "ts",
                typescript: "ts",
                css: "css",
                scss: "css",
                less: "css",
                json: "json",
                html: "html",
                handlebars: "html",
                razor: "html"
              }[label] || "editor";
            return new Worker(base + worker + ".worker.js" + query, { type: "module", name: label });
          }
        };
        await new Promise((resolve, reject) => {
          const existing = document.querySelector("link[data-code-editor-style]");
          if (existing?.sheet) return resolve();
          const link = existing || document.createElement("link");
          link.rel = "stylesheet";
          link.href = base + "editor.css" + query;
          link.dataset.codeEditorStyle = "true";
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener(
            "error",
            () => {
              link.remove();
              reject(new Error(ctx.App.t("frontend.admin.unable_to_load_admin_module")));
            },
            { once: true }
          );
          if (!existing) document.head.append(link);
        });
        const api = await import(base + "editor.js" + query);
        window.monaco = api;
        return api;
      })().catch(error => {
        monacoReady = null;
        throw error;
      });
    return monacoReady;
  }

  const theme = () => (document.documentElement.getAttribute("data-bs-theme") === "dark" ? "vs-dark" : "vs");
  const create = (host, options) =>
    window.monaco.editor.create(host, { automaticLayout: true, theme: theme(), ...options });
  const createDiff = (host, options) =>
    window.monaco.editor.createDiffEditor(host, { automaticLayout: true, theme: theme(), ...options });
  // Keep the enhancement budget separate from the server's source limits.
  const budget = 256 * 1024;
  const encoder = new TextEncoder();
  function supports(...values) {
    let remaining = budget;
    for (const value of values) {
      if (typeof value !== "string" || value.length > remaining) return false;
      remaining -= encoder.encode(value).length;
      if (remaining < 0) return false;
    }
    return true;
  }
  function language(slot) {
    if (slot.startsWith("contact.")) slot = slot.slice(8);
    if (["vi", "en", "html"].includes(slot)) return "html";
    if (slot === "css") return "css";
    if (slot === "js") return "javascript";
    if (["homepage", "header", "footer", "head"].includes(slot) || slot.startsWith("page:")) return "html";
    return null;
  }
  const variables = [
    "siteName",
    "siteDescription",
    "year",
    "logo",
    "navigation",
    "pageTitle",
    "userName",
    "accountUrl"
  ].map(key => "{{" + key + "}}");
  const contactVariables = [
    ...variables,
    "{{contactEmail}}",
    "{{contactMailto}}",
    "{{newTicketUrl}}",
    "{{ticketsUrl}}"
  ];
  const classes = [
    "container",
    "container-fluid",
    "row",
    "col",
    "col-md-6",
    "col-md-4",
    "g-4",
    "h-100",
    "card",
    "card-body",
    "card-header",
    "card-title",
    "card-footer",
    "card-bordered",
    "text-primary",
    "text-muted",
    "fw-bold",
    "btn",
    "btn-primary",
    "btn-light",
    "d-flex",
    "flex-wrap",
    "align-items-center",
    "justify-content-between",
    "bg-light-primary",
    "bg-light-success",
    "border-top"
  ];
  function suggestions(lang, line) {
    if (lang === "css" && /\.[\w-]*$/.test(line)) return classes;
    if (lang !== "html") return [];
    return /\bclass\s*=\s*["'][^"']*$/i.test(line) ? classes : variables;
  }
  function resources() {
    const stack = [];
    return {
      use(value) {
        stack.push(value);
        return value;
      },
      dispose() {
        while (stack.length) stack.pop().dispose();
      }
    };
  }
  function observe(scope) {
    const observer = new MutationObserver(() => window.monaco.editor.setTheme(theme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
    scope.use({ dispose: () => observer.disconnect() });
  }
  const options = {
    minimap: { enabled: false },
    fontSize: 13,
    scrollBeyondLastLine: false,
    wordWrap: "on",
    fixedOverflowWidgets: true,
    scrollbar: { alwaysConsumeMouseWheel: false }
  };
  function diff(host, before, after, lang) {
    const scope = resources(),
      api = window.monaco;
    try {
      const original = scope.use(api.editor.createModel(before, lang)),
        modified = scope.use(api.editor.createModel(after, lang));
      const view = scope.use(
        createDiff(host, {
          ...options,
          readOnly: true,
          originalEditable: false,
          renderSideBySide: false,
          diffWordWrap: "on",
          ignoreTrimWhitespace: false,
          enableSplitViewResizing: false
        })
      );
      view.setModel({ original, modified });
      observe(scope);
      return scope;
    } catch (error) {
      scope.dispose();
      throw error;
    }
  }
  function attach({ host, source, slot, onLarge }) {
    const scope = resources(),
      api = window.monaco,
      lang = language(slot);
    let updating = false,
      disposed = false;
    try {
      const model = scope.use(api.editor.createModel(source.value, lang));
      model.updateOptions({ insertSpaces: true, tabSize: 2 });
      const editor = scope.use(
        create(host, {
          ...options,
          model,
          readOnly: source.readOnly,
          ariaLabel: source.labels?.[0]?.textContent || slot
        })
      );
      observe(scope);
      function setSelection() {
        const start = model.getPositionAt(source.selectionStart),
          end = model.getPositionAt(source.selectionEnd);
        editor.setSelection(new api.Range(start.lineNumber, start.column, end.lineNumber, end.column));
      }
      setSelection();
      if (!source.readOnly) {
        scope.use(
          api.languages.registerCompletionItemProvider(lang, {
            triggerCharacters: ["{", '"', ".", " "],
            provideCompletionItems(target, position) {
              if (target !== model) return;
              const line = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
              const options = suggestions(lang, line);
              const isVariable = options === variables;
              const values = slot === "html" && isVariable ? contactVariables : options;
              const token = (isVariable ? /\{{0,2}[\w]*$/ : /[\w-]*$/).exec(line)[0];
              const range = new api.Range(
                position.lineNumber,
                position.column - token.length,
                position.lineNumber,
                position.column
              );
              return {
                suggestions: values.map(label => ({
                  label,
                  insertText: label,
                  range,
                  kind: isVariable ? api.languages.CompletionItemKind.Variable : api.languages.CompletionItemKind.Class
                }))
              };
            }
          })
        );
      }
      function clearError() {
        api.editor.setModelMarkers(model, "studio-format", []);
      }
      scope.use(
        editor.onDidChangeCursorSelection(({ selection }) => {
          if (updating || disposed) return;
          source.setSelectionRange(
            model.getOffsetAt(selection.getStartPosition()),
            model.getOffsetAt(selection.getEndPosition()),
            selection.getDirection() === api.SelectionDirection.RTL ? "backward" : "forward"
          );
        })
      );
      scope.use(
        model.onDidChangeContent(() => {
          if (updating || disposed) return;
          clearError();
          const value = model.getValue();
          if (source.readOnly) {
            sync();
            return;
          }
          source.value = value;
          updating = true;
          try {
            source.dispatchEvent(new Event("input", { bubbles: true }));
          } finally {
            updating = false;
          }
          if (!supports(value))
            queueMicrotask(() => {
              if (!disposed && !supports(source.value)) onLarge();
            });
        })
      );
      function sync() {
        if (updating || disposed) return;
        if (!supports(source.value)) {
          onLarge();
          return;
        }
        if (model.getValue() === source.value) return;
        updating = true;
        try {
          clearError();
          model.setValue(source.value);
          setSelection();
        } finally {
          updating = false;
        }
      }
      const focused = source === document.activeElement;
      source.hidden = true;
      if (focused) editor.focus();
      return {
        sync,
        find() {
          editor.focus();
          editor.getAction(source.readOnly ? "actions.find" : "editor.action.startFindReplaceAction")?.run();
        },
        mark(line, message) {
          if (!Number.isInteger(line) || line < 1 || line > model.getLineCount()) return;
          api.editor.setModelMarkers(model, "studio-format", [
            {
              severity: api.MarkerSeverity.Error,
              message,
              startLineNumber: line,
              startColumn: 1,
              endLineNumber: line,
              endColumn: model.getLineMaxColumn(line)
            }
          ]);
          editor.revealLineInCenter(line);
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          source.hidden = false;
          scope.dispose();
        }
      };
    } catch (error) {
      source.hidden = false;
      scope.dispose();
      throw error;
    }
  }
  window.StudioMonaco = { load: loadMonaco, create, createDiff, language, supports, suggestions, attach, diff };
})();
