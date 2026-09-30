/** Load the shared Internet Tools UI for http-headers. */
(() => {
  const root = document.querySelector('[data-addon-page="http-headers"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["http-headers"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "http-headers");
  };
  if (window.InternetTools && revisions["http-headers"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/http-headers/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
