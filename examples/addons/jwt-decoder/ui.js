/** Load client-only security utility UI for jwt-decoder. */
(() => {
  const root = document.querySelector('[data-addon-page="jwt-decoder"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["jwt-decoder"] = root.dataset.addonRevision;
    return window.SecurityClientTools?.init?.(root, "jwt-decoder");
  };
  if (window.SecurityClientTools && revisions["jwt-decoder"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/jwt-decoder/assets/assets/security-client-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
