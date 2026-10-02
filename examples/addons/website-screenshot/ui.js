/** Load Website Screenshot UI from this addon revision. */
(() => {
  const root = document.querySelector('[data-addon-page="website-screenshot"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["website-screenshot"] = root.dataset.addonRevision;
    return window.Part9Tools?.init?.(root, "website-screenshot");
  };
  if (window.Part9Tools && revisions["website-screenshot"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/website-screenshot/assets/assets/part9-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
