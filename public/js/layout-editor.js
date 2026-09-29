/** Draft HTML editor. Preview is sandboxed; publish and restore use revision checks. */
(() => {
  window.renderLayoutEditor = async (panel, vi) => {
    const t = (vn, en) => (vi ? vn : en);
    const el = (tag, value = "", cls = "") => {
      const n = document.createElement(tag);
      n.textContent = value;
      n.className = cls;
      return n;
    };
    const host = el("div");
    panel.replaceChildren(host);
    const message = el("div", "", "alert d-none");
    message.setAttribute("role", "status");
    let actionAnchor = null;
    const show = (text, error = false) => {
      if (actionAnchor) return App.actionNotice(actionAnchor, text, error);
      message.textContent = text;
      message.className = "alert " + (error ? "alert-danger" : "alert-success");
      return message;
    };
    const request = async (path = "", body) =>
      (await App.request("/api/admin/layout" + path, body === undefined ? {} : { method: "POST", body })).data;
    let state,
      busy = false;
    const controls = {};
    const button = (label, action, style = "light-primary") => {
      const n = el("button", label, "btn btn-sm btn-" + style);
      n.type = "button";
      n.onclick = async () => {
        if (busy) return;
        busy = true;
        n.disabled = true;
        try {
          await action();
        } catch (e) {
          show(e.message, true);
        } finally {
          busy = false;
          n.disabled = false;
        }
      };
      return n;
    };
    host.append(
      el("h2", t("Chỉnh sửa giao diện", "Layout editor")),
      el(
        "p",
        t(
          "Sửa HTML cho header, footer và trang chủ. Bản nháp chỉ xuất hiện sau khi Xuất bản. Menu tài khoản được giữ lại; Admin và trang đăng nhập luôn dùng giao diện mặc định.",
          "Edit header, footer and homepage HTML. Drafts go live only after Publish. Account controls are preserved; Admin and login pages keep the default layout."
        ),
        "text-gray-700"
      ),
      el(
        "p",
        t(
          "Biến: {{siteName}}, {{siteDescription}}, {{year}}. Hỗ trợ thẻ nội dung, ảnh, link, bảng, class Bootstrap và một số style cơ bản. Script, iframe, form, EJS và thuộc tính sự kiện sẽ bị loại bỏ. Dùng đường dẫn ảnh nội bộ như /uploads/site/... để phù hợp CSP của website.",
          "Variables: {{siteName}}, {{siteDescription}}, {{year}}. Supports content tags, images, links, tables, Bootstrap classes and basic styles. Scripts, frames, forms, EJS and event attributes are excluded. Use local image URLs to match site CSP."
        ),
        "text-gray-700"
      )
    );
    const editors = el("div", "", "row g-4");
    for (const [key, title] of [
      ["header", "Header"],
      ["footer", "Footer"],
      ["homepage", t("Trang chủ", "Homepage")]
    ]) {
      const box = el("div", "", "col-12");
      const details = el("details", "", "border rounded p-4");
      details.open = key === "homepage";
      details.append(el("summary", title, "fw-bold fs-5 mb-3"));
      const label = el("label", "", "form-check mb-3"),
        checkbox = el("input", "", "form-check-input");
      checkbox.type = "checkbox";
      label.append(checkbox, el("span", t("Dùng nội dung tùy chỉnh", "Use custom content"), "form-check-label"));
      const sourceLabel = el("label", title + " HTML", "form-label");
      const source = el("textarea", "", "form-control font-monospace");
      source.rows = 10;
      source.spellcheck = false;
      source.id = "layout-html-" + key;
      sourceLabel.htmlFor = source.id;
      controls[key] = { checkbox, source };
      details.append(label, sourceLabel, source);
      box.append(details);
      editors.append(box);
    }
    host.append(editors);
    const draft = () =>
      Object.fromEntries(
        Object.entries(controls).map(([k, c]) => [k, { enabled: c.checkbox.checked, html: c.source.value }])
      );
    const apply = () => {
      for (const [key, c] of Object.entries(controls)) {
        c.checkbox.checked = state.draft[key]?.enabled === true;
        c.source.value = state.draft[key]?.html || "";
      }
      history.replaceChildren(el("h3", t("Lịch sử xuất bản", "Publication history"), "fs-5"));
      if (!state.history.length)
        history.append(el("p", t("Chưa có phiên bản trước.", "No previous versions."), "text-muted"));
      for (const version of state.history)
        history.append(
          button(
            new Date(version.at).toLocaleString() + " · " + t("Khôi phục vào nháp", "Restore as draft"),
            async () => {
              if (!confirm(t("Thay bản nháp bằng phiên bản này?", "Replace draft with this version?"))) return;
              state = await request("/restore", { revision: state.revision, id: version.id });
              apply();
              show(
                t(
                  "Đã khôi phục bản nháp. Xem trước rồi xuất bản để áp dụng.",
                  "Draft restored. Preview and publish to apply."
                )
              );
            }
          )
        );
    };
    const save = async () => {
      state = await request("/save", { revision: state.revision, draft: draft() });
      apply();
    };
    const frame = el("iframe", "", "border rounded w-100 bg-white");
    frame.title = t("Xem trước giao diện", "Layout preview");
    frame.setAttribute("sandbox", "");
    frame.style.height = "650px";
    const previewWrap = el("div", "", "overflow-auto my-5");
    previewWrap.append(frame);
    previewWrap.hidden = true;
    const mobile = el("input", "", "form-check-input");
    mobile.type = "checkbox";
    const mobileLabel = el("label", "", "form-check");
    mobileLabel.append(mobile, el("span", t("Xem ở 390px (điện thoại)", "390px mobile preview"), "form-check-label"));
    mobile.onchange = () => {
      frame.classList.toggle("w-100", !mobile.checked);
      frame.style.width = mobile.checked ? "390px" : "100%";
    };
    const actions = el("div", "", "d-flex flex-wrap gap-2 my-5");
    actionAnchor = actions;

    const previewAction = async () => {
      const preview = await request("/preview", { draft: draft() });
      const section = key =>
        preview.sections[key] ??
        '<p style="color:#555;padding:16px">' +
          t("Đang dùng giao diện mặc định: ", "Default layout: ") +
          key +
          "</p>";
      frame.srcdoc =
        '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' ' +
        location.origin +
        "; img-src " +
        location.origin +
        "; font-src " +
        location.origin +
        ' data:;"><link rel="stylesheet" href="' +
        location.origin +
        '/css/style.bundle.css"></head><body>' +
        section("header") +
        '<main class="container p-4">' +
        section("homepage") +
        "</main>" +
        section("footer") +
        "</body></html>";
      previewWrap.hidden = false;
    };

    const publish = button(
      t("Xuất bản", "Publish"),
      async () => {
        if (!confirm(t("Xuất bản giao diện này cho website?", "Publish this layout to the website?"))) return;
        await save();
        state = await request("/publish", { revision: state.revision });
        apply();
        show(t("Đã xuất bản. Tải lại website để xem thay đổi.", "Published. Reload the website to see changes."));
      },
      "primary"
    );

    const more = App.actionMenu(
      [
        {
          label: t("Lưu nháp", "Save draft"),
          action: async () => {
            try {
              await save();
              show(t("Đã lưu bản nháp và lọc HTML.", "Draft saved and HTML sanitized."));
            } catch (error) {
              show(error.message, true);
            }
          }
        },
        {
          label: t("Xem trước", "Preview"),
          action: async () => {
            try {
              await previewAction();
            } catch (error) {
              show(error.message, true);
            }
          }
        },
        { divider: true },
        {
          label: t("Dùng lại mặc định", "Restore defaults"),
          action: async () => {
            if (
              !confirm(
                t(
                  "Tắt toàn bộ tùy chỉnh trong bản nháp? Cần Xuất bản để áp dụng.",
                  "Disable all draft customizations? Publish to apply."
                )
              )
            )
              return;
            try {
              Object.values(controls).forEach(c => (c.checkbox.checked = false));
              await save();
              show(
                t(
                  "Đã lưu nháp dùng giao diện mặc định. Xuất bản để áp dụng.",
                  "Default layout saved as draft. Publish to apply."
                )
              );
            } catch (error) {
              show(error.message, true);
            }
          }
        },
        {
          label: t("Tải lại bản nháp", "Reload draft"),
          action: async () => {
            if (!confirm(t("Bỏ nội dung chưa lưu và tải lại?", "Discard unsaved edits and reload?"))) return;
            try {
              state = await request();
              apply();
              show(t("Đã tải lại bản nháp.", "Draft reloaded."));
            } catch (error) {
              show(error.message, true);
            }
          }
        }
      ],
      { label: t("Thao tác khác", "More actions") }
    );

    actions.append(publish, more);
    const history = el("div", "", "d-flex flex-column gap-3 mt-5");
    host.append(actions, mobileLabel, previewWrap, history);
    state = await request();
    if (host.isConnected) apply();
  };
})();
