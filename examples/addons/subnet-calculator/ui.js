/** Load IP / Subnet Calculator UI from this addon revision. */
(() => {
  const root = document.querySelector('[data-addon-page="subnet-calculator"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["subnet-calculator"] = root.dataset.addonRevision;
    return window.Part9Tools?.init?.(root, "subnet-calculator");
  };
  if (window.Part9Tools && revisions["subnet-calculator"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/subnet-calculator/assets/assets/part9-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
