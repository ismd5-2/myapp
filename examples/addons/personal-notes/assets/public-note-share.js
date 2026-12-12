/** Public Notes viewer/editor: unlock, optional editing and TXT/PDF download. */
(() => {
  function init() {
    const root = document.querySelector("[data-public-note-share]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    let currentLimits = {};
    try {
      currentLimits = JSON.parse(root.querySelector("[data-public-note-limits]")?.textContent || "{}");
    } catch {}
    const limit = (key, fallback) => (Object.hasOwn(currentLimits, key) ? currentLimits[key] || Infinity : fallback);

    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const slug = root.dataset.slug;
    const unlockForm = root.querySelector("[data-unlock]");
    const content = root.querySelector("[data-note-content]");
    const errorBox = root.querySelector("[data-error]");
    const titleNode = root.querySelector("[data-note-title]");
    const textNode = root.querySelector("[data-note-text]");
    const imageHost = root.querySelector("[data-note-images]");
    const downloadButton = root.querySelector("[data-download]");
    const editToggle = root.querySelector("[data-edit-toggle]");
    const editor = root.querySelector("[data-editor]");
    const editTitle = root.querySelector("[data-edit-title]");
    const editText = root.querySelector("[data-edit-text]");
    const editFiles = root.querySelector("[data-edit-files]");
    const editImages = root.querySelector("[data-edit-images]");
    const imageHelp = root.querySelector("[data-image-help]");
    let currentPassword = "";
    let current = null;
    let allowEdit = false;
    let editorImages = [];
    let editorLifetime;
    let rich;
    const closeEditor = () => {
      editorLifetime?.abort();
      App.editors.close(editor);
      editor.classList.add("d-none");
    };
    window.addEventListener("app:page-unloading", closeEditor, { once: true });

    function csrf() {
      return document.querySelector('meta[name="csrf-token"]')?.content || "";
    }

    async function post(url, body) {
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrf() },
        body: JSON.stringify(body)
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json.status !== true)
        throw new Error(json?.message || tr("Không thể xử lý yêu cầu.", "Request failed."));
      return json.data;
    }

    function showError(message, anchor = null) {
      if (anchor) return App.actionNotice(anchor, message, true);
      return App.toast(message, true);
    }

    function clearError() {
      errorBox.textContent = "";
      errorBox.classList.add("d-none");
    }

    function renderImages(images, host) {
      host.replaceChildren();
      for (const [index, src] of images.entries()) {
        const col = document.createElement("div");
        col.className = "col-12 col-md-6 col-xl-4";
        const link = document.createElement("a");
        link.href = src;
        link.target = "_blank";
        link.rel = "noopener";
        link.className = "d-block border rounded overflow-hidden";
        const image = document.createElement("img");
        image.src = src;
        image.alt = tr("Ảnh ghi chú ", "Note image ") + (index + 1);
        image.className = "img-fluid w-100";
        image.style.maxHeight = "420px";
        image.style.objectFit = "contain";
        link.append(image);
        col.append(link);
        host.append(col);
      }
    }

    function render() {
      if (!current) return;
      titleNode.textContent = current.title || tr("Ghi chú", "Note");
      if (window.AddonContentEditors) window.AddonContentEditors.render(textNode, current);
      else textNode.textContent = current.text || "";
      renderImages(current.images || [], imageHost);
      content.classList.remove("d-none");
      unlockForm.classList.add("d-none");
      editToggle.classList.toggle("d-none", !allowEdit);
      closeEditor();
    }

    async function unlock(password) {
      clearError();
      const result = await post("/share/notes/" + encodeURIComponent(slug) + "/unlock", { password });
      currentPassword = password || "";
      currentLimits = result.limits || currentLimits;
      current = result.data;
      allowEdit = result.allowEdit === true;
      render();
    }

    unlockForm.addEventListener("submit", async event => {
      event.preventDefault();
      const button = unlockForm.querySelector("button");
      const input = unlockForm.querySelector("input");
      button.disabled = true;
      try {
        await unlock(input.value);
      } catch (error) {
        showError(error.message, button);
      } finally {
        button.disabled = false;
      }
    });

    async function loadImage(file) {
      if (!file?.type.startsWith("image/")) throw new Error(tr("Hãy chọn file ảnh.", "Choose an image file."));
      if (file.size > limit("noteSourceImageBytes", 10485760))
        throw new Error(tr("Ảnh vượt giới hạn hiện tại.", "Image exceeds the current limit."));

      const url = URL.createObjectURL(file);
      try {
        const source = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error(tr("Không đọc được ảnh.", "Unable to read image.")));
          image.src = url;
        });
        let width = source.naturalWidth;
        let height = source.naturalHeight;
        const max = 900;
        if (Math.max(width, height) > max) {
          const ratio = max / Math.max(width, height);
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
            if (data.length <= limit("noteImageChars", 81920)) return data;
          }
        }
      } finally {
        URL.revokeObjectURL(url);
      }
      throw new Error(tr("Ảnh quá lớn để lưu.", "Image is too large to store."));
    }

    function renderEditorImages() {
      editImages.replaceChildren();
      imageHelp.textContent = tr(editorImages.length + " ảnh", editorImages.length + " images");
      editorImages.forEach((src, index) => {
        const col = document.createElement("div");
        col.className = "col-6 col-md-4";
        const wrap = document.createElement("div");
        wrap.className = "border rounded p-2";
        const image = document.createElement("img");
        image.src = src;
        image.className = "img-fluid rounded w-100";
        image.style.height = "120px";
        image.style.objectFit = "cover";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-sm btn-light-danger w-100 mt-2";
        remove.textContent = tr("Xóa", "Remove");
        remove.addEventListener("click", () => {
          editorImages.splice(index, 1);
          renderEditorImages();
        });
        wrap.append(image, remove);
        col.append(wrap);
        editImages.append(col);
      });
    }

    editToggle.addEventListener("click", () => {
      if (!current || !allowEdit) return;
      for (const [input, key, fallback] of [
        [editTitle, "noteTitleChars", 120],
        [editText, "noteBodyChars", 10000]
      ]) {
        const max = limit(key, fallback);
        if (Number.isFinite(max) && max <= 2147483647) input.maxLength = max;
        else input.removeAttribute("maxlength");
      }
      editorLifetime?.abort();
      editorLifetime = new AbortController();
      editTitle.value = current.title || "";
      editText.value = current.text || "";
      editorImages = [...(current.images || [])];
      renderEditorImages();
      editor.classList.remove("d-none");
      rich = window.AddonContentEditors?.rich(editText, current.html, editorLifetime.signal);
      App.editors.open(editor, {
        title: App.t("admin.edit"),
        onClose: closeEditor
      });
    });

    root.querySelector("[data-edit-cancel]").addEventListener("click", closeEditor);

    editFiles.addEventListener("change", async () => {
      const files = Array.from(editFiles.files || []);
      editFiles.value = "";
      if (editorImages.length + files.length > limit("noteImages", 10)) {
        showError(tr("Số ảnh vượt giới hạn hiện tại.", "Image count exceeds the current limit."), editFiles);
        return;
      }
      editFiles.disabled = true;
      try {
        for (const file of files) editorImages.push(await loadImage(file));
        renderEditorImages();
      } catch (error) {
        showError(error.message, editFiles);
      } finally {
        editFiles.disabled = false;
      }
    });

    editor.addEventListener("submit", async event => {
      event.preventDefault();
      clearError();
      const button = editor.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const result = await post("/share/notes/" + encodeURIComponent(slug) + "/edit", {
          password: currentPassword,
          title: editTitle.value.trim(),
          ...(rich?.payload() || { text: editText.value }),
          images: editorImages
        });
        if (result?.error) {
          const messages = {
            INVALID_TITLE: tr("Tiêu đề không hợp lệ.", "Invalid title."),
            INVALID_TEXT: tr("Nội dung quá dài.", "Note text is too long."),
            INVALID_IMAGE: tr("Ảnh không hợp lệ.", "Invalid image."),
            IMAGE_LIMIT: tr("Số ảnh vượt giới hạn hiện tại.", "Image count exceeds the current limit."),
            SHARE_EDIT_DISABLED: tr("Chủ note đã tắt quyền chỉnh sửa.", "The owner disabled public editing.")
          };
          throw new Error(messages[result.error] || result.error);
        }
        App.editors.close(editor);
        currentLimits = result.limits || currentLimits;
        current = result.data;
        allowEdit = result.allowEdit === true;
        render();
        App.actionNotice(editToggle, tr("Đã lưu thay đổi.", "Changes saved."));
      } catch (error) {
        showError(error.message, button);
      } finally {
        button.disabled = false;
      }
    });

    function filename(ext) {
      const base = String(current?.title || slug || "note")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
      return (base || "note") + "." + ext;
    }

    function saveBlob(blob, name) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function base64Bytes(dataUrl) {
      const binary = atob(dataUrl.split(",")[1]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }

    function concat(chunks) {
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    }

    function jpegPagesToPdf(pages) {
      const encode = value => new TextEncoder().encode(value);
      const chunks = [];
      const offsets = [];
      let length = 0;
      const push = chunk => {
        chunks.push(chunk);
        length += chunk.length;
      };
      const object = (id, parts) => {
        offsets[id] = length;
        push(encode(id + " 0 obj\n"));
        for (const part of parts) push(typeof part === "string" ? encode(part) : part);
        push(encode("\nendobj\n"));
      };

      push(encode("%PDF-1.4\n"));
      const pageIds = pages.map((_, index) => 3 + index * 3);
      object(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
      object(2, [
        "<< /Type /Pages /Count " + pages.length + " /Kids [" + pageIds.map(id => id + " 0 R").join(" ") + "] >>"
      ]);

      pages.forEach((page, index) => {
        const pageId = 3 + index * 3;
        const imageId = pageId + 1;
        const contentId = pageId + 2;
        const jpeg = base64Bytes(page);
        const stream = "q\n595 0 0 842 0 0 cm\n/Im0 Do\nQ";
        object(pageId, [
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 " +
            imageId +
            " 0 R >> >> /Contents " +
            contentId +
            " 0 R >>"
        ]);
        object(imageId, [
          "<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
            jpeg.length +
            " >>\nstream\n",
          jpeg,
          "\nendstream"
        ]);
        object(contentId, ["<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream"]);
      });

      const xref = length;
      const count = 3 + pages.length * 3;
      push(encode("xref\n0 " + count + "\n0000000000 65535 f \n"));
      for (let id = 1; id < count; id++) push(encode(String(offsets[id]).padStart(10, "0") + " 00000 n \n"));
      push(encode("trailer\n<< /Size " + count + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF"));
      return new Blob([concat(chunks)], { type: "application/pdf" });
    }

    async function notePdf() {
      const W = 1240;
      const H = 1754;
      const margin = 90;
      const pages = [];
      let canvas;
      let context;
      let y;
      let currentFont = "26px Arial, sans-serif";

      const newPage = () => {
        canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        context = canvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, W, H);
        context.fillStyle = "#111111";
        context.font = currentFont;
        y = margin;
        pages.push(canvas);
      };

      const nextPageIf = height => {
        if (y + height > H - margin) newPage();
      };

      const drawWrapped = (value, font, lineHeight, gap = 0) => {
        currentFont = font;
        context.font = font;
        const paragraphs = String(value || "").split("\n");
        for (const paragraph of paragraphs) {
          const words = paragraph.split(/\s+/);
          let line = "";
          if (!paragraph) {
            nextPageIf(lineHeight);
            y += lineHeight;
            continue;
          }
          for (const word of words) {
            const test = line ? line + " " + word : word;
            if (context.measureText(test).width > W - margin * 2 && line) {
              nextPageIf(lineHeight);
              context.fillText(line, margin, y);
              y += lineHeight;
              line = word;
            } else line = test;
          }
          if (line) {
            nextPageIf(lineHeight);
            context.fillText(line, margin, y);
            y += lineHeight;
          }
          y += gap;
        }
      };

      newPage();
      context.font = "bold 44px Arial, sans-serif";
      drawWrapped(current.title || tr("Ghi chú", "Note"), "bold 44px Arial, sans-serif", 58, 24);
      drawWrapped(current.text || "", "26px Arial, sans-serif", 38, 16);

      for (const src of current.images || []) {
        const image = await new Promise((resolve, reject) => {
          const item = new Image();
          item.onload = () => resolve(item);
          item.onerror = reject;
          item.src = src;
        });
        const maxWidth = W - margin * 2;
        const maxHeight = 900;
        const scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight, 1);
        const width = Math.max(1, image.naturalWidth * scale);
        const height = Math.max(1, image.naturalHeight * scale);
        nextPageIf(height + 30);
        context.drawImage(image, margin, y, width, height);
        y += height + 30;
      }

      return jpegPagesToPdf(pages.map(page => page.toDataURL("image/jpeg", 0.9)));
    }

    downloadButton.addEventListener("click", async () => {
      if (!current) return;
      downloadButton.disabled = true;
      try {
        if (!(current.images || []).length) {
          const text = (current.title || "") + "\n\n" + (current.text || "");
          saveBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), filename("txt"));
        } else {
          saveBlob(await notePdf(), filename("pdf"));
        }
      } catch (error) {
        showError(tr("Không thể tạo tệp tải xuống.", "Unable to create the download file."), downloadButton);
      } finally {
        downloadButton.disabled = false;
      }
    });

    unlock("").catch(() => {
      if (root.dataset.protected !== "true") showError(tr("Không thể tải ghi chú.", "Unable to load the note."));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
