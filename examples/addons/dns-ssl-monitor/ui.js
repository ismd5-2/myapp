/** Load DNS / SSL Monitor UI from this addon revision. */
(() => {
  const root = document.querySelector('[data-addon-page="dns-ssl-monitor"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["dns-ssl-monitor"] = root.dataset.addonRevision;
    return window.DnsSslMonitor?.init?.(root);
  };
  if (window.DnsSslMonitor && revisions["dns-ssl-monitor"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/dns-ssl-monitor/assets/assets/dns-ssl-monitor.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
