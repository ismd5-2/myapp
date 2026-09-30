/** Load the persistent Uptime Monitor UI. */
(() => {
  const root = document.querySelector('[data-addon-page="uptime-monitor"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.UptimeMonitor?.init?.(root);
  if (window.UptimeMonitor) return start();
  const script = document.createElement("script");
  script.src = "/js/uptime-monitor.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
