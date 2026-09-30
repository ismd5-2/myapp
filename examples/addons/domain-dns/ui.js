/** Load the shared Internet Tools UI for domain-dns. */
(() => {
  const root = document.querySelector('[data-addon-page="domain-dns"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["domain-dns"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "domain-dns");
  };
  if (window.InternetTools && revisions["domain-dns"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/domain-dns/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
