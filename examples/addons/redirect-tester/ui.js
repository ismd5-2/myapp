/** Load the shared Internet Tools UI for redirect-tester. */
(() => {
  const root = document.querySelector('[data-addon-page="redirect-tester"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.InternetTools?.init?.(root, "redirect-tester");
  if (window.InternetTools) return start();
  const script = document.createElement("script");
  script.src = "/js/internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
