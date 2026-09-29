/** Load the shared Internet Tools UI for http-status. */
(() => {
  const root = document.querySelector('[data-addon-page="http-status"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.InternetTools?.init?.(root, "http-status");
  if (window.InternetTools) return start();
  const script = document.createElement("script");
  script.src = "/js/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
