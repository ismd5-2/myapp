/** Load client-only content/media utility UI for markdown-editor. */
(() => {
  const root = document.querySelector('[data-addon-page="markdown-editor"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["markdown-editor"] = root.dataset.addonRevision;
    return window.ContentMediaTools?.init?.(root, "markdown-editor");
  };
  if (window.ContentMediaTools && revisions["markdown-editor"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/markdown-editor/assets/assets/content-media-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
