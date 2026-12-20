/** Private file UI; server is authoritative for ownership, role, size and quotas. */
(() => {
  window.FileManager = async root => {
    const host = root.querySelector("[data-addon-mount]") || root;
    const t = (key, vars) => App.addonT(root, key, vars);
    const node = (tag, text = "", cls = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      el.className = cls;
      return el;
    };
    const api = "/api/addons/file-manager/files";
    const request = async (path = "", options = {}) => (await App.request(api + path, options)).data;

    const show = (message, error = false, anchor = null) => {
      if (anchor) return App.actionNotice(anchor, message, error);
      return App.toast(message, error);
    };
    let current = "",
      busy = false;
    let filePager;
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
        t("share_file_folder") +
        '</h3><button type="button" class="btn btn-sm btn-icon btn-active-light-primary" data-bs-dismiss="modal" aria-label="Close">✕</button></div>' +
        '<div class="modal-body"><div class="alert alert-danger d-none" data-share-error></div>' +
        '<div class="mb-5"><label class="form-label fw-semibold">' +
        t("custom_url") +
        '</label><div class="input-group input-group-sm"><span class="input-group-text">/share/files/</span><input class="form-control" maxlength="64" data-share-slug></div>' +
        '<div class="form-text">' +
        t("accented_text_and_spaces_are_normalized_automatically") +
        "</div></div>" +
        '<label class="form-check form-switch form-check-custom form-check-solid mb-4"><input type="checkbox" class="form-check-input" data-share-protected><span class="form-check-label fw-semibold">' +
        t("protect_with_password") +
        "</span></label>" +
        '<div class="mb-5 d-none" data-share-password-wrap><label class="form-label fw-semibold">' +
        t("password") +
        '</label><input type="password" minlength="4" maxlength="128" class="form-control form-control-sm" autocomplete="new-password" data-share-password><div class="form-text" data-share-password-help></div></div>' +
        '<div class="mb-5"><label class="form-label fw-semibold">' +
        t("expires_blank_for_no_limit") +
        '</label><input type="datetime-local" class="form-control form-control-sm" data-share-expiry></div>' +
        '<div class="border rounded p-3 d-none" data-share-link-wrap><div class="text-muted fs-8 mb-1">' +
        t("share_link") +
        '</div><div class="fw-semibold text-primary text-break" data-share-link></div></div><div class="alert d-none mt-4 mb-0" data-share-status role="status"></div></div>' +
        '<div class="modal-footer d-flex justify-content-between"><div class="dropdown"><button type="button" class="btn btn-sm btn-light-primary dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false">' +
        t("more_actions") +
        '</button><div class="dropdown-menu shadow-sm"><button type="button" class="dropdown-item d-none" data-share-copy>' +
        t("copy_link") +
        '</button><div class="dropdown-divider"></div><button type="button" class="dropdown-item text-danger d-none" data-share-remove>' +
        t("disable_share") +
        '</button></div></div><button type="button" class="btn btn-sm btn-primary" data-share-save>' +
        t("save_share") +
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
            ? t("leave_blank_to_keep_the_current_password_or_enter_a_new_one")
            : t("password_must_be_4_to_128_characters");
      };
      protectedInput.addEventListener("change", renderProtection);

      copy.addEventListener("click", async () => {
        const value = linkNode.textContent;
        if (!value) return;
        await copyText(value);
        const old = copy.textContent;
        copy.textContent = t("copied");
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
            else throw new Error(t("enter_a_password_of_at_least_4_characters"));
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
          App.toast(t("share_link_saved"));
        } catch (e) {
          App.toast(e.message, true);
        } finally {
          save.disabled = false;
        }
      });

      remove.addEventListener("click", async () => {
        if (!shareCurrent || !shareExisting) return;
        if (!(await App.confirm(t("disable_this_share_link")))) return;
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
          App.toast(t("share_disabled"));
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

    const quota = node("div", "", "row g-3 mb-5");
    const metric = (label, amount, cap, hint) => {
      const col = node("div", "", "col-12 col-md-4");
      const card = node("section", "", "h-100 border rounded-3 p-4 bg-body");
      card.append(
        node("div", label, "text-gray-600 fw-semibold fs-7 mb-2"),
        node("div", amount, "fs-3 fw-bold text-gray-900 text-break")
      );
      if (cap) {
        const track = node("div", "", "progress h-6px mt-3");
        const ratio = Math.min(100, Math.round((cap.used * 100) / cap.max));
        const fill = node("div", "", "progress-bar " + (ratio >= 90 ? "bg-warning" : "bg-primary"));
        fill.style.width = ratio + "%";
        track.setAttribute("role", "progressbar");
        track.setAttribute("aria-label", label);
        track.setAttribute("aria-valuenow", String(ratio));
        track.append(fill);
        card.append(track);
      }
      card.append(node("div", hint, "fs-7 text-gray-600 mt-2 text-break"));
      col.append(card);
      return col;
    };
    const toolbar = node("div", "", "d-flex flex-wrap gap-2");
    const input = node("input", "", "form-control form-control-sm");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("aria-label", t("choose_files"));
    let disposed = false,
      activeUpload = null,
      effectiveQuota = null;
    const uploadKeys = new WeakMap();
    const zoneElement = node("div", "", "mb-5");
    zoneElement.append(input);
    let uploader;
    const partSize = 8 * 1024 ** 2;
    const size = value => {
      const units = ["B", "KiB", "MiB", "GiB", "TiB"];
      let unit = 0;
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
      }
      return (
        value.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1 }) +
        " " +
        units[unit]
      );
    };
    let cancelled = false;
    const send = (file, attempt) =>
      new Promise((resolve, reject) => {
        const split = file.size > partSize;
        const offset = attempt.offset;
        const xhr = new XMLHttpRequest();
        const report = (loaded, label) => {
          if (!disposed)
            uploader.progress(
              file,
              Math.min(99, (100 * loaded) / file.size),
              label + " · " + size(loaded) + " / " + size(file.size)
            );
        };
        let idle,
          stalled = false;
        const reset = () => {
          clearTimeout(idle);
          idle = setTimeout(() => {
            stalled = true;
            xhr.abort();
          }, 90000);
        };
        xhr.open("POST", api + "/upload");
        xhr.responseType = "json";
        xhr.setRequestHeader("content-type", "application/octet-stream");
        xhr.setRequestHeader(
          "x-csrf-token",
          decodeURIComponent((document.cookie.split("; ").find(c => c.startsWith("csrf_token=")) || "").slice(11))
        );
        xhr.setRequestHeader(split ? "x-part-name" : "x-file-name", encodeURIComponent(file.name));
        xhr.setRequestHeader("x-file-folder", encodeURIComponent(attempt.folder));
        xhr.setRequestHeader("x-upload-id", attempt.key);
        if (split) {
          xhr.setRequestHeader("x-upload-size", String(file.size));
          xhr.setRequestHeader("x-upload-offset", String(offset));
        }
        xhr.upload.onprogress = e => {
          reset();
          report(offset + e.loaded, t("sending"));
        };
        xhr.upload.onload = () => {
          reset();
          report(Math.min(file.size, offset + partSize), t("confirming"));
        };
        xhr.onloadend = () => clearTimeout(idle);
        xhr.onerror = () => reject(Error(t("connection_lost_click_upload_to_retry")));
        xhr.onabort = () => reject(Error(t(stalled ? "stalled" : "upload_cancelled")));
        xhr.onload = () => {
          const status = xhr.status;
          const data = xhr.response?.data;
          if (status < 200 || status >= 300 || xhr.response?.status !== true) {
            if (status === 410) uploadKeys.delete(file);
            const key = {
              401: "session",
              403: "denied",
              410: "expired",
              413: "too_large",
              429: "limited",
              504: "stalled"
            }[status];
            const message =
              status === 410 ? t("expired") : xhr.response?.message || (key ? t(key) : t("upload_failed"));
            const error = Error(message + " (HTTP " + status + ")");
            if (status === 429) error.wait = Number(xhr.getResponseHeader("Retry-After")) || 60;
            return reject(error);
          }
          if (
            split &&
            status === 202 &&
            data?.pending &&
            Number.isSafeInteger(data.offset) &&
            data.offset === offset + partSize &&
            data.offset < file.size
          )
            attempt.offset = data.offset;
          else if (status === 201 && data?.bytes === file.size && data._id) attempt.offset = file.size;
          else return reject(Error(t("upload_failed")));
          resolve();
        };
        activeUpload = xhr;
        report(offset, t("sending"));
        xhr.send(split ? file.slice(offset, offset + partSize) : file);
        reset();
      });
    const waitForLimit = (file, attempt, seconds) =>
      new Promise((resolve, reject) => {
        const until = Date.now() + seconds * 1000;
        const tick = () => {
          const left = Math.ceil((until - Date.now()) / 1000);
          if (left <= 0) {
            clearInterval(timer);
            resolve();
            return;
          }
          uploader.progress(file, (100 * attempt.offset) / file.size, t("waiting") + " " + left + " s");
        };
        const timer = setInterval(tick, 1000);
        activeUpload = {
          abort() {
            clearInterval(timer);
            reject(Error(t("upload_cancelled")));
          }
        };
        tick();
      });
    const upload = button(
      t("upload_retry"),
      async () => {
        const selection = uploader.files();
        if (!selection.length) throw Error(t("choose_a_file"));
        const destination = current;
        input.disabled = true;
        cancelled = false;
        cancelUpload.classList.remove("d-none");
        try {
          let failures = 0;
          for (const file of selection) {
            if (disposed || cancelled) break;
            const attempt = uploadKeys.get(file) || { key: crypto.randomUUID(), folder: destination, offset: 0 };
            uploadKeys.set(file, attempt);
            try {
              if (!file.size || (effectiveQuota?.maxFile && file.size > effectiveQuota.maxFile))
                throw Error(t("file_exceeds_the_current_limit"));
              if (attempt.folder !== destination) throw Error(t("original_folder"));
              let waits = 0;
              while (attempt.offset < file.size && !disposed && !cancelled) {
                try {
                  await send(file, attempt);
                  waits = 0;
                } catch (error) {
                  if (!error.wait || error.wait < 1 || error.wait > 120 || ++waits > 2) throw error;
                  await waitForLimit(file, attempt, error.wait);
                }
              }
              if (!disposed && attempt.offset === file.size) uploader.remove(file);
            } catch (error) {
              if (disposed) return;
              failures++;
              const saved = uploadKeys.get(file)?.offset || 0;
              uploader.progress(
                file,
                (100 * saved) / file.size,
                error.message + (saved ? " · " + t("saved") + " " + size(saved) : "")
              );
            } finally {
              activeUpload = null;
            }
          }
          if (!disposed)
            show(
              cancelled
                ? t("upload_cancelled")
                : failures
                  ? App.t("nc.upload_partial", { count: failures })
                  : t("uploaded"),
              Boolean(failures && !cancelled)
            );
        } finally {
          cancelUpload.classList.add("d-none");
          input.disabled = false;
          if (!disposed) await refresh();
        }
      },
      "primary"
    );
    const cancelUpload = node("button", t("cancel_upload"), "btn btn-sm btn-danger d-none");
    cancelUpload.type = "button";
    cancelUpload.onclick = () => {
      cancelled = true;
      activeUpload?.abort();
    };
    toolbar.append(
      upload,

      button(t("new_folder"), async () => {
        const name = await App.prompt(t("folder_name"));
        if (!name) return;
        await request("/folders", { method: "POST", body: { name, folder: current } });
        await refresh();
        show(t("folder_created"), false, toolbar);
      }),
      button(t("refresh"), refresh)
    );
    const search = node("input", "", "form-control form-control-sm");
    search.type = "search";
    search.placeholder = t("search_this_folder");
    search.setAttribute("aria-label", search.placeholder);
    const form = node("form", "", "d-flex flex-grow-1 gap-2 mw-400px");
    search.classList.add("min-w-0");
    const find = node("button", t("search"), "btn btn-sm btn-light-primary");
    form.append(search, find);
    form.onsubmit = async e => {
      e.preventDefault();
      try {
        await refresh();
      } catch (err) {
        show(err.message, true, form);
      }
    };
    const breadcrumbs = node("nav", "", "d-flex flex-wrap gap-2 mb-4");
    breadcrumbs.setAttribute("aria-label", t("current_folder"));
    const list = node("div"),
      scroll = node("div", "", "overflow-auto");
    scroll.style.maxHeight = "65vh";
    scroll.append(list);
    const header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
    header.append(
      node("h2", t("upload_file_manager"), "fs-2 fw-bold mb-0"),
      node("span", t("private"), "badge badge-light-success")
    );
    const library = node("section", "", "border rounded-4 bg-body p-3 p-sm-5");
    const controls = node("div", "", "d-flex flex-wrap gap-3 justify-content-between align-items-center mb-5");
    controls.append(form, toolbar);
    const summary = node("span", "", "text-gray-600 fs-7 fw-semibold");
    const pathBar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3");
    breadcrumbs.classList.remove("mb-4");
    breadcrumbs.classList.add("min-w-0", "mw-100");
    pathBar.append(breadcrumbs, summary);
    library.append(controls, pathBar, scroll);
    host.replaceChildren(header, quota, zoneElement, library);
    const openFolder = async path => {
      current = path;
      search.value = "";
      await refresh();
    };
    async function refresh() {
      await filePager?.reload({ folder: current, q: search.value });
    }
    function appendItems(items, { result: data }) {
      effectiveQuota = data.quota;
      uploader?.setMaxBytes(data.quota.maxFile);
      const unlimited = t("unlimited");
      const q = data.quota;
      quota.replaceChildren(
        metric(
          t("storage"),
          size(q.bytes),
          q.maxBytes && { used: q.bytes, max: q.maxBytes },
          q.maxBytes
            ? t("available") + " " + size(Math.max(0, q.maxBytes - q.bytes)) + " / " + size(q.maxBytes)
            : unlimited
        ),
        metric(
          t("items"),
          String(q.count),
          q.maxItems && { used: q.count, max: q.maxItems },
          q.maxItems ? t("maximum") + " " + q.maxItems : unlimited
        ),
        metric(t("per_file"), q.maxFile ? size(q.maxFile) : unlimited, null, t("large_files"))
      );
      summary.textContent = data.total + " " + t("results");
      const crumb = (name, path) => {
        const link = button(name, () => openFolder(path), path === current ? "light-primary" : "light");
        link.classList.add("text-break", "mw-100");
        if (path === current) link.setAttribute("aria-current", "page");
        return link;
      };
      breadcrumbs.replaceChildren(crumb(t("root"), ""));
      const segments = current ? current.split("/") : [];
      segments.forEach((part, i) =>
        breadcrumbs.append(
          node("span", "/", "text-muted align-self-center"),
          crumb(part, segments.slice(0, i + 1).join("/"))
        )
      );
      if (!items.length && !list.childElementCount)
        list.append(
          node(
            "p",
            search.value ? t("no_results") : t("no_files_or_folders"),
            "text-center py-10 text-gray-600 bg-light rounded-3"
          )
        );
      for (const item of items) {
        const row = node("article", "", "border-bottom border-gray-200 py-4 px-1");
        const heading = node("div", "", "d-flex align-items-center justify-content-between gap-3");
        const title =
          item.kind === "folder"
            ? button(item.name, () => openFolder(current ? current + "/" + item.name : item.name))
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
            label: t("download"),
            href: api + "/" + item._id + "/download",
            download: item.name
          });
        }
        menuItems.push(
          {
            label: t("share"),
            action: () => run(() => openShare(item))
          },
          {
            label: t("rename"),
            action: () =>
              run(async () => {
                const name = await App.prompt(t("new_name"), item.name);
                if (!name || name === item.name) return false;
                await request("/" + item._id, { method: "PATCH", body: { name } });
                await refresh();
              }, t("renamed"))
          },
          {
            label: t("move"),
            action: () =>
              run(async () => {
                const folder = await App.prompt(t("existing_folder_path_empty_for_root"), current);
                if (folder === null || folder === current) return false;
                await request("/" + item._id, { method: "PATCH", body: { folder } });
                await refresh();
              }, t("moved"))
          },
          { divider: true },
          {
            label: t("delete"),
            danger: true,
            action: () =>
              run(async () => {
                if (!(await App.confirm(t("permanently_delete") + item.name + "?"))) return false;
                await request("/" + item._id, { method: "DELETE" });
                await refresh();
              }, t("deleted"))
          }
        );
        menu = App.actionMenu(menuItems, { label: t("actions") });
        const folder = item.kind === "folder";
        const ext = item.name.includes(".") ? item.name.split(".").pop().toUpperCase() : "";
        const type = folder ? "" : /^[A-Z0-9]{1,4}$/.test(ext) ? ext : "FILE";
        const icon = node(
          "span",
          type,
          "d-flex align-items-center justify-content-center w-45px h-45px flex-shrink-0 rounded-3 fs-8 fw-bold " +
            (folder ? "bg-light-warning text-warning" : "bg-light-primary text-primary")
        );
        if (folder) icon.append(node("i", "", "ki-solid ki-folder fs-2x text-warning"));
        icon.setAttribute("aria-hidden", "true");
        const info = node("div", "", "flex-grow-1 min-w-0 text-break");
        if (folder) title.className = "btn btn-link p-0 text-start text-break fw-bold";
        info.append(
          title,
          node(
            "div",
            (folder ? t("folder") : size(item.bytes)) +
              " · " +
              new Date(item.updatedAt).toLocaleString(document.documentElement.lang || undefined, {
                dateStyle: "medium",
                timeStyle: "short"
              }),
            "text-gray-600 fs-7 mt-1"
          )
        );
        heading.append(icon, info, menu);
        row.append(heading);
        list.append(row);
      }
    }
    filePager = App.ui.remoteTable({
      target: list,
      scrollRoot: scroll,
      mode: "page",
      limit: 10,
      isActive: () => !disposed && host.isConnected,
      query: { folder: current, q: search.value },
      fetchPage: async ({ page, limit, query, signal }) =>
        request("?" + new URLSearchParams({ ...query, page, limit }), { signal }),
      append: appendItems,
      onError: error => {
        if (!disposed && error.name !== "AbortError") show(error.message, true);
      }
    });
    uploader = App.media.upload(zoneElement, { input, maxFiles: 0, maxBytes: 0 });
    uploader.bindAction(upload, { label: App.t("nc.upload_all") });
    upload.after(cancelUpload);
    const changed = message => {
      if (!disposed && (message.id === "*" || message.id === "file-manager"))
        refresh().catch(error => show(error.message, true));
    };
    const reconnect = () => {
      if (!disposed) refresh().catch(error => show(error.message, true));
    };
    App.socket?.on("addons:limits-changed", changed);
    App.socket?.on("connect", reconnect);
    try {
      await filePager.ready;
    } catch (e) {
      show(e.message, true);
    }
    return () => {
      disposed = true;

      filePager.destroy();
      activeUpload?.abort();
      uploader.destroy();
      App.socket?.off("addons:limits-changed", changed);
      App.socket?.off("connect", reconnect);
      if (shareModalElement) {
        shareModal?.hide();
        shareModal?.dispose();
        shareModalElement.remove();
      }
    };
  };
})();
