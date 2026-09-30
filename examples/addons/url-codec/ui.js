/** Load the client-only utility UI for url-codec. */
(() => {
  const root = document.querySelector('[data-addon-page="url-codec"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["url-codec"] = root.dataset.addonRevision;
    return window.ClientInternetTools?.init?.(root, "url-codec");
  };
  if (window.ClientInternetTools && revisions["url-codec"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/url-codec/assets/assets/client-internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
