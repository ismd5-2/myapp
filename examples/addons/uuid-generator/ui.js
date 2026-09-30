/** Load client-only security utility UI for uuid-generator. */
(() => {
  const root = document.querySelector('[data-addon-page="uuid-generator"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["uuid-generator"] = root.dataset.addonRevision;
    return window.SecurityClientTools?.init?.(root, "uuid-generator");
  };
  if (window.SecurityClientTools && revisions["uuid-generator"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/uuid-generator/assets/assets/security-client-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
