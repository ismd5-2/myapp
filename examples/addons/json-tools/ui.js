/** Load the client-only utility UI for json-tools. */
(() => {
  const root = document.querySelector('[data-addon-page="json-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["json-tools"] = root.dataset.addonRevision;
    return window.ClientInternetTools?.init?.(root, "json-tools");
  };
  if (window.ClientInternetTools && revisions["json-tools"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/json-tools/assets/assets/client-internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
