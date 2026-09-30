/** Load the client-only utility UI for url-codec. */
(() => {
  const root = document.querySelector('[data-addon-page="url-codec"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.ClientInternetTools?.init?.(root, "url-codec");
  if (window.ClientInternetTools) return start();
  const script = document.createElement("script");
  script.src = "/js/client-internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
