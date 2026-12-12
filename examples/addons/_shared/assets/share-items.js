/** Shared owner UI for Share Clipboard, Temporary File Share and Pastebin. */
(() => {
  function init(root, addon) {
    if (!root || root.dataset.shareItemsReady) return;
    root.dataset.shareItemsReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const api = root.dataset.apiBase || "/api/addons/" + addon;
    const publicPrefix =
      root.dataset.sharePrefix ||
      (addon === "share-clipboard"
        ? "/share/clipboard/"
        : addon === "temporary-file-share"
          ? "/share/temp-file/"
          : "/share/paste/");
    const node = (tag, value = "", classes = "") => {
      const el = document.createElement(tag);
      el.className = classes;
      el.textContent = value;
      return el;
    };
    const request = async (path = "", options = {}) => (await App.request(api + path, options)).data;
    const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || "";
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

    const heading = node("div", "", "mb-5");
    const titles = {
      "share-clipboard": [
        t("Share Clipboard", "Share Clipboard"),
        t(
          "Chia sẻ text hoặc file nhỏ bằng link tạm có mật khẩu và QR.",
          "Share text or a small file with an expiring password-protected link and QR."
        )
      ],
      "temporary-file-share": [
        t("Temporary File Share", "Temporary File Share"),
        t(
          "Chia sẻ file tạm với thời gian hết hạn và giới hạn lượt tải.",
          "Share temporary files with expiry and download limits."
        )
      ],
      pastebin: [
        t("Pastebin riêng", "Private Pastebin"),
        t(
          "Lưu code/text riêng hoặc chia sẻ bằng custom URL, mật khẩu và thời hạn.",
          "Save private code/text or share it with a custom URL, password and expiry."
        )
      ]
    };
    heading.append(node("h2", titles[addon][0], "mb-1"), node("div", titles[addon][1], "text-muted fs-7"));

    const editor = node("section", "", "card border mb-5");
    const body = node("div", "", "card-body");
    const form = document.createElement("form");
    const fields = node("div", "", "row g-4");
    const titleWrap = node("div", "", "col-12 col-md-6");
    const title = document.createElement("input");
    title.className = "form-control form-control-sm";
    title.maxLength = 160;
    title.placeholder = addon === "pastebin" ? t("Tên paste", "Paste title") : t("Tên hiển thị", "Display title");
    titleWrap.append(node("label", t("Tiêu đề", "Title"), "form-label fw-semibold"), title);

    const slugWrap = node("div", "", "col-12 col-md-6");
    const slug = document.createElement("input");
    slug.className = "form-control form-control-sm";
    slug.maxLength = 64;
    slug.placeholder = addon === "pastebin" ? "my-code" : "share-now";
    slugWrap.append(node("label", "Custom URL", "form-label fw-semibold"), slug);

    const contentWrap = node("div", "", "col-12");
    const textInput = document.createElement("textarea");
    textInput.className = "form-control";
    textInput.rows = addon === "pastebin" ? 12 : 6;
    textInput.dataset.addonLimitKey = addon === "pastebin" ? "pasteTextChars" : "clipboardTextChars";
    textInput.dataset.addonLimitAttribute = "maxlength";
    const textMax = App.addonLimit(
      root,
      addon === "pastebin" ? "pasteTextChars" : "clipboardTextChars",
      addon === "pastebin" ? 200000 : 50000
    );
    if (textMax <= 2147483647) textInput.maxLength = textMax;
    const lifetime = new AbortController();
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.className = "form-control form-control-sm";
    const fileLabel = t("File", "File");
    fileInput.setAttribute("aria-label", fileLabel);
    const fileZone = node("div");
    fileZone.append(fileInput);
    const fileField = node("div");
    fileField.append(node("label", fileLabel, "form-label fw-semibold"), fileZone);
    const contentLabel = t("Nội dung", "Content");
    const codeLabel = t("Code / Text", "Code / Text");
    textInput.setAttribute("aria-label", addon === "pastebin" ? codeLabel : contentLabel);
    const textField = node("div");
    textField.append(node("label", contentLabel, "form-label fw-semibold"), textInput);
    let languageInput;
    let code;
    const mode = document.createElement("select");
    mode.className = "form-select form-select-sm";
    mode.innerHTML =
      '<option value="text">' +
      t("Text", "Text") +
      '</option><option value="file">' +
      t("File nhỏ", "Small file") +
      "</option>";

    if (addon === "share-clipboard") {
      const modeWrap = node("div", "", "col-12 col-md-4");
      modeWrap.append(node("label", t("Loại nội dung", "Content type"), "form-label fw-semibold"), mode);
      fields.append(modeWrap);
      contentWrap.className = "col-12 col-md-8";
      contentWrap.append(textField, fileField);
    } else if (addon === "temporary-file-share") {
      contentWrap.append(fileField);
    } else {
      const languageWrap = node("div", "", "col-12 col-md-4");
      const language = document.createElement("input");
      languageInput = language;
      language.setAttribute("aria-label", t("Ngôn ngữ", "Language"));
      language.className = "form-control form-control-sm";
      language.value = "text";
      language.maxLength = 40;
      language.placeholder = "javascript";
      languageWrap.append(node("label", t("Ngôn ngữ", "Language"), "form-label fw-semibold"), language);
      languageWrap.dataset.languageWrap = "1";
      fields.append(languageWrap);
      const importFile = document.createElement("input");
      importFile.type = "file";
      importFile.className = "form-control form-control-sm";
      const importLabel = node("label", t("Nhập tệp UTF-8", "Import UTF-8 file"), "form-label fw-semibold d-block");
      importLabel.append(importFile);
      importFile.addEventListener("change", async () => {
        const file = importFile.files[0];
        importFile.value = "";
        if (!file) return;
        const invalid = t(
          "Tệp phải là văn bản UTF-8 trong giới hạn ký tự.",
          "Choose a UTF-8 text file within the character limit."
        );
        try {
          if (file.size > textMax * 4 + 3) throw new Error(invalid);
          const value = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          if (lifetime.signal.aborted) return;
          if (value.includes("\0") || value.length > textMax) throw new Error(invalid);
          if (code) code.write(value);
          else textInput.value = value;
        } catch {
          App.toast(invalid, true);
        }
      });
      contentWrap.append(importLabel, node("label", codeLabel, "form-label fw-semibold"), textInput);
    }

    const options = node("div", "", "row g-4 mt-0");
    const expiryWrap = node("div", "", "col-12 col-md-4");
    const expiry = document.createElement("select");
    expiry.className = "form-select form-select-sm";
    const expiryValues =
      addon === "pastebin"
        ? [
            ["0", t("Không hết hạn", "Never")],
            ["60", "1 hour"],
            ["1440", "1 day"],
            ["10080", "7 days"],
            ["43200", "30 days"]
          ]
        : [
            ["10", "10 min"],
            ["60", "1 hour"],
            ["1440", "1 day"],
            ["10080", "7 days"]
          ];
    for (const [value, label] of expiryValues) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      expiry.append(option);
    }
    if (addon === "temporary-file-share") expiry.value = "1440";
    else if (addon === "pastebin") expiry.value = "0";
    else expiry.value = "60";
    expiryWrap.append(node("label", t("Hết hạn", "Expires"), "form-label fw-semibold"), expiry);

    const passwordWrap = node("div", "", "col-12 col-md-4");
    const password = document.createElement("input");
    password.type = "password";
    password.className = "form-control form-control-sm";
    password.minLength = 4;
    password.maxLength = 128;
    password.autocomplete = "new-password";
    passwordWrap.append(node("label", t("Mật khẩu", "Password"), "form-label fw-semibold"), password);

    const limitWrap = node("div", "", "col-12 col-md-4");
    const maxDownloads = document.createElement("input");
    maxDownloads.type = "number";
    maxDownloads.className = "form-control form-control-sm";
    maxDownloads.min = "1";
    maxDownloads.dataset.addonLimitKey = "shareDownloadCount";
    const downloadsMax = App.addonLimit(root, "shareDownloadCount", 10000);
    if (Number.isFinite(downloadsMax)) maxDownloads.max = String(downloadsMax);
    maxDownloads.placeholder = t("Không giới hạn", "Unlimited");
    if (addon === "temporary-file-share") maxDownloads.value = "10";
    limitWrap.append(node("label", t("Giới hạn lượt tải", "Download limit"), "form-label fw-semibold"), maxDownloads);
    if (addon !== "temporary-file-share") limitWrap.classList.add("d-none");

    const publicWrap = node("div", "", "col-12 col-md-4 d-flex align-items-end");
    const publicLabel = node("label", "", "form-check form-switch form-check-custom form-check-solid mb-1");
    const isPublic = document.createElement("input");
    isPublic.type = "checkbox";
    isPublic.className = "form-check-input";
    isPublic.checked = true;
    publicLabel.append(isPublic, node("span", t("Chia sẻ công khai", "Public share"), "form-check-label fw-semibold"));
    publicWrap.append(publicLabel);
    if (addon !== "pastebin") publicWrap.classList.add("d-none");

    fields.prepend(titleWrap, slugWrap);
    fields.append(contentWrap);
    options.append(expiryWrap, passwordWrap, limitWrap, publicWrap);

    const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
    const cancel = node("button", t("Hủy sửa", "Cancel edit"), "btn btn-sm btn-light d-none");
    cancel.type = "button";
    const save = node(
      "button",
      addon === "pastebin" ? t("Lưu paste", "Save paste") : t("Tạo link", "Create share"),
      "btn btn-sm btn-primary"
    );
    save.type = "submit";
    actions.append(cancel, save);
    form.append(fields, options, actions);
    body.append(form);
    editor.append(body);

    const list = node("div", "", "row g-4");
    mount.replaceChildren(heading, editor, list);

    let editing = null;
    let editingItem = null;
    const rich = addon === "share-clipboard" ? window.AddonContentEditors?.rich(textInput, "", lifetime.signal) : null;
    if (languageInput) code = window.AddonContentEditors?.code(textInput, languageInput, lifetime.signal);
    const tempFile = addon === "temporary-file-share";
    const maxBytes = Math.min(
      App.addonLimit(root, tempFile ? "temporaryFileBytes" : "clipboardFileBytes", tempFile ? 10485760 : 2097152),
      App.addonLimit(root, "uploadBytes", 32 * 1024 * 1024)
    );
    const uploader =
      addon === "pastebin"
        ? null
        : App.media?.upload(fileZone, {
            input: fileInput,
            maxFiles: 1,
            maxBytes: Number.isFinite(maxBytes) ? maxBytes : 0
          });

    function setClipboardMode() {
      if (addon !== "share-clipboard") return;
      const file = mode.value === "file";
      textField.hidden = file;
      fileField.hidden = !file;
    }
    mode.addEventListener("change", setClipboardMode);
    setClipboardMode();

    function reset() {
      App.editors.close(editor);
      editing = null;
      editingItem = null;
      title.value = "";
      slug.value = "";
      textInput.value = "";
      rich?.reset();
      uploader?.clear();
      fileInput.value = "";
      password.value = "";
      maxDownloads.value = addon === "temporary-file-share" ? "10" : "";
      expiry.value = addon === "temporary-file-share" ? "1440" : addon === "pastebin" ? "0" : "60";
      isPublic.checked = true;
      if (languageInput) {
        languageInput.value = "text";
        code?.write("");
      }
      save.textContent = addon === "pastebin" ? t("Lưu paste", "Save paste") : t("Tạo link", "Create share");
      cancel.classList.add("d-none");
    }
    cancel.addEventListener("click", reset);

    async function upload(file) {
      const response = await fetch(api + "/upload", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/octet-stream",
          "x-csrf-token": csrf(),
          "x-file-name": encodeURIComponent(file.name),
          "x-file-title": encodeURIComponent(title.value.trim()),
          "x-file-type": file.type || "application/octet-stream"
        },
        body: file
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json.status !== true)
        throw new Error(json?.message || t("Upload thất bại.", "Upload failed."));
      return json.data;
    }

    function sharePayload() {
      const passwordMode = password.value ? "set" : editingItem?.protected ? "keep" : "remove";
      return {
        title: title.value.trim(),
        slug: normalizeSlug(slug.value),
        passwordMode,
        password: password.value,
        expiresMinutes: Number(expiry.value),
        maxDownloads: maxDownloads.value ? Number(maxDownloads.value) : null,
        isPublic: isPublic.checked
      };
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      save.disabled = true;
      let uploaded = null;
      try {
        const base = sharePayload();
        if (addon === "pastebin") {
          const payload = {
            ...base,
            text: code?.read() ?? textInput.value,
            language: languageInput.value.trim()
          };
          if (editing) await request("/items/" + encodeURIComponent(editing), { method: "PATCH", body: payload });
          else await request("/items", { method: "POST", body: payload });
        } else if (addon === "share-clipboard" && mode.value === "text") {
          await request("/items", {
            method: "POST",
            body: { ...base, ...(rich?.payload() || { text: textInput.value }), isPublic: true }
          });
        } else {
          const file = uploader ? uploader.files()[0] : fileInput.files?.[0];
          if (!file) throw new Error(t("Hãy chọn file.", "Choose a file."));
          fileInput.disabled = true;
          uploaded = await upload(file);
          await request("/items/" + encodeURIComponent(uploaded.id), {
            method: "PATCH",
            body: { ...base, isPublic: true }
          });
        }
        App.toast(editing ? t("Đã lưu thay đổi.", "Changes saved.") : t("Đã tạo link chia sẻ.", "Share created."));
        reset();
        await load();
      } catch (error) {
        if (uploaded?.id)
          await request("/items/" + encodeURIComponent(uploaded.id), { method: "DELETE" }).catch(() => {});
        App.toast(error.message, true);
      } finally {
        fileInput.disabled = false;
        save.disabled = false;
      }
    });

    function publicUrl(item) {
      return item.slug ? location.origin + publicPrefix + encodeURIComponent(item.slug) : "";
    }

    async function copy(value) {
      if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
      const temp = document.createElement("textarea");
      temp.value = value;
      document.body.append(temp);
      temp.select();
      document.execCommand("copy");
      temp.remove();
    }

    function editPaste(item) {
      editing = item.id;
      editingItem = item;
      title.value = item.title || "";
      slug.value = item.slug || "";
      textInput.value = item.text || "";
      languageInput.value = item.language || "text";
      code?.write(textInput.value);
      isPublic.checked = item.isPublic !== false;
      expiry.value = item.expiresAt ? "1440" : "0";
      password.value = "";
      save.textContent = t("Lưu thay đổi", "Save changes");
      cancel.classList.remove("d-none");
      App.editors.open(editor, { title: App.t("admin.edit"), onClose: reset });
    }

    async function qr(item) {
      const data = await request("/items/" + encodeURIComponent(item.id) + "/qr");
      const link = document.createElement("a");
      link.href = data.dataUrl;
      link.download = (item.slug || "clipboard") + "-qr.png";
      document.body.append(link);
      link.click();
      link.remove();
      App.toast(t("Đã tạo QR.", "QR created."));
    }

    let pager;
    const load = () => pager?.reload();
    function appendItems(items) {
      if (!items.length && !list.childElementCount) {
        list.append(node("div", t("Chưa có dữ liệu.", "No items yet."), "col-12 text-muted text-center py-8"));
        return;
      }

      for (const item of items) {
        const col = node("div", "", "col-12 col-xl-6");
        const card = node("article", "", "card border h-100");
        const cardBody = node("div", "", "card-body d-flex flex-column");
        const top = node("div", "", "d-flex justify-content-between gap-3 mb-3");
        const titleNode = node("div");
        titleNode.append(
          node("h3", item.title || item.filename || item.slug || "Untitled", "fs-5 mb-1"),
          node(
            "div",
            item.slug ? publicUrl(item) : t("Riêng tư", "Private"),
            item.slug ? "text-primary fs-7 text-break" : "text-muted fs-7"
          )
        );
        const badge = node(
          "span",
          item.kind === "paste" ? "PASTE" : item.kind === "file" ? "FILE" : "TEXT",
          "badge badge-light-primary"
        );
        top.append(titleNode, badge);

        const meta = node("div", "", "text-muted fs-8 mb-4");
        const pieces = [];
        if (item.expiresAt) pieces.push(t("Hết hạn: ", "Expires: ") + new Date(item.expiresAt).toLocaleString());
        if (item.maxDownloads) pieces.push(item.downloads + "/" + item.maxDownloads + " " + t("lượt tải", "downloads"));
        if (item.protected) pieces.push(t("Có mật khẩu", "Password protected"));
        meta.textContent = pieces.join(" · ") || t("Không hết hạn", "No expiry");

        let menu;
        const actionItems = [];
        if (item.slug) {
          actionItems.push(
            {
              label: t("Sao chép link", "Copy link"),
              action: async () => {
                await copy(publicUrl(item));
                App.toast(t("Đã sao chép link.", "Link copied."));
              }
            },
            { label: t("Mở link", "Open link"), href: publicUrl(item), target: "_blank" }
          );
          if (addon === "share-clipboard")
            actionItems.push({ label: t("Tải mã QR", "Download QR"), action: () => qr(item) });
        }
        if (addon === "pastebin") actionItems.push({ label: t("Sửa", "Edit"), action: () => editPaste(item) });
        actionItems.push(
          { divider: true },
          {
            label: t("Xóa", "Delete"),
            danger: true,
            action: async () => {
              if (!(await App.confirm(t("Xóa mục này?", "Delete this item?")))) return;
              try {
                await request("/items/" + encodeURIComponent(item.id), { method: "DELETE" });
                App.toast(t("Đã xóa.", "Deleted."));
                await load();
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          }
        );
        menu = App.actionMenu(actionItems, { label: t("Thao tác", "Actions") });

        if (item.kind !== "file" && item.text) {
          const preview = node("pre", "", "bg-light rounded p-3 fs-8 text-break mb-4");
          preview.style.whiteSpace = "pre-wrap";
          preview.textContent = item.text.slice(0, 600) + (item.text.length > 600 ? "…" : "");
          cardBody.append(top, meta, preview, menu);
        } else cardBody.append(top, meta, menu);

        card.append(cardBody);
        col.append(card);
        list.append(col);
      }
    }

    pager = App.ui.remoteTable({
      target: list,
      mode: "page",
      limit: 10,
      isActive: () => root.isConnected,
      fetchPage: ({ page, limit, signal }) => request("/items?" + new URLSearchParams({ page, limit }), { signal }),
      append: appendItems,
      onError: error => {
        if (root.isConnected && error.name !== "AbortError") App.toast(error.message, true);
      }
    });
    const cleanup = () => {
      lifetime.abort();
      uploader?.destroy();
      pager.destroy();
      window.removeEventListener("app:page-unloading", cleanup);
      observer.disconnect();
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("app:page-unloading", cleanup);
  }

  window.ShareItemsTools = { init };
})();
