/** Load developer utility UI for code-formatter. */
(() => {
  const root = document.querySelector('[data-addon-page="code-formatter"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["code-formatter"] = root.dataset.addonRevision;
    return window.DeveloperClientTools?.init?.(root, "code-formatter");
  };
  if (window.DeveloperClientTools && revisions["code-formatter"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/code-formatter/assets/assets/developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
