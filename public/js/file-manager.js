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
    const show = (message, error = false) => {
      notice.textContent = message;
      notice.className = "alert " + (error ? "alert-danger" : "alert-success");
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
          show(e.message, true);
        } finally {
          busy = false;
          b.disabled = false;
        }
      };
      return b;
    };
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
            show(t("Đã tải lên ", "Uploaded ") + uploaded + "/" + selection.length);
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
        const name = prompt(t("Tên thư mục", "Folder name"));
        if (!name) return;
        await request("/folders", { method: "POST", body: { name, folder: current } });
        await refresh();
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
        show(err.message, true);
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
          "File chỉ chủ tài khoản xem được. 10 MiB/file · 100 MiB/tài khoản · tối đa 200 file và thư mục. Chỉ đổi tên, di chuyển hoặc xóa thư mục rỗng.",
          "Files are private to your account. 10 MiB/file · 100 MiB/account · up to 200 files and folders. Only empty folders can be renamed, moved or deleted."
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
        const menu = node("details");
        menu.append(node("summary", t("Thao tác", "Actions"), "btn btn-sm btn-light-primary"));
        const actions = node("div", "", "d-flex flex-wrap gap-2 mt-2");
        if (item.kind === "file") {
          const download = node("a", t("Tải xuống", "Download"), "btn btn-sm btn-light-primary disable-smooth");
          download.href = api + "/" + item._id + "/download";
          download.setAttribute("download", item.name);
          actions.append(download);
        }
        actions.append(
          button(t("Đổi tên", "Rename"), async () => {
            const name = prompt(t("Tên mới", "New name"), item.name);
            if (!name || name === item.name) return;
            await request("/" + item._id, { method: "PATCH", body: { name } });
            await refresh();
          }),
          button(t("Di chuyển", "Move"), async () => {
            const folder = prompt(
              t("Đường dẫn thư mục đã có (để trống về gốc)", "Existing folder path (empty for root)"),
              current
            );
            if (folder === null || folder === current) return;
            await request("/" + item._id, { method: "PATCH", body: { folder } });
            await refresh();
          }),
          button(
            t("Xóa", "Delete"),
            async () => {
              if (!confirm(t("Xóa vĩnh viễn: ", "Permanently delete: ") + item.name + "?")) return;
              await request("/" + item._id, { method: "DELETE" });
              await refresh();
            },
            "light-danger"
          )
        );
        menu.append(actions);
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
