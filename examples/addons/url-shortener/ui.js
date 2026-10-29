/** URL Shortener v1 UI: custom share URLs with optional link passwords. */
(() => {
  function init() {
    const root = document.querySelector('[data-addon-page="url-shortener"]');
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const host = root.querySelector("[data-addon-mount]");
    const vi = root.dataset.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const call = async body => {
      const data = (await App.request("/api/addons/url-shortener/run", { method: "POST", body })).data;
      if (data?.error) throw new Error(data.error);
      return data;
    };
    const messages = {
      INVALID_URL: tr(
        "Link đích không hợp lệ. Chỉ hỗ trợ http/https.",
        "Invalid destination. Only http/https is supported."
      ),
      INVALID_SHARE_SLUG: tr(
        "Custom link chỉ dùng chữ thường, số, dấu gạch ngang và dài 3–64 ký tự.",
        "Custom link must use lowercase letters, numbers and hyphens, 3–64 characters."
      ),
      INVALID_SHARE_PASSWORD: tr("Mật khẩu phải từ 4 đến 128 ký tự.", "Password must be 4 to 128 characters."),
      SHARE_SLUG_TAKEN: tr("Custom link này đã được sử dụng.", "This custom link is already in use."),
      LINK_LIMIT: tr("Bạn đã đạt giới hạn liên kết hiện tại.", "You reached the current link limit.")
    };
    const friendly = error =>
      messages[error?.message] || error?.message || tr("Có lỗi xảy ra.", "Something went wrong.");
    const publicUrl = slug => location.origin + "/share/url/" + encodeURIComponent(slug);

    const heading = document.createElement("div");
    heading.className = "d-flex align-items-center justify-content-between flex-wrap gap-3 mb-5";
    const title = document.createElement("h2");
    title.className = "mb-0";
    title.textContent = tr("Rút gọn link", "URL shortener");
    heading.append(title);

    const notice = document.createElement("div");
    notice.className = "alert d-none mb-5";
    const editor = document.createElement("div");
    editor.className = "card mb-6";
    const list = document.createElement("div");
    list.className = "row g-4";
    host.replaceChildren(heading, notice, editor, list);

    const show = (message, danger = false) => {
      return App.toast(message, danger);
    };

    function copy(value) {
      if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
      const input = document.createElement("textarea");
      input.value = value;
      document.body.append(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }

    function renderEditor(link = null) {
      App.editors.close(editor);
      editor.replaceChildren();
      const body = document.createElement("div");
      body.className = "card-body";
      const form = document.createElement("form");
      form.innerHTML = `
        <div class="row g-4">
          <div class="col-12">
            <label class="form-label fw-semibold">${tr("Link cần rút gọn", "Destination URL")}</label>
            <input type="url" class="form-control" data-target maxlength="2000" placeholder="https://example.com/..." required>
          </div>
          <div class="col-md-6">
            <label class="form-label fw-semibold">${tr("Tên hiển thị", "Label")}</label>
            <input class="form-control form-control-sm" data-title maxlength="120">
          </div>
          <div class="col-md-6">
            <label class="form-label fw-semibold">Custom link</label>
            <div class="input-group input-group-sm">
              <span class="input-group-text">/share/url/</span>
              <input class="form-control" data-slug maxlength="64" required>
            </div>
          </div>
          <div class="col-md-8">
            <label class="form-label fw-semibold">${tr("Mật khẩu link", "Link password")}</label>
            <input type="password" class="form-control form-control-sm" data-password minlength="4" maxlength="128"
              autocomplete="new-password">
            <div class="form-text" data-password-help></div>
          </div>
          <div class="col-md-4 d-none" data-remove-wrap>
            <label class="form-check form-check-custom form-check-solid mt-md-9">
              <input type="checkbox" class="form-check-input" data-remove-password>
              <span class="form-check-label">${tr("Bỏ mật khẩu", "Remove password")}</span>
            </label>
          </div>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-5">
          <button type="submit" class="btn btn-sm btn-primary" data-save></button>
          <button type="button" class="btn btn-sm btn-light" data-cancel>${tr("Làm mới", "Reset")}</button>
        </div>`;

      const target = form.querySelector("[data-target]");
      const label = form.querySelector("[data-title]");
      const slug = form.querySelector("[data-slug]");
      const password = form.querySelector("[data-password]");
      const removePassword = form.querySelector("[data-remove-password]");
      const removeWrap = form.querySelector("[data-remove-wrap]");
      const save = form.querySelector("[data-save]");
      form.querySelector("[data-password-help]").textContent = link?.passwordProtected
        ? tr("Để trống để giữ mật khẩu hiện tại.", "Leave blank to keep the current password.")
        : tr("Không bắt buộc, tối thiểu 4 ký tự.", "Optional, minimum 4 characters.");
      save.textContent = link ? tr("Cập nhật", "Update") : tr("Tạo link ngắn", "Create short link");

      if (link) {
        target.value = link.targetUrl;
        label.value = link.title || "";
        slug.value = link.slug;
        removeWrap.classList.toggle("d-none", !link.passwordProtected);
      }
      removePassword.addEventListener("change", () => {
        password.disabled = removePassword.checked;
        if (removePassword.checked) password.value = "";
      });
      form.querySelector("[data-cancel]").addEventListener("click", () => renderEditor());
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          let passwordMode = "keep";
          if (removePassword.checked) passwordMode = "remove";
          else if (password.value) passwordMode = "set";
          await call({
            action: "save",
            id: link?.id,
            targetUrl: target.value.trim(),
            title: label.value.trim(),
            slug: slug.value.trim().toLowerCase(),
            passwordMode,
            password: password.value
          });
          show(tr("Đã lưu link rút gọn.", "Short link saved."));
          renderEditor();
          await refresh();
        } catch (error) {
          show(friendly(error), true);
        } finally {
          save.disabled = false;
        }
      });
      body.append(form);
      editor.append(body);
      if (link) App.editors.open(editor, { title: App.t("admin.edit"), onClose: () => renderEditor() });
    }

    async function remove(link) {
      if (!(await App.confirm(tr("Xóa link rút gọn này?", "Delete this short link?")))) return;
      try {
        await call({ action: "delete", id: link.id });
        show(tr("Đã xóa link.", "Link deleted."));
        await refresh();
      } catch (error) {
        show(friendly(error), true);
      }
    }

    async function refresh() {
      try {
        const data = await call({ action: "list" });
        title.textContent = data.heading || tr("Rút gọn link", "URL shortener");
        list.replaceChildren();
        if (!data.links.length) {
          const empty = document.createElement("div");
          empty.className = "col-12";
          empty.innerHTML = '<div class="card card-body text-muted text-center py-8"></div>';
          empty.firstElementChild.textContent = tr("Chưa có link rút gọn.", "No short links yet.");
          list.append(empty);
          return;
        }
        for (const link of data.links) {
          const col = document.createElement("div");
          col.className = "col-12 col-lg-6";
          const card = document.createElement("div");
          card.className = "card h-100";
          const body = document.createElement("div");
          body.className = "card-body d-flex flex-column";
          const h = document.createElement("h3");
          h.className = "fs-5";
          h.textContent = link.title || link.slug;
          const short = document.createElement("div");
          short.className = "fw-semibold text-primary text-break mb-2";
          short.textContent = publicUrl(link.slug);
          const destination = document.createElement("div");
          destination.className = "text-muted fs-7 text-break mb-4";
          destination.textContent = link.targetUrl;
          const badges = document.createElement("div");
          badges.className = "mb-4";
          if (link.passwordProtected) {
            const badge = document.createElement("span");
            badge.className = "badge badge-light-warning";
            badge.textContent = tr("Có mật khẩu", "Password protected");
            badges.append(badge);
          }
          const actions = document.createElement("div");
          actions.className = "d-flex flex-wrap gap-2 mt-auto";
          for (const [labelText, style, handler] of [
            [
              tr("Sao chép", "Copy"),
              "light-primary",
              async () => {
                await copy(publicUrl(link.slug));
                show(tr("Đã sao chép link.", "Link copied."));
              }
            ],
            [tr("Mở", "Open"), "light", () => window.open(publicUrl(link.slug), "_blank", "noopener")],
            [tr("Sửa", "Edit"), "light-primary", () => renderEditor(link)],
            [tr("Xóa", "Delete"), "light-danger", () => remove(link)]
          ]) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-sm btn-" + style;
            button.textContent = labelText;
            button.addEventListener("click", handler);
            actions.append(button);
          }
          body.append(h, short, destination, badges, actions);
          card.append(body);
          col.append(card);
          list.append(col);
        }
      } catch (error) {
        show(friendly(error), true);
      }
    }

    renderEditor();
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
