/** Load the shared Internet Tools UI for ping-tcp. */
(() => {
  const root = document.querySelector('[data-addon-page="ping-tcp"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.InternetTools?.init?.(root, "ping-tcp");
  if (window.InternetTools) return start();
  const script = document.createElement("script");
  script.src = "/js/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
