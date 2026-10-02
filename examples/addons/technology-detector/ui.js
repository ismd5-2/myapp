/** Load shared Part 8 web-inspection UI for technology-detector. */
(() => {
  const root = document.querySelector('[data-addon-page="technology-detector"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["technology-detector"] = root.dataset.addonRevision;
    return window.WebInspectorTools?.init?.(root, "technology-detector");
  };
  if (window.WebInspectorTools && revisions["technology-detector"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/technology-detector/assets/assets/web-inspector-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
