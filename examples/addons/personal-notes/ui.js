/** Personal Notes v2.1 UI: multi-note editor, 10 images and custom public read-only links. */
(() => {
  const MAX_RAW_IMAGE = 10 * 1024 * 1024;
  const MAX_IMAGE_CHARS = 80 * 1024;
  const MAX_IMAGES = 10;

  function init() {
    const root = document.querySelector('[data-addon-page="personal-notes"]');
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const host = root.querySelector("[data-addon-mount]");
    const vi = root.dataset.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const call = async body => {
      const data = (await App.request("/api/addons/personal-notes/run", { method: "POST", body })).data;
      if (data?.error) throw new Error(data.error);
      return data;
    };

    const messages = {
      INVALID_NOTE: tr("Ghi chú không hợp lệ.", "Invalid note."),
      NOTE_NOT_FOUND: tr("Không tìm thấy ghi chú.", "Note not found."),
      INVALID_TITLE: tr("Tiêu đề là bắt buộc và tối đa 120 ký tự.", "Title is required and limited to 120 characters."),
      INVALID_TEXT: tr("Nội dung ghi chú tối đa 10.000 ký tự.", "Note text is limited to 10,000 characters."),
      INVALID_PASSWORD: tr("Mật khẩu phải từ 4 đến 128 ký tự.", "Password must be 4 to 128 characters."),
      PASSWORD_REQUIRED: tr("Ghi chú này cần mật khẩu.", "This note requires a password."),
      PASSWORD_INVALID: tr("Mật khẩu ghi chú không đúng.", "Incorrect note password."),
      INVALID_IMAGE: tr("Ảnh không hợp lệ hoặc quá lớn.", "Invalid or oversized image."),
      IMAGE_LIMIT: tr("Mỗi ghi chú tối đa 10 ảnh.", "Each note can contain up to 10 images."),
      NOTE_LIMIT: tr("Bạn đã đạt giới hạn 40 ghi chú.", "You reached the 40-note limit."),
      INVALID_SHARE_SLUG: tr(
        "Tên liên kết chỉ dùng chữ thường, số, dấu gạch ngang và dài 3–64 ký tự.",
        "Custom link must use lowercase letters, numbers and hyphens, 3–64 characters."
      ),
      SHARE_SLUG_TAKEN: tr("Tên liên kết này đã có người sử dụng.", "This custom link is already in use."),
      SHARE_TOO_LARGE: tr("Ghi chú quá lớn để chia sẻ công khai.", "This note is too large to share publicly."),
      UNSUPPORTED_ACTION: tr("Thao tác không được hỗ trợ.", "Unsupported action.")
    };

    const friendly = error =>
      messages[String(error?.message || "")] || error?.message || tr("Có lỗi xảy ra.", "Something went wrong.");

    const heading = document.createElement("div");
    heading.className = "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5";
    const headingTitle = document.createElement("h2");
    headingTitle.className = "mb-0";
    headingTitle.textContent = tr("Ghi chú của tôi", "My notes");
    const createButton = document.createElement("button");
    createButton.type = "button";
    createButton.className = "btn btn-sm btn-primary";
    createButton.innerHTML = '<i class="ki-duotone ki-plus fs-3"></i>' + tr("Thêm ghi chú", "Add note");
    heading.append(headingTitle, createButton);

    const notice = document.createElement("div");
    notice.className = "alert d-none mb-5";
    notice.setAttribute("role", "status");
    const list = document.createElement("div");
    list.className = "row g-4";
    const editorHost = document.createElement("div");
    editorHost.className = "mt-5";
    host.replaceChildren(heading, notice, list, editorHost);

    function showNotice(message, danger = false) {
      notice.className = "alert " + (danger ? "alert-danger" : "alert-success") + " mb-5";
      notice.textContent = message;
    }

    function clearNotice() {
      notice.className = "alert d-none mb-5";
      notice.textContent = "";
    }

    function button(label, className, handler) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = className;
      item.textContent = label;
      item.addEventListener("click", handler);
      return item;
    }

    function formatTime(value) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(vi ? "vi-VN" : "en-US");
    }

    function slugify(value) {
      return String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "d")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);
    }

    function publicUrl(slug) {
      return location.origin + "/share/personal-notes/" + encodeURIComponent(slug);
    }

    async function copyText(value) {
      if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
      const temp = document.createElement("textarea");
      temp.value = value;
      temp.style.position = "fixed";
      temp.style.opacity = "0";
      document.body.append(temp);
      temp.select();
      document.execCommand("copy");
      temp.remove();
    }

    async function sharePublicUrl(title, slug) {
      const url = publicUrl(slug);
      if (navigator.share) {
        await navigator.share({ title, url });
        return;
      }
      await copyText(url);
      showNotice(tr("Đã sao chép liên kết chia sẻ.", "Share link copied."));
    }

    function askPassword(title) {
      return new Promise(resolve => {
        const modalElement = document.createElement("div");
        modalElement.className = "modal fade";
        modalElement.tabIndex = -1;
        modalElement.innerHTML = `
          <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
              <div class="modal-header">
                <h3 class="modal-title"></h3>
                <button type="button" class="btn btn-icon btn-sm btn-active-light-primary" data-bs-dismiss="modal" aria-label="Close">
                  <i class="ki-duotone ki-cross fs-2"></i>
                </button>
              </div>
              <form>
                <div class="modal-body">
                  <label class="form-label fw-semibold"></label>
                  <input type="password" class="form-control" minlength="4" maxlength="128" autocomplete="current-password" required>
                </div>
                <div class="modal-footer">
                  <button type="button" class="btn btn-sm btn-light" data-bs-dismiss="modal"></button>
                  <button type="submit" class="btn btn-sm btn-primary"></button>
                </div>
              </form>
            </div>
          </div>`;
        modalElement.querySelector(".modal-title").textContent = title;
        modalElement.querySelector(".form-label").textContent = tr("Mật khẩu ghi chú", "Note password");
        const buttons = modalElement.querySelectorAll(".modal-footer button");
        buttons[0].textContent = tr("Huỷ", "Cancel");
        buttons[1].textContent = tr("Mở khóa", "Unlock");
        document.body.append(modalElement);

        const modal = new bootstrap.Modal(modalElement);
        let submitted = false;
        modalElement.querySelector("form").addEventListener("submit", event => {
          event.preventDefault();
          const value = modalElement.querySelector("input").value;
          if (value.length < 4) return;
          submitted = true;
          resolve(value);
          modal.hide();
        });
        modalElement.addEventListener(
          "hidden.bs.modal",
          () => {
            if (!submitted) resolve(null);
            modal.dispose();
            modalElement.remove();
          },
          { once: true }
        );
        modalElement.addEventListener("shown.bs.modal", () => modalElement.querySelector("input").focus(), { once: true });
        modal.show();
      });
    }

    async function openShareDialog(note, currentPassword) {
      const modalElement = document.createElement("div");
      modalElement.className = "modal fade";
      modalElement.tabIndex = -1;
      modalElement.innerHTML = `
        <div class="modal-dialog modal-dialog-centered">
          <div class="modal-content">
            <div class="modal-header">
              <h3 class="modal-title"></h3>
              <button type="button" class="btn btn-icon btn-sm btn-active-light-primary" data-bs-dismiss="modal" aria-label="Close">
                <i class="ki-duotone ki-cross fs-2"></i>
              </button>
            </div>
            <form>
              <div class="modal-body">
                <div class="alert alert-warning py-3"></div>
                <label class="form-label fw-semibold"></label>
                <div class="input-group input-group-sm mb-3">
                  <span class="input-group-text">/share/personal-notes/</span>
                  <input class="form-control" data-slug maxlength="64" autocomplete="off" required>
                </div>
                <div class="form-text mb-4" data-preview></div>
                <div class="alert d-none py-3" data-status role="status"></div>
              </div>
              <div class="modal-footer d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-sm btn-light" data-bs-dismiss="modal" data-close></button>
                <button type="button" class="btn btn-sm btn-light-danger d-none" data-disable></button>
                <button type="button" class="btn btn-sm btn-light-primary d-none" data-send></button>
                <button type="submit" class="btn btn-sm btn-primary" data-save></button>
              </div>
            </form>
          </div>
        </div>`;

      modalElement.querySelector(".modal-title").textContent = tr("Chia sẻ bằng liên kết", "Share with a link");
      modalElement.querySelector(".alert-warning").textContent = tr(
        "Bất kỳ ai có liên kết đều có thể xem ghi chú và ảnh mà không cần đăng nhập, nhưng không thể chỉnh sửa. Hãy lưu thay đổi trước khi cập nhật liên kết.",
        "Anyone with the link can view the note and images without signing in, but cannot edit them. Save changes before updating the link."
      );
      modalElement.querySelector(".form-label").textContent = tr("Tùy chỉnh liên kết", "Custom link");
      modalElement.querySelector("[data-close]").textContent = tr("Đóng", "Close");
      modalElement.querySelector("[data-disable]").textContent = tr("Tắt chia sẻ", "Disable sharing");
      modalElement.querySelector("[data-send]").textContent = tr("Gửi liên kết", "Send link");
      modalElement.querySelector("[data-save]").textContent = note.shareSlug
        ? tr("Cập nhật liên kết", "Update link")
        : tr("Bật chia sẻ", "Enable sharing");

      const slugInput = modalElement.querySelector("[data-slug]");
      const preview = modalElement.querySelector("[data-preview]");
      const status = modalElement.querySelector("[data-status]");
      const disableButton = modalElement.querySelector("[data-disable]");
      const sendButton = modalElement.querySelector("[data-send]");
      let activeSlug = note.shareSlug || "";
      const generatedSlug = slugify(note.title);
      slugInput.value = activeSlug || (generatedSlug.length >= 3 ? generatedSlug : "note-" + note.id.slice(0, 8));
      document.body.append(modalElement);

      const modal = new bootstrap.Modal(modalElement);
      const sync = () => {
        const value = slugInput.value.trim().toLowerCase();
        preview.textContent = publicUrl(value || "...");
      };
      const syncActions = () => {
        const active = Boolean(activeSlug);
        disableButton.classList.toggle("d-none", !active);
        sendButton.classList.toggle("d-none", !active);
      };
      const setStatus = (message, danger = false) => {
        status.textContent = message;
        status.className = "alert " + (danger ? "alert-danger" : "alert-success") + " py-3";
      };
      sync();
      syncActions();
      slugInput.addEventListener("input", sync);

      modalElement.querySelector("form").addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = modalElement.querySelector("[data-save]");
        saveButton.disabled = true;
        try {
          const result = await call({
            action: "share",
            id: note.id,
            password: currentPassword,
            slug: slugInput.value.trim().toLowerCase()
          });
          activeSlug = result.slug;
          note.shareSlug = activeSlug;
          slugInput.value = activeSlug;
          sync();
          syncActions();
          saveButton.textContent = tr("Cập nhật liên kết", "Update link");
          setStatus(tr("Đã bật chia sẻ công khai.", "Public sharing is enabled."));
          await refresh();
        } catch (error) {
          setStatus(friendly(error), true);
        } finally {
          saveButton.disabled = false;
        }
      });

      disableButton.addEventListener("click", async () => {
        disableButton.disabled = true;
        try {
          await call({ action: "unshare", id: note.id, password: currentPassword });
          activeSlug = "";
          note.shareSlug = "";
          syncActions();
          setStatus(tr("Đã tắt liên kết chia sẻ.", "Public sharing is disabled."));
          await refresh();
        } catch (error) {
          setStatus(friendly(error), true);
        } finally {
          disableButton.disabled = false;
        }
      });

      sendButton.addEventListener("click", async () => {
        try {
          await sharePublicUrl(note.title, activeSlug);
        } catch (error) {
          if (error?.name !== "AbortError") setStatus(friendly(error), true);
        }
      });

      modalElement.addEventListener(
        "hidden.bs.modal",
        () => {
          modal.dispose();
          modalElement.remove();
        },
        { once: true }
      );
      modal.show();
    }

    async function loadImage(file) {
      if (!file || !file.type.startsWith("image/")) throw new Error(tr("Hãy chọn file ảnh.", "Choose an image file."));
      if (file.size > MAX_RAW_IMAGE) throw new Error(tr("Mỗi ảnh gốc tối đa 10 MB.", "Each source image is limited to 10 MB."));

      const url = URL.createObjectURL(file);
      try {
        const source = await new Promise((resolve, reject) => {
          const element = new Image();
          element.onload = () => resolve(element);
          element.onerror = () => reject(new Error(tr("Không đọc được ảnh.", "Unable to read image.")));
          element.src = url;
        });

        let width = source.naturalWidth;
        let height = source.naturalHeight;
        const maxDimension = 900;
        if (Math.max(width, height) > maxDimension) {
          const ratio = maxDimension / Math.max(width, height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        for (let scale = 1; scale >= 0.45; scale -= 0.12) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.82, 0.7, 0.58, 0.46]) {
            const data = canvas.toDataURL("image/jpeg", quality);
            if (data.length <= MAX_IMAGE_CHARS) return data;
          }
        }
      } finally {
        URL.revokeObjectURL(url);
      }
      throw new Error(tr("Ảnh quá lớn để lưu. Hãy chọn ảnh khác.", "Image is too large to store. Choose another image."));
    }

    async function removeNote(meta, knownPassword = "") {
      let pass = knownPassword;
      if (meta.locked && !pass) {
        pass = await askPassword(meta.title);
        if (pass === null) return;
      }
      if (!window.confirm(tr(`Xóa ghi chú “${meta.title}”?`, `Delete note “${meta.title}”?`))) return;

      clearNotice();
      try {
        await call({ action: "delete", id: meta.id, password: pass });
        editorHost.replaceChildren();
        showNotice(tr("Đã xóa ghi chú.", "Note deleted."));
        await refresh();
      } catch (error) {
        showNotice(friendly(error), true);
      }
    }

    function renderEditor(note = null, currentPassword = "") {
      clearNotice();
      editorHost.replaceChildren();

      let imageData = Array.isArray(note?.images) ? [...note.images] : [];
      const card = document.createElement("div");
      card.className = "card border border-gray-200";
      const header = document.createElement("div");
      header.className = "card-header";
      const cardTitle = document.createElement("h3");
      cardTitle.className = "card-title";
      cardTitle.textContent = note ? tr("Chỉnh sửa ghi chú", "Edit note") : tr("Ghi chú mới", "New note");
      header.append(cardTitle);

      const body = document.createElement("div");
      body.className = "card-body";
      const form = document.createElement("form");
      const grid = document.createElement("div");
      grid.className = "row g-5";

      const titleCol = document.createElement("div");
      titleCol.className = "col-12";
      const titleLabel = document.createElement("label");
      titleLabel.className = "form-label fw-semibold";
      titleLabel.textContent = tr("Tiêu đề", "Title");
      const titleInput = document.createElement("input");
      titleInput.className = "form-control";
      titleInput.maxLength = 120;
      titleInput.required = true;
      titleInput.value = note?.title || "";
      titleCol.append(titleLabel, titleInput);

      const textCol = document.createElement("div");
      textCol.className = "col-12";
      const textLabel = document.createElement("label");
      textLabel.className = "form-label fw-semibold";
      textLabel.textContent = tr("Nội dung", "Content");
      const textInput = document.createElement("textarea");
      textInput.className = "form-control";
      textInput.rows = 8;
      textInput.maxLength = 10000;
      textInput.value = note?.text || "";
      textCol.append(textLabel, textInput);

      const imageCol = document.createElement("div");
      imageCol.className = "col-12";
      const imageLabel = document.createElement("label");
      imageLabel.className = "form-label fw-semibold";
      imageLabel.textContent = tr("Ảnh đính kèm", "Attached images");
      const imageInput = document.createElement("input");
      imageInput.type = "file";
      imageInput.multiple = true;
      imageInput.accept = "image/jpeg,image/png,image/webp";
      imageInput.className = "form-control form-control-sm";
      const imageHint = document.createElement("div");
      imageHint.className = "form-text";
      const imageGrid = document.createElement("div");
      imageGrid.className = "row g-3 mt-2";
      imageCol.append(imageLabel, imageInput, imageHint, imageGrid);

      function renderImages() {
        imageGrid.replaceChildren();
        imageHint.textContent = tr(
          `${imageData.length}/10 ảnh · JPEG/PNG/WebP · tối đa 10 MB/ảnh · tự nén trước khi lưu.`,
          `${imageData.length}/10 images · JPEG/PNG/WebP · up to 10 MB each · compressed before saving.`
        );
        imageData.forEach((src, index) => {
          const col = document.createElement("div");
          col.className = "col-6 col-md-4 col-xl-3";
          const wrap = document.createElement("div");
          wrap.className = "border rounded p-2 h-100";
          const img = document.createElement("img");
          img.src = src;
          img.alt = tr("Ảnh ghi chú", "Note image") + " " + (index + 1);
          img.className = "img-fluid rounded w-100";
          img.style.height = "120px";
          img.style.objectFit = "cover";
          const remove = button(tr("Xóa", "Remove"), "btn btn-sm btn-light-danger w-100 mt-2", () => {
            imageData.splice(index, 1);
            renderImages();
          });
          wrap.append(img, remove);
          col.append(wrap);
          imageGrid.append(col);
        });
      }
      renderImages();

      imageInput.addEventListener("change", async () => {
        const files = Array.from(imageInput.files || []);
        imageInput.value = "";
        if (!files.length) return;
        if (imageData.length + files.length > MAX_IMAGES) {
          showNotice(messages.IMAGE_LIMIT, true);
          return;
        }

        imageInput.disabled = true;
        try {
          for (const file of files) {
            imageHint.textContent = tr("Đang xử lý ảnh...", "Processing images...");
            imageData.push(await loadImage(file));
            renderImages();
          }
        } catch (error) {
          showNotice(friendly(error), true);
        } finally {
          imageInput.disabled = false;
          renderImages();
        }
      });

      const passwordCol = document.createElement("div");
      passwordCol.className = "col-md-8";
      const passwordLabel = document.createElement("label");
      passwordLabel.className = "form-label fw-semibold";
      passwordLabel.textContent = note?.locked
        ? tr("Mật khẩu mới", "New password")
        : tr("Đặt mật khẩu", "Set password");
      const passwordInput = document.createElement("input");
      passwordInput.type = "password";
      passwordInput.className = "form-control";
      passwordInput.minLength = 4;
      passwordInput.maxLength = 128;
      passwordInput.autocomplete = "new-password";
      const passwordHint = document.createElement("div");
      passwordHint.className = "form-text";
      passwordHint.textContent = note?.locked
        ? tr("Để trống để giữ mật khẩu hiện tại.", "Leave blank to keep the current password.")
        : tr("Không bắt buộc, tối thiểu 4 ký tự.", "Optional, minimum 4 characters.");
      passwordCol.append(passwordLabel, passwordInput, passwordHint);

      const removePasswordCol = document.createElement("div");
      removePasswordCol.className = "col-md-4 " + (note?.locked ? "" : "d-none");
      const removePasswordWrap = document.createElement("label");
      removePasswordWrap.className = "form-check form-switch form-check-custom form-check-solid mt-md-9";
      const removePassword = document.createElement("input");
      removePassword.type = "checkbox";
      removePassword.className = "form-check-input";
      const removePasswordText = document.createElement("span");
      removePasswordText.className = "form-check-label fw-semibold";
      removePasswordText.textContent = tr("Bỏ mật khẩu", "Remove password");
      removePasswordWrap.append(removePassword, removePasswordText);
      removePasswordCol.append(removePasswordWrap);
      removePassword.addEventListener("change", () => {
        passwordInput.disabled = removePassword.checked;
        if (removePassword.checked) passwordInput.value = "";
      });

      grid.append(titleCol, textCol, imageCol, passwordCol, removePasswordCol);
      form.append(grid);

      const actions = document.createElement("div");
      actions.className = "d-flex flex-wrap gap-3 mt-6";
      const saveButton = document.createElement("button");
      saveButton.type = "submit";
      saveButton.className = "btn btn-sm btn-primary";
      saveButton.textContent = tr("Lưu ghi chú", "Save note");
      const cancelButton = button(tr("Đóng", "Close"), "btn btn-sm btn-light", () => editorHost.replaceChildren());
      actions.append(saveButton, cancelButton);

      if (note) {
        actions.append(
          button(tr("Chia sẻ liên kết", "Share link"), "btn btn-sm btn-light-primary", () =>
            openShareDialog(note, currentPassword)
          ),
          button(tr("Xóa", "Delete"), "btn btn-sm btn-light-danger", () => removeNote(note, currentPassword))
        );
      }

      form.append(actions);
      body.append(form);
      card.append(header, body);
      editorHost.append(card);
      titleInput.focus();
      editorHost.scrollIntoView({ behavior: "smooth", block: "start" });

      form.addEventListener("submit", async event => {
        event.preventDefault();
        clearNotice();
        saveButton.disabled = true;
        try {
          let passwordMode = "keep";
          if (removePassword.checked) passwordMode = "remove";
          else if (passwordInput.value) passwordMode = "set";

          await call({
            action: "save",
            id: note?.id || undefined,
            title: titleInput.value.trim(),
            text: textInput.value,
            images: imageData,
            currentPassword,
            passwordMode,
            newPassword: passwordInput.value
          });
          editorHost.replaceChildren();
          showNotice(tr("Đã lưu ghi chú.", "Note saved."));
          await refresh();
        } catch (error) {
          showNotice(friendly(error), true);
        } finally {
          saveButton.disabled = false;
        }
      });
    }

    async function openNote(meta) {
      clearNotice();
      let pass = "";
      if (meta.locked) {
        pass = await askPassword(meta.title);
        if (pass === null) return;
      }
      try {
        const note = await call({ action: "get", id: meta.id, password: pass });
        renderEditor(note, pass);
      } catch (error) {
        showNotice(friendly(error), true);
      }
    }

    function renderList(notes) {
      list.replaceChildren();
      if (!notes.length) {
        const empty = document.createElement("div");
        empty.className = "col-12";
        const emptyCard = document.createElement("div");
        emptyCard.className = "card card-body text-center text-muted py-10";
        emptyCard.textContent = tr("Chưa có ghi chú. Hãy tạo ghi chú đầu tiên.", "No notes yet. Create your first note.");
        empty.append(emptyCard);
        list.append(empty);
        return;
      }

      for (const meta of notes) {
        const col = document.createElement("div");
        col.className = "col-12 col-md-6 col-xl-4";
        const card = document.createElement("article");
        card.className = "card h-100 border border-gray-200";
        const body = document.createElement("div");
        body.className = "card-body d-flex flex-column";
        const title = document.createElement("h3");
        title.className = "fs-5 mb-3 text-gray-900";
        title.textContent = meta.title;
        const badges = document.createElement("div");
        badges.className = "d-flex flex-wrap gap-2 mb-4";

        if (meta.locked) {
          const lock = document.createElement("span");
          lock.className = "badge badge-light-warning";
          lock.textContent = tr("Có mật khẩu", "Password protected");
          badges.append(lock);
        }
        if (meta.imageCount > 0) {
          const imageBadge = document.createElement("span");
          imageBadge.className = "badge badge-light-info";
          imageBadge.textContent = tr(meta.imageCount + " ảnh", meta.imageCount + " images");
          badges.append(imageBadge);
        }
        if (meta.shareSlug) {
          const shared = document.createElement("span");
          shared.className = "badge badge-light-success";
          shared.textContent = tr("Đang chia sẻ", "Shared");
          badges.append(shared);
        }

        const updated = document.createElement("div");
        updated.className = "text-muted fs-8 mb-4";
        updated.textContent = tr("Cập nhật", "Updated") + ": " + formatTime(meta.updatedAt);
        const actions = document.createElement("div");
        actions.className = "d-flex flex-wrap gap-2 mt-auto";
        actions.append(
          button(tr("Mở", "Open"), "btn btn-sm btn-primary", () => openNote(meta)),
          button(tr("Xóa", "Delete"), "btn btn-sm btn-light-danger", () => removeNote(meta))
        );
        if (meta.shareSlug) {
          actions.append(
            button(tr("Gửi link", "Send link"), "btn btn-sm btn-light-primary", async () => {
              try {
                await sharePublicUrl(meta.title, meta.shareSlug);
              } catch (error) {
                if (error?.name !== "AbortError") showNotice(friendly(error), true);
              }
            })
          );
        }

        body.append(title, badges, updated, actions);
        card.append(body);
        col.append(card);
        list.append(col);
      }
    }

    async function refresh() {
      try {
        const data = await call({ action: "list" });
        headingTitle.textContent = data.heading || tr("Ghi chú của tôi", "My notes");
        renderList(data.notes || []);
      } catch (error) {
        showNotice(friendly(error), true);
      }
    }

    createButton.addEventListener("click", () => renderEditor());
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
