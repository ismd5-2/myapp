/** Load shared Part 10 share UI for share-clipboard. */
(() => {
  const root = document.querySelector('[data-addon-page="share-clipboard"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["share-clipboard"] = root.dataset.addonRevision;
    return window.ShareItemsTools?.init?.(root, "share-clipboard");
  };
  if (window.ShareItemsTools && revisions["share-clipboard"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/share-clipboard/assets/assets/share-items.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
