/** Load Website Source Viewer UI from this addon revision. */
(() => {
  const root = document.querySelector('[data-addon-page="source-viewer"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["source-viewer"] = root.dataset.addonRevision;
    return window.Part9Tools?.init?.(root, "source-viewer");
  };
  if (window.Part9Tools && revisions["source-viewer"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/source-viewer/assets/assets/part9-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
