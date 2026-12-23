/** Real Media & QR Studio composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="media-studio"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "media-studio",
      tools: [
        {
          id: "image-tools",
          name: ["Xử lý ảnh", "Image Tools"],
          assets: ["assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["image-tools"]
        },
        {
          id: "favicon-generator",
          name: ["Favicon", "Favicon"],
          assets: ["assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["favicon-generator"]
        },
        {
          id: "qr-studio",
          name: ["Tạo QR", "QR Studio"],
          assets: ["assets/qr-studio.js"],
          global: "QrStudio",
          apiBase: "/api/addons/media-studio/qr",
          assetBase: "/api/addons/media-studio/assets/assets",
          sharePrefix: "/share/qr/"
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/media-studio/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
