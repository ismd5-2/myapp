/** Load the host-provided QR Studio UI only while the installed addon page is mounted. */
(() => {
  const root = document.querySelector('[data-addon-page="qr-studio"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.QrStudio?.init?.(root);
  if (window.QrStudio) return start();
  const script = document.createElement("script");
  script.src = "/js/qr-studio.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
