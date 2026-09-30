/** Load client-only security utility UI for hash-generator. */
(() => {
  const root = document.querySelector('[data-addon-page="hash-generator"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["hash-generator"] = root.dataset.addonRevision;
    return window.SecurityClientTools?.init?.(root, "hash-generator");
  };
  if (window.SecurityClientTools && revisions["hash-generator"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/hash-generator/assets/assets/security-client-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
