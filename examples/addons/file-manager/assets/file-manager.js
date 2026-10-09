/** Private file UI; server is authoritative for ownership, role, size and quotas. */
(() => {
  window.FileManager = async root => {
    const host = root.querySelector("[data-addon-mount]") || root;
    const vi = document.documentElement.lang !== "en";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, text = "", cls = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      el.className = cls;
      return el;
    };
    const api = "/api/addons/file-manager/files";
    const request = async (path = "", options = {}) => (await App.request(api + path, options)).data;
    const notice = node("div", "", "alert d-none");
    notice.setAttribute("role", "status");
    const show = (message, error = false, anchor = null) => {
      if (anchor) return App.actionNotice(anchor, message, error);
      return App.toast(message, error);
    };
    let current = "",
      page = 1,
      busy = false,
      generation = 0;
    const button = (label, action, style = "light-primary") => {
      const b = node("button", label, "btn btn-sm btn-" + style);
      b.type = "button";
      b.onclick = async () => {
        if (busy) return;
        busy = true;
        b.disabled = true;
        try {
          await action();
        } catch (e) {
          show(e.message, true, b);
        } finally {
          busy = false;
          b.disabled = false;
        }
      };
      return b;
    };
    let shareModalElement = null;
    let shareModal = null;
    let shareCurrent = null;
    let shareExisting = null;

    const normalizeSlug = value =>
      String(value || "")
        .trim()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[đĐ]/g, "d")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/-{2,}/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64)
        .replace(/^-+|-+$/g, "");

    const copyText = async value => {
      if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
      const textarea = document.createElement("textarea");
      textarea.value = value;
      document.body.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    };

    function ensureShareModal() {
      if (shareModalElement) return;
      shareModalElement = document.createElement("div");
      shareModalElement.className = "modal fade";
      shareModalElement.tabIndex = -1;
      shareModalElement.innerHTML =
        '<div class="modal-dialog modal-dialog-centered"><div class="modal-content">' +
        '<div class="modal-header"><h3 class="modal-title">' +
        t("Chia sẻ file / thư mục", "Share file / folder") +
        '</h3><button type="button" class="btn btn-sm btn-icon btn-active-light-primary" data-bs-dismiss="modal" aria-label="Close">✕</button></div>' +
        '<div class="modal-body"><div class="alert alert-danger d-none" data-share-error></div>' +
        '<div class="mb-5"><label class="form-label fw-semibold">' +
        t("Custom URL", "Custom URL") +
        '</label><div class="input-group input-group-sm"><span class="input-group-text">/share/files/</span><input class="form-control" maxlength="64" data-share-slug></div>' +
        '<div class="form-text">' +
        t(
          "Có thể nhập chữ có dấu hoặc khoảng trắng, hệ thống sẽ tự chuẩn hóa.",
          "Accented text and spaces are normalized automatically."
        ) +
        "</div></div>" +
        '<label class="form-check form-switch form-check-custom form-check-solid mb-4"><input type="checkbox" class="form-check-input" data-share-protected><span class="form-check-label fw-semibold">' +
        t("Đặt mật khẩu", "Protect with password") +
        "</span></label>" +
        '<div class="mb-5 d-none" data-share-password-wrap><label class="form-label fw-semibold">' +
        t("Mật khẩu", "Password") +
        '</label><input type="password" minlength="4" maxlength="128" class="form-control form-control-sm" autocomplete="new-password" data-share-password><div class="form-text" data-share-password-help></div></div>' +
        '<div class="mb-5"><label class="form-label fw-semibold">' +
        t("Hết hạn (để trống nếu không giới hạn)", "Expires (blank for no limit)") +
        '</label><input type="datetime-local" class="form-control form-control-sm" data-share-expiry></div>' +
        '<div class="border rounded p-3 d-none" data-share-link-wrap><div class="text-muted fs-8 mb-1">' +
        t("Liên kết chia sẻ", "Share link") +
        '</div><div class="fw-semibold text-primary text-break" data-share-link></div></div><div class="alert d-none mt-4 mb-0" data-share-status role="status"></div></div>' +
        '<div class="modal-footer d-flex justify-content-between"><div class="dropdown"><button type="button" class="btn btn-sm btn-light-primary dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false">' +
        t("Thao tác khác", "More actions") +
        '</button><div class="dropdown-menu shadow-sm"><button type="button" class="dropdown-item d-none" data-share-copy>' +
        t("Sao chép link", "Copy link") +
        '</button><div class="dropdown-divider"></div><button type="button" class="dropdown-item text-danger d-none" data-share-remove>' +
        t("Tắt chia sẻ", "Disable share") +
        '</button></div></div><button type="button" class="btn btn-sm btn-primary" data-share-save>' +
        t("Lưu chia sẻ", "Save share") +
        "</button></div></div></div>";
      document.body.append(shareModalElement);

      const protectedInput = shareModalElement.querySelector("[data-share-protected]");
      const passwordWrap = shareModalElement.querySelector("[data-share-password-wrap]");
      const passwordInput = shareModalElement.querySelector("[data-share-password]");
      const passwordHelp = shareModalElement.querySelector("[data-share-password-help]");
      const error = shareModalElement.querySelector("[data-share-error]");
      const status = shareModalElement.querySelector("[data-share-status]");
      const linkWrap = shareModalElement.querySelector("[data-share-link-wrap]");
      const linkNode = shareModalElement.querySelector("[data-share-link]");
      const copy = shareModalElement.querySelector("[data-share-copy]");
      const remove = shareModalElement.querySelector("[data-share-remove]");
      const save = shareModalElement.querySelector("[data-share-save]");

      const renderProtection = () => {
        passwordWrap.classList.toggle("d-none", !protectedInput.checked);
        passwordHelp.textContent =
          protectedInput.checked && shareExisting?.protected
            ? t(
                "Để trống để giữ mật khẩu hiện tại; nhập mật khẩu mới để thay đổi.",
                "Leave blank to keep the current password, or enter a new one."
              )
            : t("Mật khẩu từ 4 đến 128 ký tự.", "Password must be 4 to 128 characters.");
      };
      protectedInput.addEventListener("change", renderProtection);

      copy.addEventListener("click", async () => {
        const value = linkNode.textContent;
        if (!value) return;
        await copyText(value);
        const old = copy.textContent;
        copy.textContent = t("Đã sao chép", "Copied");
        setTimeout(() => (copy.textContent = old), 1200);
      });

      save.addEventListener("click", async () => {
        if (!shareCurrent) return;
        error.classList.add("d-none");
        save.disabled = true;
        try {
          const password = passwordInput.value;
          let passwordMode = "remove";
          if (protectedInput.checked) {
            if (password) passwordMode = "set";
            else if (shareExisting?.protected) passwordMode = "keep";
            else throw new Error(t("Hãy nhập mật khẩu ít nhất 4 ký tự.", "Enter a password of at least 4 characters."));
          }
          const result = await request("/" + shareCurrent._id + "/share", {
            method: "POST",
            body: {
              slug: shareModalElement.querySelector("[data-share-slug]").value,
              passwordMode,
              password,
              expiresAt: shareModalElement.querySelector("[data-share-expiry]").value
                ? new Date(shareModalElement.querySelector("[data-share-expiry]").value).toISOString()
                : null
            }
          });
          shareExisting = result;
          passwordInput.value = "";
          protectedInput.checked = result.protected === true;
          renderProtection();
          linkNode.textContent = location.origin + result.url;
          linkWrap.classList.remove("d-none");
          copy.classList.remove("d-none");
          remove.classList.remove("d-none");
          App.toast(t("Đã tạo liên kết chia sẻ.", "Share link saved."));
        } catch (e) {
          App.toast(e.message, true);
        } finally {
          save.disabled = false;
        }
      });

      remove.addEventListener("click", async () => {
        if (!shareCurrent || !shareExisting) return;
        if (!(await App.confirm(t("Tắt liên kết chia sẻ này?", "Disable this share link?")))) return;
        remove.disabled = true;
        try {
          await request("/" + shareCurrent._id + "/share", { method: "DELETE" });
          shareExisting = null;
          linkNode.textContent = "";
          linkWrap.classList.add("d-none");
          copy.classList.add("d-none");
          remove.classList.add("d-none");
          protectedInput.checked = false;
          passwordInput.value = "";
          renderProtection();
          App.toast(t("Đã tắt chia sẻ.", "Share disabled."));
        } catch (e) {
          App.toast(e.message, true);
        } finally {
          remove.disabled = false;
        }
      });

      shareModalElement.addEventListener("hidden.bs.modal", () => {
        shareCurrent = null;
        shareExisting = null;
        passwordInput.value = "";
      });

      shareModal =
        window.bootstrap?.Modal?.getOrCreateInstance?.(shareModalElement) ||
        new window.bootstrap.Modal(shareModalElement);
      shareModalElement._renderProtection = renderProtection;
    }

    async function openShare(item) {
      ensureShareModal();
      shareCurrent = item;
      shareExisting = await request("/" + item._id + "/share");
      const slugInput = shareModalElement.querySelector("[data-share-slug]");
      const protectedInput = shareModalElement.querySelector("[data-share-protected]");
      const passwordInput = shareModalElement.querySelector("[data-share-password]");
      const linkWrap = shareModalElement.querySelector("[data-share-link-wrap]");
      const linkNode = shareModalElement.querySelector("[data-share-link]");
      const copy = shareModalElement.querySelector("[data-share-copy]");
      const remove = shareModalElement.querySelector("[data-share-remove]");
      const error = shareModalElement.querySelector("[data-share-error]");
      const status = shareModalElement.querySelector("[data-share-status]");

      error.classList.add("d-none");
      status.classList.add("d-none");
      passwordInput.value = "";
      const suggestedSlug = normalizeSlug(item.name);
      slugInput.value = shareExisting?.slug || (suggestedSlug.length >= 3 ? suggestedSlug : "shared-file");
      protectedInput.checked = shareExisting?.protected === true;
      const expiration = shareExisting?.expiresAt ? new Date(shareExisting.expiresAt) : null;
      shareModalElement.querySelector("[data-share-expiry]").value = expiration
        ? new Date(expiration.getTime() - expiration.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
        : "";
      if (shareExisting) {
        linkNode.textContent = location.origin + shareExisting.url;
        linkWrap.classList.remove("d-none");
        copy.classList.remove("d-none");
        remove.classList.remove("d-none");
      } else {
        linkNode.textContent = "";
        linkWrap.classList.add("d-none");
        copy.classList.add("d-none");
        remove.classList.add("d-none");
      }
      shareModalElement._renderProtection();
      shareModal.show();
    }

    const quota = node("p", "", "text-gray-700");
    const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-4");
    const input = node("input", "", "form-control form-control-sm");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("aria-label", t("Chọn file", "Choose files"));
    const upload = button(
      t("Tải lên", "Upload"),
      async () => {
        const selection = [...input.files];
        if (!selection.length) throw Error(t("Hãy chọn file.", "Choose a file."));
        for (const file of selection) {
          if (!file.size || file.size > 10 * 1024 * 1024)
            throw Error(t("Mỗi file từ 1 byte đến 10 MiB.", "Each file must be 1 byte to 10 MiB."));
        }
        let uploaded = 0;
        try {
          for (const file of selection) {
            const csrf = decodeURIComponent(
              (document.cookie.split("; ").find(c => c.startsWith("csrf_token=")) || "").slice(11)
            );
            const response = await fetch(api + "/upload", {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "content-type": "application/octet-stream",
                "x-csrf-token": csrf,
                "x-file-name": encodeURIComponent(file.name),
                "x-file-folder": encodeURIComponent(current)
              },
              body: file
            });
            const data = await response.json();
            if (!response.ok || data.status !== true)
              throw Error(data.message || t("Không tải lên được.", "Upload failed."));
            uploaded++;
            show(t("Đã tải lên ", "Uploaded ") + uploaded + "/" + selection.length, false, toolbar);
          }
          input.value = "";
        } finally {
          await refresh();
        }
      },
      "primary"
    );
    toolbar.append(
      upload,
      button(t("Tạo thư mục", "New folder"), async () => {
        const name = await App.prompt(t("Tên thư mục", "Folder name"));
        if (!name) return;
        await request("/folders", { method: "POST", body: { name, folder: current } });
        await refresh();
        show(t("Đã tạo thư mục.", "Folder created."), false, toolbar);
      }),
      button(t("Tải lại", "Refresh"), refresh)
    );
    const search = node("input", "", "form-control form-control-sm");
    search.type = "search";
    search.placeholder = t("Tìm trong thư mục", "Search this folder");
    search.setAttribute("aria-label", search.placeholder);
    const form = node("form", "", "d-flex gap-2 mb-4");
    const find = node("button", t("Tìm", "Search"), "btn btn-sm btn-light-primary");
    form.append(search, find);
    form.onsubmit = async e => {
      e.preventDefault();
      page = 1;
      try {
        await refresh();
      } catch (err) {
        show(err.message, true, form);
      }
    };
    const breadcrumbs = node("nav", "", "d-flex flex-wrap gap-2 mb-4");
    breadcrumbs.setAttribute("aria-label", t("Thư mục hiện tại", "Current folder"));
    const list = node("div"),
      pager = node("div", "", "d-flex gap-3 align-items-center mt-4");
    host.replaceChildren(
      node("h2", t("Upload / Quản lý file", "Upload / File manager")),
      notice,
      quota,
      node(
        "p",
        t(
          "File mặc định chỉ chủ tài khoản xem được; bạn có thể tạo link công khai có custom URL và mật khẩu cho từng file hoặc cả thư mục. 10 MiB/file · 100 MiB/tài khoản · tối đa 200 file và thư mục.",
          "Files are private by default; you can create a public custom URL with optional password for a file or an entire folder. 10 MiB/file · 100 MiB/account · up to 200 files and folders."
        ),
        "text-gray-700"
      ),
      input,
      toolbar,
      form,
      breadcrumbs,
      list,
      pager
    );
    const openFolder = async path => {
      current = path;
      page = 1;
      search.value = "";
      await refresh();
    };
    async function refresh() {
      const token = ++generation;
      const data = await request("?" + new URLSearchParams({ folder: current, page, q: search.value }));
      if (!host.isConnected || token !== generation) return;
      quota.textContent = `${(data.quota.bytes / 1048576).toFixed(2)} / 100 MiB · ${data.quota.count} / ${data.quota.maxItems}`;
      breadcrumbs.replaceChildren(button(t("Gốc", "Root"), () => openFolder("")));
      const segments = current ? current.split("/") : [];
      segments.forEach((part, i) =>
        breadcrumbs.append(button(part, () => openFolder(segments.slice(0, i + 1).join("/"))))
      );
      list.replaceChildren();
      if (!data.items.length)
        list.append(node("p", t("Không có file hoặc thư mục.", "No files or folders."), "text-muted"));
      for (const item of data.items) {
        const row = node("article", "", "border rounded p-4 mb-3");
        const heading = node("div", "", "d-flex align-items-center justify-content-between gap-3");
        const title =
          item.kind === "folder"
            ? button("📁 " + item.name, () => openFolder(current ? current + "/" + item.name : item.name))
            : node("strong", item.name, "text-break text-gray-900");
        let menu;
        const run = async (task, success = "") => {
          try {
            if ((await task()) === false) return;
            if (success) show(success, false, menu?.isConnected ? menu : list);
          } catch (error) {
            show(error.message, true, menu);
          }
        };
        const menuItems = [];
        if (item.kind === "file") {
          menuItems.push({
            label: t("Tải xuống", "Download"),
            href: api + "/" + item._id + "/download",
            download: item.name
          });
        }
        menuItems.push(
          {
            label: t("Chia sẻ", "Share"),
            action: () => run(() => openShare(item))
          },
          {
            label: t("Đổi tên", "Rename"),
            action: () =>
              run(
                async () => {
                  const name = await App.prompt(t("Tên mới", "New name"), item.name);
                  if (!name || name === item.name) return false;
                  await request("/" + item._id, { method: "PATCH", body: { name } });
                  await refresh();
                },
                t("Đã đổi tên.", "Renamed.")
              )
          },
          {
            label: t("Di chuyển", "Move"),
            action: () =>
              run(
                async () => {
                  const folder = await App.prompt(
                    t("Đường dẫn thư mục đã có (để trống về gốc)", "Existing folder path (empty for root)"),
                    current
                  );
                  if (folder === null || folder === current) return false;
                  await request("/" + item._id, { method: "PATCH", body: { folder } });
                  await refresh();
                },
                t("Đã di chuyển.", "Moved.")
              )
          },
          { divider: true },
          {
            label: t("Xóa", "Delete"),
            danger: true,
            action: () =>
              run(
                async () => {
                  if (!(await App.confirm(t("Xóa vĩnh viễn: ", "Permanently delete: ") + item.name + "?")))
                    return false;
                  await request("/" + item._id, { method: "DELETE" });
                  await refresh();
                },
                t("Đã xóa.", "Deleted.")
              )
          }
        );
        menu = App.actionMenu(menuItems, { label: t("Thao tác", "Actions") });
        heading.append(title, menu);
        row.append(
          heading,
          node(
            "p",
            (item.kind === "folder" ? t("Thư mục", "Folder") : (item.bytes / 1024).toFixed(1) + " KiB") +
              " · " +
              new Date(item.updatedAt).toLocaleString(),
            "text-muted fs-7 mb-0 mt-2"
          )
        );
        list.append(row);
      }
      const prev = button(t("Trước", "Previous"), async () => {
        page--;
        await refresh();
      });
      prev.disabled = page <= 1;
      const next = button(t("Sau", "Next"), async () => {
        page++;
        await refresh();
      });
      next.disabled = page * data.limit >= data.total;
      pager.replaceChildren(prev, node("span", `${page} / ${Math.max(1, Math.ceil(data.total / data.limit))}`), next);
    }
    try {
      await refresh();
    } catch (e) {
      show(e.message, true);
    }
  };
})();
