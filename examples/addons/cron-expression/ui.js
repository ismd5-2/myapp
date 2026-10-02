/** Load developer utility UI for cron-expression. */
(() => {
  const root = document.querySelector('[data-addon-page="cron-expression"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["cron-expression"] = root.dataset.addonRevision;
    return window.DeveloperClientTools?.init?.(root, "cron-expression");
  };
  if (window.DeveloperClientTools && revisions["cron-expression"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/cron-expression/assets/assets/developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
