"use strict";

window.renderStudioSource = ({
  allowed,
  blockLabel,
  button,
  content,
  active,
  el,
  field,
  input,
  insertBlock,
  isHtml,
  modern,
  openPreview,
  pro,
  request,
  run,
  section,
  setSource,
  showPreview,
  slot,
  source,
  syncVisual,
  treeActive,
  websiteBlocks,
  wn,
  mountSource,
  getCodeView,
  getFrame,
  getSelection,
  isCanvas
}) => {
  if (isHtml() && allowed("layout.write")) {
    // Save and publish replace the draft while these controls stay mounted.
    const enabled = input(section().enabled, value => (section().enabled = value), "checkbox");
    enabled.dataset.studioEnabled = "1";
    const switches = modern ? el("div", "", "studio-switches") : content;
    if (modern) content.append(switches);
    const setting = (key, short, control) => {
      const caption = App.t(["frontend", "layout_editor", key].join("."));
      if (!modern) return field(caption, control);
      const label = el("label", "", "form-check form-switch form-check-custom");
      control.setAttribute("aria-label", caption);
      label.title = caption;
      label.append(control, el("span", blockLabel(short), "form-check-label"));
      switches.append(label);
    };
    setting("enable_custom_content", "short_enable", enabled);
    if (allowed("layout.code")) {
      const full = input(
        section().mode === "full",
        value => {
          section().mode = value ? "full" : "safe";
        },
        "checkbox"
      );
      full.disabled = treeActive();
      full.dataset.studioFull = "1";
      setting("full_html_scripts_frames_forms_svg_arbitrary_classes_and_styles", "short_full", full);
    }
    if (slot.startsWith("page:")) {
      field(
        App.t("addons.public_note_title"),
        input(section().title, value => (section().title = value))
      );
      field(
        App.t("frontend.layout_editor.seo_description"),
        input(section().description, value => (section().description = value))
      );
      field(
        App.t("frontend.layout_editor.authenticated_visitors_only"),
        input(
          section().visibility === "authenticated",
          value => (section().visibility = value ? "authenticated" : "public"),
          "checkbox"
        )
      );
    }
  }
  mountSource();
  const editorActions = [
    {
      label: App.t("frontend.layout_editor.format"),
      action: () =>
        run(async () => {
          if (source.readOnly) return;
          const initial = source.value,
            start = source.selectionStart,
            end = source.selectionEnd,
            partial = start !== end;
          const code = partial ? initial.slice(start, end) : initial;
          let result;
          try {
            result = await request("/format", { type: isHtml() || slot === "head" ? "html" : slot, code });
          } catch (error) {
            const match = /^STUDIO_FORMAT_LINE_(\d+)$/.exec(error.data?.errorCode);
            if (match && active() && source.value === initial)
              getCodeView()?.mark(
                Number(match[1]) + (partial ? initial.slice(0, start).split("\n").length - 1 : 0),
                App.t("admin.custom_code_invalid")
              );
            throw error;
          }
          if (!active() || source.value !== initial) return;
          if (partial)
            source.setRangeText(
              code.endsWith("\n") ? result.code : result.code.replace(/\n$/, ""),
              start,
              end,
              "select"
            );
          else source.value = result.code;
          setSource(source.value);
        })
    },
    {
      label: App.t("frontend.layout_editor.find_and_replace"),
      action: () =>
        getCodeView()
          ? getCodeView().find()
          : run(async () => {
              if (source.readOnly) return;
              const find = await App.prompt(App.t("frontend.layout_editor.find_text"), "");
              if (!find) return;
              const value = await App.prompt(App.t("frontend.layout_editor.replace_with"), "");
              if (value === null || !active()) return;
              source.value = source.value.split(find).join(value);
              setSource(source.value);
            })
    },
    { label: App.t("frontend.layout_editor.preview"), action: () => run(() => openPreview()) }
  ];
  if (isHtml() && allowed("layout.write")) {
    editorActions.push({
      label: App.t("ui_media.rich_block"),
      action: () => {
        if (content.querySelector("[data-rich-block]")) return;
        const box = el("section", "", "card border p-5 mt-4");
        box.dataset.richBlock = "1";
        const rich = el("textarea", "", "form-control");
        rich.dataset.uiRichEditor = "1";
        rich.setAttribute("aria-label", App.t("ui_media.rich_text"));
        const actions = el("div", "", "d-flex flex-wrap gap-3 mt-4");
        const close = () => {
          App.ui.unmount(box);
          box.remove();
        };
        actions.append(
          button(App.t("ui_media.insert"), async () => {
            if (rich.value.trim() && (await insertBlock("<section>" + rich.value + "</section>"))) close();
          }),
          button(App.t("ui_media.cancel"), close, "light")
        );
        box.append(el("h4", App.t("ui_media.rich_text"), "fs-5"), rich, actions);
        content.append(box);
        App.ui.mount(box);
      }
    });
  }
  if (isHtml()) {
    editorActions.push({
      label: App.t("frontend.layout_editor.visual_editing"),
      action: () => run(() => (pro ? pro.setMode("canvas") : showPreview(true)))
    });
    if (!treeActive() && allowed("layout.write")) {
      const gallery = el("details", "", "my-4 text-break w-100");
      gallery.append(el("summary", wn("library"), "fw-bold cursor-pointer"), el("p", wn("dragHint"), "form-text"));
      for (const key of ["welcome", "faq", "contact"]) {
        const sample = el("section");
        sample.append(el("h2", wn(key)), el("p", wn(key + "Copy")));
        if (key === "faq") sample.append(el("p", wn("contactCopy")));
        const tile = el("div", "", "border rounded p-4 mb-3");
        const add = button(wn("append"), () => insertBlock(sample.outerHTML, undefined, true));
        add.setAttribute("aria-label", wn("append") + " · " + wn(key));
        tile.append(sample, add);
        gallery.append(tile);
      }
      content.append(gallery);
    }
    if (!treeActive() && allowed("layout.write") && websiteBlocks.length) {
      const templates = App.actionMenu(
        websiteBlocks.map(item => ({
          label: blockLabel("block_" + item.key),
          action: () =>
            run(() => {
              if (!item.modes.includes(section().mode === "full" ? "full" : "safe")) return;
              return insertBlock(item.render(), () => {
                section().enabled = true;
                content.querySelector("[data-studio-enabled]").checked = true;
              });
            })
        })),
        { label: App.t("frontend.layout_editor.insert_block") }
      );
      content.append(templates);
    }
  }
  content.append(
    App.actionMenu(
      !source.readOnly
        ? editorActions
        : editorActions.filter(item => item.label === App.t("frontend.layout_editor.preview")),
      { label: App.t("frontend.layout_editor.editing_tools") }
    )
  );
  content.append(
    el(
      "p",
      "{{siteName}}, {{siteDescription}}, {{year}}, {{logo}}, {{navigation}}, {{pageTitle}}, {{userName}}, {{accountUrl}} · Ctrl/Cmd+S · Ctrl/Cmd+Enter",
      "text-muted fs-7 mt-4"
    )
  );
  if (isHtml() && allowed("layout.write")) {
    const tools = el("div", "", "studio-canvas-tools d-flex flex-wrap gap-3 mt-4");
    for (const [label, cmd] of [
      [App.t("frontend.layout_editor.bold"), "bold"],
      [App.t("frontend.layout_editor.italic"), "italic"],
      [App.t("frontend.layout_editor.undo"), "undo"],
      [App.t("frontend.layout_editor.redo"), "redo"]
    ])
      tools.append(
        button(label, () => {
          if (isCanvas()) {
            getFrame().contentDocument.execCommand(cmd);
            syncVisual();
          }
        })
      );
    tools.append(
      button(App.t("frontend.layout_editor.move_block_up"), () => {
        const selected = getSelection();
        if (isCanvas() && selected?.previousElementSibling) {
          selected.parentElement.insertBefore(selected, selected.previousElementSibling);
          syncVisual();
        }
      })
    );
    tools.append(
      button(App.t("frontend.layout_editor.move_block_down"), () => {
        const selected = getSelection();
        if (isCanvas() && selected?.nextElementSibling) {
          selected.parentElement.insertBefore(selected.nextElementSibling, selected);
          syncVisual();
        }
      })
    );
    const color = input(
      "#1b84ff",
      value => {
        const selected = getSelection();
        if (isCanvas() && selected) {
          selected.style.color = value;
          syncVisual();
        }
      },
      "color"
    );
    color.style.width = "60px";
    color.setAttribute("aria-label", App.t("frontend.layout_editor.element_color"));
    tools.append(color);
    tools.append(
      button(App.t("frontend.layout_editor.edit_element_attributes"), async () => {
        const selected = getSelection();
        if (!isCanvas() || !selected) return;
        const attr = await App.prompt(App.t("frontend.layout_editor.attribute_name_class_style_href_src"), "class");
        if (!attr) return;
        const value = await App.prompt(App.t("admin.value"), selected.getAttribute(attr) || "");
        if (value === null) return;
        selected.setAttribute(attr, value);
        syncVisual();
      })
    );
    content.append(tools);
  }
};

