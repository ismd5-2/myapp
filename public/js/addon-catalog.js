/** Lists only enabled addons the signed-in account is allowed to open. */
(() => {
  const root = document.querySelector("[data-addon-catalog]");
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  const list = root.querySelector("[data-addon-list]"),
    vi = root.dataset.lang === "vi";
  App.request("/api/addons")
    .then(response => {
      if (!root.isConnected) return;
      if (!response.data.length) {
        list.textContent = vi
          ? "Chưa có addon nào được bật cho tài khoản của bạn."
          : "No addons are enabled for your account.";
        return;
      }
      for (const item of response.data) {
        const col = document.createElement("div");
        col.className = "col-md-6 col-xl-4";
        const card = document.createElement("article");
        card.className = "card card-body h-100";
        const title = document.createElement("h2");
        title.className = "fs-4";
        title.textContent = item.name;
        const description = document.createElement("p");
        description.textContent = item.description;
        const link = document.createElement("a");
        link.className = "btn btn-sm btn-primary align-self-start";
        link.href = "/addons/" + encodeURIComponent(item.id);
        link.textContent = vi ? "Mở addon" : "Open addon";
        card.append(title, description, link);
        col.append(card);
        list.append(col);
      }
    })
    .catch(error => {
      list.textContent = error.message;
    });
})();
