/** Load client-only content/media utility UI for text-tools. */
(() => {
  const root = document.querySelector('[data-addon-page="text-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["text-tools"] = root.dataset.addonRevision;
    return window.ContentMediaTools?.init?.(root, "text-tools");
  };
  if (window.ContentMediaTools && revisions["text-tools"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/text-tools/assets/assets/content-media-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
