/** Load the shared Internet Tools UI for http-status. */
(() => {
  const root = document.querySelector('[data-addon-page="http-status"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["http-status"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "http-status");
  };
  if (window.InternetTools && revisions["http-status"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/http-status/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
