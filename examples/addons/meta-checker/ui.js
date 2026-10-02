/** Load shared Part 8 web-inspection UI for meta-checker. */
(() => {
  const root = document.querySelector('[data-addon-page="meta-checker"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["meta-checker"] = root.dataset.addonRevision;
    return window.WebInspectorTools?.init?.(root, "meta-checker");
  };
  if (window.WebInspectorTools && revisions["meta-checker"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/meta-checker/assets/assets/web-inspector-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
