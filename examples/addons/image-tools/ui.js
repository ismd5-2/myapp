/** Load client-only content/media utility UI for image-tools. */
(() => {
  const root = document.querySelector('[data-addon-page="image-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["image-tools"] = root.dataset.addonRevision;
    return window.ContentMediaTools?.init?.(root, "image-tools");
  };
  if (window.ContentMediaTools && revisions["image-tools"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/image-tools/assets/assets/content-media-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
