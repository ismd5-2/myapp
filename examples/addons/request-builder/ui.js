/** Load shared Part 7 developer-tool UI for request-builder. */
(() => {
  const root = document.querySelector('[data-addon-page="request-builder"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["request-builder"] = root.dataset.addonRevision;
    return window.NetworkDeveloperTools?.init?.(root, "request-builder");
  };
  if (window.NetworkDeveloperTools && revisions["request-builder"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/request-builder/assets/assets/network-developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
