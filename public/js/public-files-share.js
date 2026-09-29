/** Public File Manager share: optional password, folder listing and safe downloads. */
(() => {
  function init() {
    const root = document.querySelector("[data-public-files-share]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const slug = root.dataset.slug;
    const protectedShare = root.dataset.protected === "true";
    const unlockForm = root.querySelector("[data-unlock]");
    const content = root.querySelector("[data-content]");
    const errorBox = root.querySelector("[data-error]");
    const titleNode = root.querySelector("[data-share-title]");
    const summaryNode = root.querySelector("[data-summary]");
    const kindNode = root.querySelector("[data-kind]");
    const list = root.querySelector("[data-file-list]");
    let currentPassword = "";

    const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || "";

    function showError(message, anchor = null) {
      if (anchor) return App.actionNotice(anchor, message, true);
      errorBox.textContent = message;
      errorBox.classList.remove("d-none");
      return errorBox;
    }

    function clearError() {
      errorBox.textContent = "";
      errorBox.classList.add("d-none");
    }

    function size(bytes) {
      const value = Number(bytes || 0);
      if (value < 1024) return value + " B";
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
      return (value / 1024 / 1024).toFixed(2) + " MiB";
    }

    async function unlock(password) {
      const response = await fetch("/share/files/" + encodeURIComponent(slug) + "/unlock", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrf() },
        body: JSON.stringify({ password })
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json.status !== true)
        throw new Error(json?.message || tr("Không thể mở liên kết chia sẻ.", "Unable to open this share."));
      currentPassword = password || "";
      render(json.data.data);
    }

    function saveBlob(blob, name) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name || "download";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
    }

    async function download(item, button) {
      clearError();
      button.disabled = true;
      try {
        const response = await fetch(
          "/share/files/" + encodeURIComponent(slug) + "/download/" + encodeURIComponent(item.id),
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json", "x-csrf-token": csrf() },
            body: JSON.stringify({ password: currentPassword })
          }
        );
        if (!response.ok) {
          const json = await response.json().catch(() => null);
          throw new Error(json?.message || tr("Không thể tải file.", "Unable to download file."));
        }
        saveBlob(await response.blob(), item.name);
        App.actionNotice(button, tr("Đã bắt đầu tải file.", "Download started."));
      } catch (error) {
        showError(error.message, button);
      } finally {
        button.disabled = false;
      }
    }

    function render(data) {
      clearError();
      titleNode.textContent = data.title || tr("File được chia sẻ", "Shared files");
      kindNode.textContent = data.kind === "folder" ? tr("Thư mục", "Folder") : tr("File", "File");
      summaryNode.textContent =
        tr("Tổng ", "Total ") + data.totalFiles + tr(" file · ", " files · ") + size(data.totalBytes);

      list.replaceChildren();
      if (!data.items.length) {
        const empty = document.createElement("div");
        empty.className = "list-group-item text-muted";
        empty.textContent = tr("Thư mục hiện đang trống.", "This folder is currently empty.");
        list.append(empty);
      }

      for (const item of data.items) {
        const row = document.createElement("div");
        row.className = "list-group-item d-flex align-items-center justify-content-between gap-3 py-4";

        const info = document.createElement("div");
        info.className = "min-w-0 flex-grow-1";

        const title = document.createElement("div");
        title.className = "fw-semibold text-gray-900 text-break";
        title.textContent = (item.kind === "folder" ? "📁 " : "📄 ") + item.path;

        const meta = document.createElement("div");
        meta.className = "text-muted fs-8 mt-1";
        meta.textContent =
          item.kind === "folder"
            ? tr("Thư mục", "Folder")
            : size(item.bytes) + " · " + new Date(item.updatedAt).toLocaleString();

        info.append(title, meta);
        row.append(info);

        if (item.kind === "file") {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-sm btn-light-primary flex-shrink-0";
          button.textContent = tr("Tải xuống", "Download");
          button.addEventListener("click", () => download(item, button));
          row.append(button);
        }

        list.append(row);
      }

      unlockForm.classList.add("d-none");
      content.classList.remove("d-none");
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

    unlock("").catch(error => {
      if (!protectedShare) showError(error.message);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
