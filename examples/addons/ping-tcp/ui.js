/** Load the shared Internet Tools UI for ping-tcp. */
(() => {
  const root = document.querySelector('[data-addon-page="ping-tcp"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["ping-tcp"] = root.dataset.addonRevision;
    return window.InternetTools?.init?.(root, "ping-tcp");
  };
  if (window.InternetTools && revisions["ping-tcp"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/ping-tcp/assets/assets/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
