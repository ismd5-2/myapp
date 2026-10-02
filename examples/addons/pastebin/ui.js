/** Load shared Part 10 share UI for pastebin. */
(() => {
  const root = document.querySelector('[data-addon-page="pastebin"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions.pastebin = root.dataset.addonRevision;
    return window.ShareItemsTools?.init?.(root, "pastebin");
  };
  if (window.ShareItemsTools && revisions.pastebin === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/pastebin/assets/assets/share-items.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
