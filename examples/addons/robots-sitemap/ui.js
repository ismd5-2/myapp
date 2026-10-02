/** Load shared Part 8 web-inspection UI for robots-sitemap. */
(() => {
  const root = document.querySelector('[data-addon-page="robots-sitemap"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["robots-sitemap"] = root.dataset.addonRevision;
    return window.WebInspectorTools?.init?.(root, "robots-sitemap");
  };
  if (window.WebInspectorTools && revisions["robots-sitemap"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/robots-sitemap/assets/assets/web-inspector-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
