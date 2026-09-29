/** Opening an addon opts it into the current user's quick-access Utilities submenu. */
(() => {
  const root = document.querySelector("[data-addon-page]");
  if (!root || root.dataset.preferenceReady) return;
  root.dataset.preferenceReady = "1";

  const id = root.dataset.addonPage;
  App.request("/api/addons/" + encodeURIComponent(id) + "/enabled", {
    method: "POST",
    body: { enabled: true }
  })
    .then(() => window.dispatchEvent(new CustomEvent("addons:changed")))
    .catch(() => {});
})();
