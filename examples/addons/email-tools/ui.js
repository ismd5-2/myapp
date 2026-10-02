/** Load shared Part 7 developer-tool UI for email-tools. */
(() => {
  const root = document.querySelector('[data-addon-page="email-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["email-tools"] = root.dataset.addonRevision;
    return window.NetworkDeveloperTools?.init?.(root, "email-tools");
  };
  if (window.NetworkDeveloperTools && revisions["email-tools"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/email-tools/assets/assets/network-developer-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
