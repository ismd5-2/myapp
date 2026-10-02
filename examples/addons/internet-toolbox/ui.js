/** Load Internet Toolbox dashboard UI. */
(() => {
  const root = document.querySelector('[data-addon-page="internet-toolbox"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["internet-toolbox"] = root.dataset.addonRevision;
    return window.InternetToolbox?.init?.(root);
  };
  if (window.InternetToolbox && revisions["internet-toolbox"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/internet-toolbox/assets/assets/internet-toolbox.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
