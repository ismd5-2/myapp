/** Load the shared Internet Tools UI for ssl-checker. */
(() => {
  const root = document.querySelector('[data-addon-page="ssl-checker"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["ssl-checker"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "ssl-checker");
  };
  if (window.InternetTools && revisions["ssl-checker"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/ssl-checker/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
