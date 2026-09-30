/** Load the persistent Uptime Monitor UI. */
(() => {
  const root = document.querySelector('[data-addon-page="uptime-monitor"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["uptime-monitor"] = root.dataset.addonRevision;
    return window.UptimeMonitor?.init?.(root);
  };
  if (window.UptimeMonitor && revisions["uptime-monitor"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/uptime-monitor/assets/assets/uptime-monitor.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
