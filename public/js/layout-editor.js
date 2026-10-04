/** Full website studio: one draft, isolated previews, explicit publication and revision conflicts. */
(() => {
  const BLOCKS = {
    hero: '<section class="card border-0 bg-light-primary mb-8"><div class="card-body p-10"><span class="badge badge-primary mb-4">{{siteName}}</span><h1 class="display-4 fw-bold">Ý tưởng của bạn bắt đầu tại đây</h1><p class="fs-3 text-muted">Thay nội dung, hình ảnh và lời kêu gọi hành động.</p><a class="btn btn-primary" href="/p/lien-he">Liên hệ</a></div></section>',
    cards:
      '<section class="row g-5 mb-8"><div class="col-md-4"><div class="card h-100"><div class="card-body"><h2>Tính năng 1</h2><p>Nội dung giới thiệu</p></div></div></div><div class="col-md-4"><div class="card h-100"><div class="card-body"><h2>Tính năng 2</h2><p>Nội dung giới thiệu</p></div></div></div><div class="col-md-4"><div class="card h-100"><div class="card-body"><h2>Tính năng 3</h2><p>Nội dung giới thiệu</p></div></div></div></section>',
    image:
      '<figure class="mb-8"><img class="img-fluid rounded" src="/media/logos/logo-2.svg" alt="Hình ảnh"><figcaption class="text-muted mt-3">Chú thích hình ảnh</figcaption></figure>',
    faq: '<section class="card mb-8"><div class="card-body"><h2>Câu hỏi thường gặp</h2><details class="border rounded p-4 mb-3"><summary class="fw-bold">Câu hỏi thứ nhất</summary><p class="mt-3">Câu trả lời</p></details><details class="border rounded p-4"><summary class="fw-bold">Câu hỏi thứ hai</summary><p class="mt-3">Câu trả lời</p></details></div></section>',
    contact:
      '<section class="card mb-8"><div class="card-body"><h2>Liên hệ</h2><p>Địa chỉ và thông tin liên hệ của bạn.</p><a class="btn btn-light-primary" href="mailto:contact@example.com">Gửi email</a></div></section>',
    menu: '<nav class="d-flex align-items-center flex-wrap gap-4 p-4"><a class="fw-bold fs-3" href="/">{{siteName}}</a>{{navigation}}</nav>',
    footer:
      '<footer class="border-top py-8"><div class="d-flex flex-wrap justify-content-between gap-4"><span>© {{year}} {{siteName}}</span><nav class="d-flex gap-3">{{navigation}}</nav></div></footer>'
  };
  window.renderLayoutEditor = async (panel, vi) => {
    window.__layoutEditorCleanup?.();
    const t = (vn, en) => (vi ? vn : en);
    const el = (tag, value = "", cls = "") => {
      const n = document.createElement(tag);
      n.textContent = value;
      n.className = cls;
      return n;
    };
    const host = el("div");
    host.dataset.appearanceStudio = "1";
    panel.replaceChildren(host);
    const request = async (path = "", body) =>
      (await App.request("/api/admin/layout" + path, body === undefined ? {} : { method: "POST", body })).data;
    const grants = (await App.request("/api/admin/permissions")).data.allowed;
    const allowed = grant => grants.includes("*") || grants.includes(grant);
    let state = await request(),
      draft = structuredClone(state.draft),
      dirty = false,
      busy = false,
      disposed = false;
    let dragAttributes = new WeakMap();
    let slot = new URLSearchParams(location.search).get("editor") || "homepage",
      timer = null,
      selected = null,
      canvas = false;
    const status = el("span", "", "badge badge-light-info"),
      content = el("div"),
      history = el("div"),
      preview = el("div", "", "mt-6 overflow-auto");
    const frame = el("iframe", "", "border rounded bg-white");
    frame.title = t("Xem trước giao diện", "Appearance preview");
    frame.style.width = "100%";
    frame.style.height = "650px";
    preview.hidden = true;
    preview.append(frame);
    const autosave = el("input", "", "form-check-input");
    autosave.type = "checkbox";
    const runScripts = el("input", "", "form-check-input");
    runScripts.type = "checkbox";
    const navigation = el("div", "", "nav nav-pills gap-2 flex-wrap mb-5");
    const source = el("textarea", "", "form-control font-monospace fs-7");
    source.rows = 20;
    source.spellcheck = false;
    source.wrap = "off";
    source.style.tabSize = "2";
    source.dataset.studioSource = "1";
    const dirtyStatus = () => {
      status.textContent =
        t("Phiên bản ", "Revision ") +
        state.revision +
        (dirty ? t(" · Chưa lưu", " · Unsaved") : t(" · Đã lưu nháp", " · Draft saved"));
    };
    const changed = () => {
      dirty = true;
      dirtyStatus();
      if (autosave.checked && allowed("layout.write")) {
        clearTimeout(timer);
        timer = setTimeout(() => run(save), 1200);
      }
    };
    const run = async action => {
      if (busy || disposed) return;
      busy = true;
      host.inert = true;
      try {
        await action();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        busy = false;
        host.inert = false;
      }
    };
    const button = (label, action, cls = "light-primary") => {
      const n = el("button", label, "btn btn-sm btn-" + cls);
      n.type = "button";
      n.onclick = () => run(action);
      return n;
    };
    const field = (label, input, parent = content) => {
      const box = el("div", "", "mb-4");
      const caption = el("label", label, "form-label");
      input.id ||= "studio-field-" + Math.random().toString(36).slice(2);
      caption.htmlFor = input.id;
      box.append(caption, input);
      parent.append(box);
      return input;
    };
    const input = (value, onChange, type = "text") => {
      const n = el("input", "", "form-control form-control-sm");
      n.type = type;
      if (type === "checkbox") {
        n.className = "form-check-input";
        n.checked = value;
      } else n.value = value ?? "";
      n.oninput = () => {
        onChange(type === "checkbox" ? n.checked : n.value);
        changed();
      };
      n.disabled = !allowed("layout.write");
      return n;
    };
    const isHtml = () => ["header", "footer", "homepage"].includes(slot) || slot.startsWith("page:");
    const section = () => (slot.startsWith("page:") ? draft.pages.find(p => p.slug === slot.slice(5)) : draft[slot]);
    const getSource = () => (isHtml() ? section()?.html || "" : draft[slot] || "");
    const setSource = value => {
      if (isHtml()) section().html = value;
      else draft[slot] = value;
      changed();
    };
    const syncVisual = () => {
      if (!canvas || runScripts.checked) return;
      const root = frame.contentDocument?.querySelector("#appearance-preview-content");
      if (root) {
        const clone = root.cloneNode(true);
        [...root.children].forEach((child, index) => {
          if (dragAttributes.has(child)) {
            const old = dragAttributes.get(child);
            if (old === null) clone.children[index].removeAttribute("draggable");
            else clone.children[index].setAttribute("draggable", old);
          }
        });
        setSource(clone.innerHTML);
        source.value = getSource();
      }
    };
    const renderHistory = () => {
      history.replaceChildren(el("h3", t("Lịch sử phiên bản", "Version history"), "fs-5 mt-8"));
      if (!state.history.length)
        history.append(el("p", t("Chưa có phiên bản trước.", "No previous versions."), "text-muted"));
      for (const version of state.history) {
        const row = el("div", "", "d-flex align-items-center justify-content-between border-bottom py-3 gap-4");
        row.append(el("span", new Date(version.at).toLocaleString() + (version.note ? " · " + version.note : "")));
        if (allowed("layout.code"))
          row.append(
            App.actionMenu(
              [
                {
                  label: t("Khôi phục vào nháp", "Restore as draft"),
                  action: () =>
                    run(async () => {
                      if (
                        !(await App.confirm(t("Thay bản nháp bằng phiên bản này?", "Replace draft with this version?")))
                      )
                        return;
                      state = await request("/restore", { revision: state.revision, id: version.id });
                      draft = structuredClone(state.draft);
                      dirty = false;
                      render();
                      renderHistory();
                      App.toast(t("Đã khôi phục vào bản nháp.", "Restored as draft."));
                    })
                }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
        history.append(row);
      }
      history.append(
        button(t("Xem thêm phiên bản", "Load more versions"), async () => {
          const last = state.history.at(-1);
          const oldest = last ? last.at + "~" + last.id : null;
          const items = await request("/history" + (oldest ? "?before=" + encodeURIComponent(oldest) : ""));
          const seen = new Set(state.history.map(v => v.id));
          state.history.push(
            ...items
              .filter(v => !seen.has(v._id))
              .map(v => ({ id: v._id, at: v.createdAt, note: v.note, revision: v.revision }))
          );
          renderHistory();
        })
      );
    };
    async function save() {
      syncVisual();
      state = await request("/save", { revision: state.revision, draft });
      draft = structuredClone(state.draft);
      dirty = false;
      dirtyStatus();
      renderHistory();
      App.toast(t("Đã lưu bản nháp.", "Draft saved."));
    }
    async function showPreview(edit = false) {
      syncVisual();
      canvas = edit;
      selected = null;
      const result = await request("/preview", {
        draft,
        slot: isHtml() ? slot : "all",
        runScripts: !edit && runScripts.checked
      });
      frame.setAttribute("sandbox", !edit && runScripts.checked ? "allow-scripts" : "allow-same-origin");
      frame.onload = () => {
        if (!canvas || disposed) return;
        const root = frame.contentDocument?.querySelector("#appearance-preview-content");
        if (!root) return;
        root.contentEditable = "true";
        root.oninput = syncVisual;
        root.onclick = event => {
          event.preventDefault();
          selected = event.target === root ? null : event.target;
        };
        for (const n of root.children) {
          dragAttributes.set(n, n.getAttribute("draggable"));
          n.draggable = true;
          n.ondragstart = () => {
            selected = n;
          };
          n.ondragover = event => event.preventDefault();
          n.ondrop = event => {
            event.preventDefault();
            if (selected && selected !== n && selected.parentElement === root) {
              root.insertBefore(selected, n);
              syncVisual();
            }
          };
        }
      };
      frame.src = result.url;
      preview.hidden = false;
    }
    const header = el("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-4 mb-5");
    const title = el("div");
    title.append(
      el("h2", t("Studio giao diện", "Website studio"), "fw-bold fs-2"),
      el(
        "p",
        t(
          "HTML đầy đủ, CSS/JavaScript, trang riêng, menu, tài nguyên và thiết kế. Lưu nháp → xem trước → xuất bản.",
          "Full HTML, CSS/JavaScript, custom pages, menus, assets and design. Save draft → preview → publish."
        ),
        "text-muted mb-2"
      ),
      status
    );
    header.append(title);
    const publish = button(
      t("Xuất bản", "Publish"),
      async () => {
        if (!(await App.confirm(t("Xuất bản toàn bộ giao diện này?", "Publish this entire website design?")))) return;
        const note = await App.prompt(t("Ghi chú phiên bản (có thể để trống)", "Version note (optional)"), "");
        if (note === null) return;
        syncVisual();
        if (dirty) await save();
        state = await request("/publish", { revision: state.revision, note });
        draft = structuredClone(state.draft);
        dirty = false;
        dirtyStatus();
        renderHistory();
        App.toast(t("Đã xuất bản giao diện.", "Appearance published."));
      },
      "primary"
    );
    publish.disabled = !allowed("layout.write");
    header.append(publish);
    host.append(header, navigation, content);
    const mainActions = [
      { label: t("Lưu nháp", "Save draft"), action: () => run(save) },
      {
        label: t("Xem trước toàn trang", "Preview entire page"),
        action: () =>
          run(async () => {
            syncVisual();
            const result = await request("/preview", { draft, slot: "all", runScripts: runScripts.checked });
            canvas = false;
            frame.setAttribute("sandbox", runScripts.checked ? "allow-scripts" : "allow-same-origin");
            frame.onload = null;
            frame.src = result.url;
            preview.hidden = false;
          })
      },
      {
        label: t("Xuất cấu hình JSON", "Export JSON"),
        action: () => {
          const blob = new Blob([JSON.stringify({ format: "app-appearance-v1", draft }, null, 2)], {
            type: "application/json"
          });
          const url = URL.createObjectURL(blob);
          const a = el("a");
          a.href = url;
          a.download = "app-appearance.json";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      },
      {
        label: t("Nhập cấu hình JSON", "Import JSON"),
        action: () => {
          const n = el("input");
          n.type = "file";
          n.accept = ".json,application/json";
          n.onchange = () =>
            run(async () => {
              if (!n.files[0]) return;
              const value = JSON.parse(await n.files[0].text());
              if (value.format !== "app-appearance-v1" || !value.draft)
                throw new Error(t("Cấu hình không hợp lệ.", "Invalid configuration."));
              if (
                !(await App.confirm(
                  t("Thay nội dung nháp bằng cấu hình nhập?", "Replace this draft with the imported configuration?")
                ))
              )
                return;
              const result = await request("/preview", { draft: value.draft });
              draft = result.draft;
              changed();
              render();
            });
          n.click();
        }
      },
      {
        label: t("Tải lại nháp", "Reload draft"),
        action: () =>
          run(async () => {
            if (dirty && !(await App.confirm(t("Bỏ thay đổi chưa lưu?", "Discard unsaved changes?")))) return;
            state = await request();
            draft = structuredClone(state.draft);
            dirty = false;
            canvas = false;
            render();
            renderHistory();
          })
      },
      { divider: true },
      {
        label: t("Tắt toàn bộ tùy chỉnh", "Disable customizations"),
        danger: true,
        action: () =>
          run(async () => {
            if (
              !(await App.confirm(
                t("Tạo nháp dùng lại giao diện mặc định?", "Prepare a draft using the original theme?")
              ))
            )
              return;
            for (const k of ["header", "footer", "homepage"]) draft[k].enabled = false;
            draft.css = "";
            draft.js = "";
            draft.head = "";
            draft.pages.forEach(p => (p.enabled = false));
            draft.design = {
              primary: "#1b84ff",
              background: "",
              color: "",
              font: "",
              radius: "",
              width: "",
              bodyClass: "",
              toolbar: true,
              csp: {}
            };
            changed();
            render();
          })
      }
    ];
    const actions = el("div", "", "d-flex flex-wrap gap-3 align-items-center my-5");
    actions.append(
      App.actionMenu(
        allowed("layout.write")
          ? mainActions
          : mainActions.filter(item =>
              [
                t("Xem trước toàn trang", "Preview entire page"),
                t("Xuất cấu hình JSON", "Export JSON"),
                t("Tải lại nháp", "Reload draft")
              ].includes(item.label)
            ),
        { label: t("Thao tác bản nháp", "Draft actions") }
      )
    );
    const autoLabel = el("label", "", "form-check");
    autoLabel.append(autosave, el("span", t("Tự lưu sau khi sửa", "Autosave after editing"), "form-check-label"));
    autosave.disabled = !allowed("layout.write");
    actions.append(autoLabel);
    host.append(actions);
    const previewControls = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-3");
    for (const [width, label] of [
      ["100%", t("Máy tính", "Desktop")],
      ["768px", t("Máy tính bảng", "Tablet")],
      ["390px", t("Điện thoại", "Mobile")]
    ])
      previewControls.append(
        button(label, () => {
          frame.style.width = width;
        })
      );
    const customWidth = input(
      "",
      value => {
        if (/^\d+$/.test(value)) frame.style.width = value + "px";
      },
      "number"
    );
    customWidth.style.width = "120px";
    customWidth.placeholder = "px";
    customWidth.setAttribute("aria-label", t("Chiều rộng xem trước", "Preview width"));
    previewControls.append(customWidth);
    const scriptLabel = el("label", "", "form-check");
    scriptLabel.append(
      runScripts,
      el("span", t("Chạy JavaScript trong xem trước", "Run JavaScript in preview"), "form-check-label")
    );
    previewControls.append(scriptLabel);
    host.append(previewControls, preview, history);
    function render() {
      canvas = false;
      navigation.replaceChildren();
      content.replaceChildren();
      const tabs = [
        ["homepage", t("Trang chủ", "Homepage")],
        ["header", "Header"],
        ["footer", "Footer"],
        ["css", "CSS"],
        ["js", "JavaScript"],
        ["head", "Head / SEO"],
        ["pages", t("Trang riêng", "Pages")],
        ["navigation", "Menu"],
        ["design", t("Thiết kế", "Design")],
        ["assets", t("Tài nguyên", "Assets")]
      ];
      for (const p of draft.pages) tabs.push(["page:" + p.slug, p.title || p.slug]);
      if (!tabs.some(([id]) => id === slot)) slot = "homepage";
      for (const [id, label] of tabs)
        navigation.append(
          button(
            label,
            () => {
              syncVisual();
              slot = id;
              render();
            },
            id === slot ? "primary" : "light"
          )
        );
      if (isHtml() || ["css", "js", "head"].includes(slot)) {
        if (isHtml() && allowed("layout.write")) {
          const item = section();
          field(
            t("Bật nội dung tùy chỉnh", "Enable custom content"),
            input(item.enabled, value => (item.enabled = value), "checkbox")
          );
          if (allowed("layout.code"))
            field(
              t(
                "HTML đầy đủ: script, iframe, form, SVG, class và style tùy ý",
                "Full HTML: scripts, frames, forms, SVG, arbitrary classes and styles"
              ),
              input(
                item.mode === "full",
                value => {
                  item.mode = value ? "full" : "safe";
                },
                "checkbox"
              )
            );
          if (slot.startsWith("page:")) {
            field(
              t("Tiêu đề", "Title"),
              input(item.title, value => (item.title = value))
            );
            field(
              t("Mô tả SEO", "SEO description"),
              input(item.description, value => (item.description = value))
            );
            field(
              t("Chỉ người đăng nhập", "Authenticated visitors only"),
              input(
                item.visibility === "authenticated",
                value => (item.visibility = value ? "authenticated" : "public"),
                "checkbox"
              )
            );
          }
        }
        source.value = getSource();
        source.readOnly = !allowed("layout.write") || (!isHtml() && !allowed("layout.code"));
        source.oninput = () => {
          canvas = false;
          setSource(source.value);
        };
        field((isHtml() ? "HTML" : slot.toUpperCase()) + t(" · Mã nguồn", " · Source"), source);
        const editorActions = [
          {
            label: t("Định dạng", "Format"),
            action: () =>
              run(async () => {
                const result = await request("/format", {
                  type: isHtml() || slot === "head" ? "html" : slot,
                  code: source.value
                });
                source.value = result.code;
                setSource(source.value);
              })
          },
          {
            label: t("Tìm và thay thế", "Find and replace"),
            action: () =>
              run(async () => {
                const find = await App.prompt(t("Tìm nội dung", "Find text"), "");
                if (!find) return;
                const value = await App.prompt(t("Thay bằng", "Replace with"), "");
                if (value === null) return;
                source.value = source.value.split(find).join(value);
                setSource(source.value);
              })
          },
          { label: t("Xem trước", "Preview"), action: () => run(() => showPreview(false)) }
        ];
        if (isHtml()) {
          editorActions.push({
            label: t("Chỉnh sửa trực quan", "Visual editing"),
            action: () => run(() => showPreview(true))
          });
          const templates = App.actionMenu(
            Object.entries(BLOCKS).map(([name, html]) => ({
              label: name,
              action: () => {
                section().enabled = true;
                if (allowed("layout.code")) section().mode = "full";
                setSource(getSource() + "\n" + html);
                source.value = getSource();
              }
            })),
            { label: t("Chèn khối mẫu", "Insert block") }
          );
          content.append(templates);
        }
        content.append(
          App.actionMenu(
            allowed("layout.write")
              ? editorActions
              : editorActions.filter(item => item.label === t("Xem trước", "Preview")),
            { label: t("Công cụ chỉnh sửa", "Editing tools") }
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
          const tools = el("div", "", "d-flex flex-wrap gap-3 mt-4");
          for (const [label, cmd] of [
            [t("Đậm", "Bold"), "bold"],
            [t("Nghiêng", "Italic"), "italic"],
            [t("Hoàn tác", "Undo"), "undo"],
            [t("Làm lại", "Redo"), "redo"]
          ])
            tools.append(
              button(label, () => {
                if (canvas) {
                  frame.contentDocument.execCommand(cmd);
                  syncVisual();
                }
              })
            );
          tools.append(
            button(t("Di chuyển khối lên", "Move block up"), () => {
              if (canvas && selected?.previousElementSibling) {
                selected.parentElement.insertBefore(selected, selected.previousElementSibling);
                syncVisual();
              }
            })
          );
          tools.append(
            button(t("Di chuyển khối xuống", "Move block down"), () => {
              if (canvas && selected?.nextElementSibling) {
                selected.parentElement.insertBefore(selected.nextElementSibling, selected);
                syncVisual();
              }
            })
          );
          const color = input(
            "#1b84ff",
            value => {
              if (canvas && selected) {
                selected.style.color = value;
                syncVisual();
              }
            },
            "color"
          );
          color.style.width = "60px";
          color.setAttribute("aria-label", t("Màu phần tử", "Element color"));
          tools.append(color);
          tools.append(
            button(t("Sửa thuộc tính phần tử", "Edit element attributes"), async () => {
              if (!canvas || !selected) return;
              const attr = await App.prompt(
                t("Tên thuộc tính (class, style, href, src…)", "Attribute name (class, style, href, src…)"),
                "class"
              );
              if (!attr) return;
              const value = await App.prompt(t("Giá trị", "Value"), selected.getAttribute(attr) || "");
              if (value === null) return;
              selected.setAttribute(attr, value);
              syncVisual();
            })
          );
          content.append(tools);
        }
      } else if (slot === "design") {
        for (const [key, label, type] of [
          ["primary", t("Màu chủ đạo", "Primary color"), "color"],
          ["background", t("Màu nền", "Background"), "text"],
          ["color", t("Màu chữ", "Text color"), "text"],
          ["font", t("Font chữ", "Font family"), "text"],
          ["radius", t("Bo góc (px/rem)", "Radius (px/rem)"), "text"],
          ["width", t("Chiều rộng nội dung (px/%)", "Content width (px/%)"), "text"],
          ["bodyClass", t("Class cho body", "Body classes"), "text"],
          ["toolbar", t("Hiện menu tài khoản trong header", "Show account toolbar"), "checkbox"]
        ])
          field(
            label,
            input(draft.design[key], value => (draft.design[key] = value), type)
          );
        if (allowed("layout.code"))
          for (const key of ["script", "style", "img", "font", "connect", "frame", "media", "form"])
            field(
              t("Nguồn bên ngoài: ", "External sources: ") + key + " (https://cdn.example.com, https:)",
              input(
                (draft.design.csp[key] || []).join(" "),
                value => (draft.design.csp[key] = value.split(/\s+/).filter(Boolean))
              )
            );
      } else if (slot === "pages") {
        content.append(
          button(t("Thêm trang", "Add page"), async () => {
            const slug = await App.prompt(t("Đường dẫn: /p/ten-trang", "Path: /p/page-name"), "");
            if (!slug) return;
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || draft.pages.some(p => p.slug === slug))
              throw new Error(t("Tên trang không hợp lệ hoặc đã có.", "Invalid or duplicate page name."));
            draft.pages.push({
              slug,
              title: slug,
              description: "",
              enabled: true,
              mode: allowed("layout.code") ? "full" : "safe",
              html:
                '<section class="card"><div class="card-body"><h1>' +
                slug +
                "</h1><p>Nội dung trang</p></div></section>",
              visibility: "public"
            });
            changed();
            slot = "page:" + slug;
            render();
          })
        );
        for (const page of draft.pages) {
          const row = el("div", "", "d-flex justify-content-between border-bottom py-4 gap-4");
          row.append(el("span", page.title + " · /p/" + page.slug));
          row.append(
            App.actionMenu(
              [
                {
                  label: t("Sửa", "Edit"),
                  action: () => {
                    slot = "page:" + page.slug;
                    render();
                  }
                },
                {
                  label: t("Nhân bản", "Duplicate"),
                  action: () =>
                    run(async () => {
                      const slug = await App.prompt(t("Tên trang mới", "New page name"), page.slug + "-copy");
                      if (!slug) return;
                      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || draft.pages.some(p => p.slug === slug))
                        throw new Error(t("Tên trang không hợp lệ hoặc đã có.", "Invalid or duplicate page name."));
                      draft.pages.push({ ...page, slug });
                      changed();
                      render();
                    })
                },
                { divider: true },
                {
                  label: t("Xóa khỏi nháp", "Remove from draft"),
                  danger: true,
                  action: () =>
                    run(async () => {
                      if (!(await App.confirm(t("Xóa trang này khỏi bản nháp?", "Remove this page from the draft?"))))
                        return;
                      draft.pages = draft.pages.filter(p => p !== page);
                      changed();
                      render();
                    })
                }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
          content.append(row);
        }
      } else if (slot === "navigation") {
        content.append(
          button(t("Thêm mục menu", "Add menu item"), () => {
            draft.navigation.push({ label: "Menu", href: "/", newTab: false });
            changed();
            render();
          })
        );
        draft.navigation.forEach((item, index) => {
          const row = el("div", "", "border rounded p-4 my-4");
          field(
            t("Tên", "Label"),
            input(item.label, value => (item.label = value)),
            row
          );
          field(
            t("Liên kết", "Link"),
            input(item.href, value => (item.href = value)),
            row
          );
          field(
            t("Mở tab mới", "Open new tab"),
            input(item.newTab, value => (item.newTab = value), "checkbox"),
            row
          );
          row.append(
            App.actionMenu(
              [
                {
                  label: t("Lên", "Move up"),
                  action: () => {
                    if (index) {
                      [draft.navigation[index - 1], draft.navigation[index]] = [item, draft.navigation[index - 1]];
                      changed();
                      render();
                    }
                  }
                },
                {
                  label: t("Xuống", "Move down"),
                  action: () => {
                    if (index + 1 < draft.navigation.length) {
                      [draft.navigation[index + 1], draft.navigation[index]] = [item, draft.navigation[index + 1]];
                      changed();
                      render();
                    }
                  }
                },
                { divider: true },
                {
                  label: t("Xóa", "Remove"),
                  danger: true,
                  action: () => {
                    draft.navigation.splice(index, 1);
                    changed();
                    render();
                  }
                }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
          content.append(row);
        });
      } else if (slot === "assets") {
        const file = el("input", "", "form-control");
        file.type = "file";
        field(t("Tải ảnh, font, video hoặc tệp lên", "Upload images, fonts, videos or files"), file);
        content.append(
          button(t("Tải lên", "Upload"), async () => {
            const f = file.files[0];
            if (!f) return;
            const base64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(",")[1]);
              reader.onerror = reject;
              reader.readAsDataURL(f);
            });
            const result = (
              await App.request("/api/admin/site-assets", { method: "POST", body: { name: f.name, base64 } })
            ).data;
            await App.prompt(t("Đường dẫn tài nguyên", "Asset URL"), result.url);
            render();
          })
        );
        App.request("/api/admin/site-assets")
          .then(result => {
            if (slot !== "assets" || disposed) return;
            for (const item of result.data) {
              const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-3 gap-3");
              row.append(el("code", item.url));
              row.append(
                App.actionMenu(
                  [
                    {
                      label: t("Sao chép URL", "Copy URL"),
                      action: () =>
                        run(async () => {
                          await navigator.clipboard.writeText(item.url);
                          App.toast(t("Đã sao chép.", "Copied."));
                        })
                    },
                    { label: t("Mở", "Open"), href: item.url, target: "_blank" },
                    { divider: true },
                    {
                      label: t("Xóa", "Delete"),
                      danger: true,
                      action: () =>
                        run(async () => {
                          if (!(await App.confirm(t("Xóa tài nguyên này?", "Delete this asset?")))) return;
                          await App.request("/api/admin/site-assets/" + encodeURIComponent(item.name), {
                            method: "DELETE"
                          });
                          render();
                        })
                    }
                  ],
                  { label: t("Thao tác", "Actions") }
                )
              );
              content.append(row);
            }
          })
          .catch(error => App.toast(error.message, true));
      }
      dirtyStatus();
    }
    const keydown = event => {
      if (!host.isConnected || window.Swal?.isVisible()) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (allowed("layout.write")) run(save);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        run(() => showPreview(false));
      } else if (event.key === "Tab" && event.target === source && !source.readOnly) {
        event.preventDefault();
        const start = source.selectionStart;
        source.setRangeText("  ", start, source.selectionEnd, "end");
        setSource(source.value);
      }
    };
    const beforeUnload = event => {
      if (dirty && host.isConnected) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const updated = data => {
      if (data.revision <= state.revision || !host.isConnected) return;
      status.textContent = t(
        "Có phiên bản mới từ phiên khác. Tải lại nháp trước khi lưu.",
        "Another session changed this draft. Reload before saving."
      );
    };
    const connected = () => {
      if (host.isConnected)
        request()
          .then(latest => updated(latest))
          .catch(() => {});
    };
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      frame.onload = null;
      document.removeEventListener("keydown", keydown);
      window.removeEventListener("beforeunload", beforeUnload);
      App.socket?.off("appearance:changed", updated);
      App.socket?.off("connect", connected);
      if (window.__layoutEditorCleanup === cleanup) window.__layoutEditorCleanup = null;
    };
    document.addEventListener("keydown", keydown);
    window.addEventListener("beforeunload", beforeUnload);
    App.socket?.on("appearance:changed", updated);
    App.socket?.on("connect", connected);
    window.__layoutEditorCleanup = cleanup;
    render();
    renderHistory();
    return cleanup;
  };
})();
