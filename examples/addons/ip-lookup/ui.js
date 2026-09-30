/** Load the shared Internet Tools UI for ip-lookup. */
(() => {
  const root = document.querySelector('[data-addon-page="ip-lookup"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["ip-lookup"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "ip-lookup");
  };
  if (window.InternetTools && revisions["ip-lookup"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/ip-lookup/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
