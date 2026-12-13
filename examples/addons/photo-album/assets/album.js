(() => {
  function gallery(grid, album, base, labels, remove) {
    grid.replaceChildren();
    if (!album.photos.length) {
      const empty = document.createElement("p");
      empty.className = "text-muted mb-0";
      empty.textContent = labels.empty;
      grid.append(empty);
      return () => {};
    }
    const buttons = [];
    const path = photo => base + "/photos/" + photo.id + "/";
    let opener;
    for (const [index, photo] of album.photos.entries()) {
      const tile = document.createElement("div");
      tile.className = "min-w-0";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "photo-album-preview rounded";
      button.dataset.photoIndex = index;
      button.setAttribute("aria-label", photo.name);
      const img = document.createElement("img");
      img.alt = photo.name;
      img.src = path(photo) + "thumbnail";
      img.dataset.original = path(photo) + "view";
      img.decoding = "async";
      img.loading = "lazy";
      button.append(img);
      buttons.push(button);
      const caption = document.createElement("div");
      caption.className = "d-flex align-items-center justify-content-between gap-2 my-1";
      const name = document.createElement("span");
      name.className = "text-truncate";
      name.title = photo.name;
      name.textContent = photo.name;
      caption.append(name);
      if (remove) {
        const action = document.createElement("button");
        action.type = "button";
        action.className = "btn btn-sm btn-icon btn-light-danger";
        action.title = action.ariaLabel = labels.remove + " " + photo.name;
        const icon = document.createElement("i");
        icon.className = "fa-solid fa-trash";
        icon.setAttribute("aria-hidden", "true");
        action.append(icon);
        action.onclick = () => remove(photo);
        caption.append(action);
      }
      tile.append(button, caption);
      grid.append(tile);
    }

    let displayed = 0;
    const viewer = new window.Viewer(grid, {
      className: "photo-album-viewer",
      url: "data-original",
      navbar: false,
      transition: false,
      toolbar: {
        zoomIn: true,
        zoomOut: true,
        reset: true,
        prev: album.photos.length > 1,
        next: album.photos.length > 1,
        download() {
          const link = document.createElement("a");
          link.href = path(album.photos[displayed]) + "download";
          link.download = album.photos[displayed].name;
          document.body.append(link);
          link.click();
          link.remove();
        }
      },
      shown() {
        const download = viewer.viewer.querySelector(".viewer-download");
        download.title = labels.download;
        download.setAttribute("aria-label", labels.download);
        viewer.button.setAttribute("aria-label", labels.close);
      },
      view(event) {
        displayed = event.detail.index;
      },
      hidden() {
        opener?.focus();
      }
    });
    const open = event => {
      const button = event.target.closest("[data-photo-index]");
      if (!button || !buttons.includes(button)) return;
      opener = button;
      viewer.view(Number(button.dataset.photoIndex));
    };
    grid.addEventListener("click", open);
    return () => {
      grid.removeEventListener("click", open);
      viewer.destroy();
    };
  }

  window.QuangITPhotoAlbum = { gallery };

  const root = document.querySelector("[data-album-public]");
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  const select = selector => root.querySelector(selector);
  const base = root.dataset.path;
  let dispose;
  function render(album) {
    if (!album) return;
    select("[data-album-title]").textContent = album.title;
    select("[data-album-count]").textContent = root.dataset.count.replace("{{count}}", album.count);
    select("[data-album-zip]").hidden = !album.count;
    select("[data-album-content]").hidden = false;
    dispose?.();
    dispose = gallery(select("[data-album-grid]"), album, base, {
      empty: root.dataset.empty,
      download: root.dataset.downloadPhoto,
      close: root.dataset.close
    });
  }
  render(JSON.parse(select("[data-album-initial]").textContent));
  const form = select("[data-album-unlock]");
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      const result = await window.App.request(base + "/unlock", {
        method: "POST",
        body: { password: form.elements.password.value }
      });
      form.reset();
      form.hidden = true;
      render(result.data);
    } catch (error) {
      window.App.toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  window.addEventListener("app:page-unloading", () => dispose?.(), { once: true });
})();
