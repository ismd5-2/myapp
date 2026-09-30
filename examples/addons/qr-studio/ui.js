/** Load the host-provided QR Studio UI only while the installed addon page is mounted. */
(() => {
  const root = document.querySelector('[data-addon-page="qr-studio"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["qr-studio"] = root.dataset.addonRevision;
    return window.QrStudio?.init?.(root);
  };
  if (window.QrStudio && revisions["qr-studio"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/qr-studio/assets/assets/qr-studio.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
