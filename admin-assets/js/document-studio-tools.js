"use strict";
(() => {
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  const load = async (url, ready) => {
    if (ready()) return;
    const key = "__documentTool_" + url;
    window[key] ||= new Promise((resolve, reject) => {
      const script = el("script");
      script.src = url;
      script.onload = resolve;
      script.onerror = () => {
        delete window[key];
        reject(new Error(App.t("frontend.admin.unable_to_load_admin_module")));
      };
      document.head.append(script);
    });
    await window[key];
  };
  window.mountDocumentStudioTools = async ctx => {
    await load(
      "/api/admin/assets/js/layout-studio-pro.js",
      () => typeof window.createStudioProfessional === "function"
    );
    if (!ctx.live()) return null;
    const t = (key, vars) => App.t(["nc", key].join("."), vars),
      { host, source, css, frame, preview } = ctx;
    let stopped = false,
      editing = false,
      pending = false,
      pro,
      importer,
      importPicker;
    const live = () => !stopped && ctx.live();
    const controls = el("div", "", "d-flex flex-wrap gap-3 mb-5"),
      additional = [];
    const changed = () => {
      ctx.changed();
      pro?.record();
    };
    const setSource = value => {
      const old = source.value;
      if (
        /<html\b/i.test(old) &&
        !/<(?:html|head)\b|<!doctype/i.test(value) &&
        /<body\b[^>]*>[\s\S]*<\/body\s*>/i.test(old)
      )
        source.value = old.replace(/(<body\b[^>]*>)[\s\S]*(<\/body\s*>)/i, (_, begin, end) => begin + value + end);
      else source.value = value;
      changed();
    };
    const syncVisual = () => {
      if (!editing || !live()) return;
      const root = frame.contentDocument?.body;
      if (!root) return;
      const clone = pro?.serialize(root, root.cloneNode(true)) || root.cloneNode(true);
      clone.removeAttribute("contenteditable");
      setSource(clone.innerHTML);
    };
    const settled = async () => {
      if (pro?.isDirty() && !(await pro.applyRich())) throw new DOMException("Cancelled", "AbortError");
      if (editing) syncVisual();
      ctx.capture();
    };
    const showPreview = async (canvas = false) => {
      await settled();
      if (!live()) return;
      const result = await ctx.renderPreview(canvas);
      if (!live()) return;
      editing = canvas;
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.setAttribute("aria-busy", "true");
      frame.onload = () => {
        frame.removeAttribute("aria-busy");
        if (!live()) return;
        const root = frame.contentDocument?.body;
        if (!root) return;
        root.contentEditable = canvas && ctx.canCode() ? "true" : "false";
        if (canvas) {
          pro?.onCanvas(root);
          root.addEventListener("input", syncVisual);
        }
        pro?.onPreview(canvas);
      };
      frame.srcdoc = result.html;
      preview.hidden = false;
      frame.hidden = false;
    };
    const action = async fn => {
      if (pending || !live()) return;
      pending = true;
      try {
        await fn();
      } catch (e) {
        if (live() && e.name !== "AbortError") App.toast(e.message, true);
      } finally {
        pending = false;
      }
    };
    const format = async (control, parser) => {
      await settled();
      const result = (
        await App.request("/api/admin/document-templates/format", {
          method: "POST",
          body: { source: control.value, parser }
        })
      ).data;
      if (!live()) return;
      control.value = result.source;
      changed();
    };
    const options = [
      { label: t("studio_format_html"), disabled: !ctx.canCode(), action: () => action(() => format(source, "html")) },
      { label: t("studio_format_css"), disabled: !ctx.canCode(), action: () => action(() => format(css, "css")) },
      {
        label: t("studio_find_replace"),
        disabled: !ctx.canCode(),
        action: () =>
          action(async () => {
            const find = await App.prompt(App.t("frontend.layout_editor.find_text"), "");
            if (!find || !live()) return;
            const replacement = await App.prompt(App.t("frontend.layout_editor.replace_with"), "");
            if (replacement === null || !live()) return;
            await settled();
            source.value = source.value.split(find).join(replacement);
            changed();
          })
      },
      {
        label: t("studio_export"),
        action: () =>
          action(async () => {
            await settled();
            const bundle = { format: "app-document-v1", resource: ctx.resource(), draft: ctx.getDraft() };
            const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" })),
              a = el("a");
            a.href = url;
            a.download = ctx.resource().replace(":", "-") + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          })
      }
    ];
    if (ctx.test)
      options.push({
        label: t("studio_test_send"),
        disabled: !ctx.canWrite(),
        action: () =>
          action(async () => {
            const to = await App.prompt(t("studio_test_recipient"), "");
            if (
              !to ||
              !live() ||
              !(await App.confirm(t("studio_test_confirm", { to }))) ||
              !(await App.ensureRecentAuth())
            )
              return;
            await settled();
            await ctx.test(to);
            if (live()) App.toast(t("email_transport_accepted"));
          })
      });
    const menu = App.actionMenu(options);
    additional.push(menu);
    controls.append(menu);
    const vars = App.actionMenu(
      (ctx.variables || []).map(name => ({
        label: "{{" + name + "}} · " + t("studio_var_" + name),
        disabled: !ctx.canCode(),
        action: () => {
          const start = source.selectionStart,
            end = source.selectionEnd;
          source.value = source.value.slice(0, start) + "{{" + name + "}}" + source.value.slice(end);
          changed();
          source.focus();
        }
      })),
      { label: t("studio_insert_variable") }
    );
    additional.push(vars);
    controls.append(vars);
    const widths = el("select", "", "form-select form-select-sm w-auto");
    widths.setAttribute("aria-label", t("studio_preview_width"));
    widths.dataset.control = "select2";
    for (const width of [320, 390, 1280]) {
      const option = el("option", width + " px");
      option.value = String(width);
      widths.append(option);
    }
    widths.value = "390";
    widths.onchange = () => {
      frame.style.width = widths.value + "px";
      frame.style.maxWidth = "none";
    };
    controls.append(widths);
    controls.classList.add("studio-doc-tools");
    ctx.content.before(controls);
    pro = window.createStudioProfessional({
      host,
      content: ctx.content,
      frame,
      preview,
      source,
      vi: document.documentElement.lang !== "en",
      runtimeBase: "/api/admin/document-templates",
      rootSelector: "body",
      canWrite: ctx.canCode,
      canUploadAsset: ctx.canUploadAsset || (() => false),
      getDraft: () => {
        ctx.capture();
        return ctx.getDraft();
      },
      getState: ctx.getState,
      getSource: () => source.value,
      setSource,
      isHtml: ctx.isHtml,
      changed,
      render: () => {
        ctx.fill();
        pro?.onRender();
      },
      // The history controller calls changed and render once after replacement.
      replaceDraft: value => ctx.setDraft(value),
      showPreview,
      syncVisual,
      select: () => {},
      canvas: value => {
        editing = value;
      },
      dragAttribute: () => ({ present: false }),
      compareKeys: [
        "mode",
        "subject",
        "subjects",
        "body",
        "bodies",
        "html",
        "css",
        "layout",
        "title",
        "description",
        "accent",
        "enabled"
      ],
      blocks: ctx.blocks || [
        [
          "cta",
          '<section><h2>{{appName}}</h2><p><a href="{{link}}">' +
            App.escapeHtml(t("studio_block_action")) +
            "</a></p></section>",
          t("studio_block_action")
        ],
        ["stats", "<footer><p>© {{year}} {{appName}}</p></footer>", t("studio_block_signature")]
      ],
      appendBlock: html => {
        source.value = /<\/body\s*>/i.test(source.value)
          ? source.value.replace(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i, html + "</body>")
          : source.value + "\n" + html;
        changed();
      }
    });
    if (ctx.importDraft && ctx.canWrite()) {
      await load("/js/ui-media.js", () => typeof App.media?.upload === "function");
      if (!live()) {
        pro.cleanup();
        controls.remove();
        additional.forEach(m => m.cleanup?.());
        return null;
      }
      importer = el("details", "", "my-4 studio-doc-import");
      importer.append(el("summary", t("studio_import"), "fw-semibold cursor-pointer"));
      const input = el("input");
      input.type = "file";
      input.accept = ".json";
      importer.append(input);
      ctx.content.after(importer);
      importPicker = App.media.upload(importer, { input, maxFiles: 1, maxBytes: 2 * 1024 * 1024 });
      const importAction = el("button", t("studio_import"), "btn btn-light-primary");
      importAction.type = "button";
      importer.append(importAction);
      importAction.onclick = () =>
        action(async () => {
          const file = importPicker.files()[0];
          if (!file) return;
          const value = JSON.parse(await file.text());
          if (!live() || !(await App.confirm(t("studio_import_confirm")))) return;
          await settled();
          const draft = await ctx.importDraft(value);
          if (!live()) return;
          pro.flushHistory();
          ctx.setDraft(draft);
          ctx.fill();
          changed();
          pro.onRender();
          importPicker.clear();
        });
      importPicker.bindAction(importAction, { label: t("studio_import") });
    }
    const guard = App.addNavigationGuard?.(
      () => (!ctx.dirty() && !pro.isDirty()) || App.confirm(t("studio_discard_confirm"))
    );
    App.ui?.mount?.(host);
    pro.onRender();
    return {
      pro,
      settled,
      showPreview,
      onRender: () => pro.onRender(),
      cleanup() {
        stopped = true;
        guard?.();
        importPicker?.destroy();
        importer?.remove();
        pro.cleanup();
        frame.onload = null;
        controls.remove();
        additional.forEach(m => m.cleanup?.());
      }
    };
  };
})();
