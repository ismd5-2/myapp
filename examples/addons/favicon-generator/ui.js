/** Load client-only content/media utility UI for favicon-generator. */
(() => {
  const root = document.querySelector('[data-addon-page="favicon-generator"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["favicon-generator"] = root.dataset.addonRevision;
    return window.ContentMediaTools?.init?.(root, "favicon-generator");
  };
  if (window.ContentMediaTools && revisions["favicon-generator"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/favicon-generator/assets/assets/content-media-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
