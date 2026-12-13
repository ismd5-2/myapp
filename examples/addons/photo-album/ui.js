(() => {
  const App = window.App;
  const root = document.querySelector('[data-addon-page="photo-album"]');
  if (!root) return;
  const assets = "/api/addons/photo-album/assets/assets/";
  const base = "/api/addons/photo-album/albums";
  const MAX_BYTES = 10 * 1024 * 1024;
  let loaded = false;

  App.mountAddon(root, async ctx => {
    const { t } = ctx;
    const find = selector => root.querySelector(selector);
    const detail = find("[data-album-detail]");
    const create = find("[data-album-create]");
    const picker = find("[data-album-select]");
    const upload = find("[data-album-upload]");
    const sharing = find("[data-album-share]");
    const grid = find("[data-album-grid]");
    const progress = find("[data-album-progress]");
    const password = sharing.elements.password;
    const ids = new WeakMap();
    let albums = [];
    let active = null;
    let busy = false;
    let disposeGallery;

    const load = file =>
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = assets + file + "?revision=" + encodeURIComponent(root.dataset.addonRevision || "");
        script.onload = () => {
          script.remove();
          resolve();
        };
        script.onerror = () => {
          script.remove();
          reject(new Error(t("error.viewer")));
        };
        document.head.append(script);
      });
    const request = async (path = "", options) => (await ctx.request(base + path, options)).data;
    const path = () => "/" + active.id;
    const names = {
      empty: t("empty"),
      download: t("downloadPhoto"),
      close: t("closeViewer"),
      remove: t("deletePhoto")
    };

    function toast(error) {
      if (ctx.isActive() && error.name !== "AbortError") App.toast(error.message, true);
    }

    async function run(action) {
      if (busy || !ctx.isActive()) return;
      busy = true;
      for (const control of root.querySelectorAll("[data-album-manager] button[type=submit], [data-album-select]"))
        control.disabled = true;
      try {
        await action();
      } catch (error) {
        toast(error);
      } finally {
        busy = false;
        if (ctx.isActive())
          for (const control of root.querySelectorAll("[data-album-manager] button[type=submit], [data-album-select]"))
            control.disabled = false;
      }
    }

    function passwordField() {
      const show = sharing.elements.passwordMode.value === "set";
      password.required = show;
      if (!show) password.value = "";
      find("[data-album-password-field]").hidden = !show;
    }

    function albumMenu() {
      return App.actionMenu(
        [
          {
            label: t("rename"),
            action: () =>
              run(async () => {
                const title = await App.prompt(t("rename"), active.title);
                if (title == null || !ctx.isActive()) return;
                await refresh(await request(path(), { method: "PATCH", body: { title } }));
                App.toast(t("saved"));
              })
          },
          { divider: true },
          {
            label: t("deleteAlbum"),
            danger: true,
            action: () =>
              run(async () => {
                if (!(await App.confirm(t("confirmAlbum"))) || !ctx.isActive()) return;
                await request(path(), { method: "DELETE" });
                await refresh();
                App.toast(t("deleted"));
              })
          }
        ],
        { label: t("actions") }
      );
    }

    function draw(album) {
      const different = active?.id !== album?.id;
      active = album;
      detail.hidden = !album;
      disposeGallery?.();
      disposeGallery = null;
      if (!album) return;
      picker.value = album.id;
      find("[data-album-title]").textContent = album.title;
      find("[data-album-count]").textContent = t("count", { count: album.count });
      const zip = find("[data-album-zip]");
      zip.hidden = !album.count;
      zip.href = base + path() + "/download";
      find("[data-album-menu]").replaceChildren(albumMenu());
      if (different) {
        find("[data-album-share-panel]").open = false;
        upload.reset();
      }
      sharing.reset();
      sharing.elements.slug.value = album.slug;
      passwordField();
      const link = find("[data-album-share-link]");
      link.hidden = find("[data-album-copy]").hidden = find("[data-album-unshare]").hidden = !album.slug;
      link.removeAttribute("href");
      link.textContent = "";
      if (album.slug) {
        link.href = "/share/album/" + album.slug;
        link.textContent = link.href;
      }
      find("[data-album-share-state]").textContent = t(
        album.slug ? (album.protected ? "protected" : "linkAccess") : "private"
      );
      disposeGallery = window.QuangITPhotoAlbum.gallery(grid, album, base + path(), names, photo =>
        run(async () => {
          if (!(await App.confirm(t("confirmPhoto", { name: photo.name }))) || !ctx.isActive()) return;
          draw(await request(path() + "/photos/" + photo.id, { method: "DELETE" }));
          App.toast(t("deleted"));
        })
      );
    }

    async function refresh(selected) {
      albums = await request();
      picker.replaceChildren(...albums.map(album => new Option(album.title, album.id)));
      find("[data-album-picker]").hidden = !albums.length;
      draw(selected || (albums[0] && (await request("/" + albums[0].id))));
    }

    async function sendPhoto(album, file) {
      if (file.size > MAX_BYTES) throw new Error(t("error.photoLimit"));
      if (!ids.has(file)) {
        const bytes = crypto.getRandomValues(new Uint8Array(12));
        ids.set(file, Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""));
      }
      const response = await fetch(base + "/" + album + "/photos", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/octet-stream",
          "X-CSRF-Token": App.csrfToken(),
          "X-Photo-Id": ids.get(file),
          "X-Photo-Name": encodeURIComponent(file.name)
        },
        body: file
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.status)
        throw new Error(result?.message || (response.status === 413 ? t("error.photoLimit") : t("error.upload")));
      return result.data;
    }

    ctx.onCleanup(() => disposeGallery?.());
    try {
      if (!loaded && (!window.Viewer || !window.QuangITPhotoAlbum)) {
        await load("viewer.min.js");
        await load("album.js");
      }
      loaded = true;
      if (!ctx.isActive()) return;
      await refresh();
    } catch (error) {
      toast(error);
      return;
    }

    ctx.listen(create, "submit", event => {
      event.preventDefault();
      return run(async () => {
        const album = await request("", { method: "POST", body: { title: create.elements.title.value } });
        create.reset();
        await refresh(album);
        App.toast(t("created"));
      });
    });
    ctx.listen(picker, "change", () => run(async () => draw(await request("/" + picker.value))));
    ctx.listen(upload, "submit", event => {
      event.preventDefault();
      return run(async () => {
        const files = Array.from(upload.elements.photos.files);
        let latest = active;
        let done = 0;
        try {
          for (const file of files) {
            if (!ctx.isActive()) return;
            progress.textContent = t("uploading", { current: done + 1, total: files.length });
            latest = await sendPhoto(latest.id, file);
            done++;
          }
          upload.reset();
          App.toast(t("uploaded", { count: done }));
        } catch (error) {
          if (done) error.message = t("uploadPartial", { count: done }) + " " + error.message;
          throw error;
        } finally {
          progress.textContent = "";
          if (ctx.isActive() && done) draw(latest);
        }
      });
    });
    ctx.listen(sharing.elements.passwordMode, "change", passwordField);
    ctx.listen(sharing, "submit", event => {
      event.preventDefault();
      return run(async () => {
        const body = Object.fromEntries(new FormData(sharing));
        password.value = "";
        draw(await request(path() + "/share", { method: "PUT", body }));
        App.toast(t("saved"));
      });
    });
    ctx.listen(find("[data-album-copy]"), "click", () => App.copyText(find("[data-album-share-link]").href));
    ctx.listen(find("[data-album-unshare]"), "click", () =>
      run(async () => {
        if (!(await App.confirm(t("confirmUnshare"))) || !ctx.isActive()) return;
        draw(await request(path() + "/share", { method: "DELETE" }));
        App.toast(t("saved"));
      })
    );
  });
})();
