/** Load developer utility UI for timestamp-converter. */
(() => {
  const root = document.querySelector('[data-addon-page="timestamp-converter"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["timestamp-converter"] = root.dataset.addonRevision;
    return window.DeveloperClientTools?.init?.(root, "timestamp-converter");
  };
  if (window.DeveloperClientTools && revisions["timestamp-converter"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/timestamp-converter/assets/assets/developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
