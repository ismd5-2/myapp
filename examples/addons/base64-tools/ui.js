/** Load the client-only utility UI for base64-tools. */
(() => {
  const root = document.querySelector('[data-addon-page="base64-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.ClientInternetTools?.init?.(root, "base64-tools");
  if (window.ClientInternetTools) return start();
  const script = document.createElement("script");
  script.src = "/js/client-internet-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
