/** Load shared Part 10 share UI for temporary-file-share. */
(() => {
  const root = document.querySelector('[data-addon-page="temporary-file-share"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["temporary-file-share"] = root.dataset.addonRevision;
    return window.ShareItemsTools?.init?.(root, "temporary-file-share");
  };
  if (window.ShareItemsTools && revisions["temporary-file-share"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/temporary-file-share/assets/assets/share-items.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
