/** Load developer utility UI for regex-tester. */
(() => {
  const root = document.querySelector('[data-addon-page="regex-tester"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["regex-tester"] = root.dataset.addonRevision;
    return window.DeveloperClientTools?.init?.(root, "regex-tester");
  };
  if (window.DeveloperClientTools && revisions["regex-tester"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/regex-tester/assets/assets/developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
