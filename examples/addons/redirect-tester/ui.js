/** Load the shared Internet Tools UI for redirect-tester. */
(() => {
  const root = document.querySelector('[data-addon-page="redirect-tester"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["redirect-tester"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "redirect-tester");
  };
  if (window.InternetTools && revisions["redirect-tester"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/redirect-tester/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
