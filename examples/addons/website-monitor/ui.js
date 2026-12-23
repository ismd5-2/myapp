/** Real Website Monitor: one addon, two internal monitoring tabs. */
(() => {
  const root = document.querySelector('[data-addon-page="website-monitor"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "website-monitor",
      tools: [
        {
          id: "uptime-monitor",
          name: ["Uptime", "Uptime"],
          assets: ["components/uptime-monitor/assets/uptime-monitor.js"],
          global: "UptimeMonitor",
          apiBase: "/api/addons/website-monitor/uptime"
        },
        {
          id: "dns-ssl-monitor",
          name: ["DNS / SSL", "DNS / SSL"],
          assets: ["components/dns-ssl-monitor/assets/dns-ssl-monitor.js"],
          global: "DnsSslMonitor",
          apiBase: "/api/addons/website-monitor/dns-ssl"
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/website-monitor/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
