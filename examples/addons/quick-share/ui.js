/** Real Quick Share composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="quick-share"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "quick-share",
      tools: [
        {
          id: "share-clipboard",
          name: ["Clipboard", "Clipboard"],
          assets: ["assets/share-items.js"],
          global: "ShareItemsTools",
          args: ["share-clipboard"],
          apiBase: "/api/addons/quick-share/share-clipboard",
          sharePrefix: "/share/clipboard/"
        },
        {
          id: "temporary-file-share",
          name: ["File tạm", "Temporary File"],
          assets: ["assets/share-items.js"],
          global: "ShareItemsTools",
          args: ["temporary-file-share"],
          apiBase: "/api/addons/quick-share/temporary-file-share",
          sharePrefix: "/share/temp-file/"
        },
        {
          id: "pastebin",
          name: ["Pastebin", "Pastebin"],
          assets: ["assets/share-items.js"],
          global: "ShareItemsTools",
          args: ["pastebin"],
          apiBase: "/api/addons/quick-share/pastebin",
          sharePrefix: "/share/paste/"
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/quick-share/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
