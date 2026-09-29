/** Lists globally available addons and opens them for the current account. */
(() => {
  function init() {
    const root = document.querySelector("[data-addon-catalog]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const list = root.querySelector("[data-addon-list]");
    const vi = root.dataset.lang === "vi";
    const text = (vn, en) => (vi ? vn : en);

    App.request("/api/addons")
      .then(response => {
        if (!root.isConnected) return;
        const items = response.data || [];

        if (!items.length) {
          list.textContent = text("Chưa có tiện ích nào khả dụng.", "No utilities are available.");
          return;
        }

        for (const item of items) {
          const col = document.createElement("div");
          col.className = "col-md-6 col-xl-4";

          const card = document.createElement("article");
          card.className = "card card-body h-100";

          const title = document.createElement("h2");
          title.className = "fs-4";
          title.textContent = item.name;

          const description = document.createElement("p");
          description.className = "text-gray-700";
          description.textContent = item.description;

          const actions = document.createElement("div");
          actions.className = "d-flex flex-wrap align-items-center gap-3 mt-auto";

          const link = document.createElement("a");
          link.className = "btn btn-sm btn-primary";
          link.href = "/addons/" + encodeURIComponent(item.id);
          link.textContent = text("Mở tiện ích", "Open utility");

          if (item.userEnabled === true) {
            const badge = document.createElement("span");
            badge.className = "badge badge-light-success";
            badge.textContent = text("Đang ở menu nhanh", "In quick menu");
            actions.append(badge);
          }

          actions.append(link);
          card.append(title, description, actions);
          col.append(card);
          list.append(col);
        }
      })
      .catch(error => {
        list.textContent = error.message;
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