window.renderStudioContact = ({ allowed, content, el, input, current, getPage, select }) => {
  const writable = allowed("layout.write") && allowed("layout.code");
  const toggle = input(getPage().enabled, enabled => (getPage().enabled = enabled), "checkbox");
  toggle.disabled = !writable;
  toggle.dataset.contactEnabled = "1";
  const row = el("div", "", "d-flex flex-wrap align-items-baseline gap-4");
  const label = el("label", "", "form-check form-switch form-check-custom");
  label.append(toggle, el("span", App.t("frontend.layout_editor.enable_custom_content"), "form-check-label"));
  row.classList.add("mb-3");
  row.append(label);
  const link = el("a", App.t("contact_page.studio_open"), "link-primary");
  link.href = "/contact";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  row.append(link);
  content.append(row, el("p", App.t("contact_page.studio_help"), "text-gray-700"));
  if (!writable) content.append(el("p", App.t("contact_page.studio_readonly"), "text-warning"));
  const nav = el("div", "", "nav nav-tabs gap-2 mb-4");
  nav.setAttribute("role", "group");
  nav.setAttribute("aria-label", App.t("legal.public_contact"));
  for (const [key, name] of [
    ["vi", "HTML · VI"],
    ["en", "HTML · EN"],
    ["css", "CSS"],
    ["js", "JavaScript"]
  ]) {
    const tab = el("button", name, "nav-link" + (current === key ? " active" : ""));
    tab.type = "button";
    tab.dataset.contactField = key;
    tab.setAttribute("aria-pressed", String(current === key));
    tab.onclick = () => select(key);
    nav.append(tab);
  }
  content.append(nav);
  if (current === "js") content.append(el("p", App.t("contact_page.studio_warning"), "text-warning"));
  if (current === "vi" || current === "en") {
    content.append(
      el("p", App.t("contact_page.studio_tokens"), "form-text mb-1"),
      el(
        "p",
        "{{contactEmail}} · {{contactMailto}} · {{newTicketUrl}} · {{ticketsUrl}}",
        "text-break font-monospace fs-7"
      )
    );
  }
};
