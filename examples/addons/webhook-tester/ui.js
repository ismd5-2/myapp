/** Load shared Part 7 developer-tool UI for webhook-tester. */
(() => {
  const root = document.querySelector('[data-addon-page="webhook-tester"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["webhook-tester"] = root.dataset.addonRevision;
    return window.NetworkDeveloperTools?.init?.(root, "webhook-tester");
  };
  if (window.NetworkDeveloperTools && revisions["webhook-tester"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/webhook-tester/assets/assets/network-developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
