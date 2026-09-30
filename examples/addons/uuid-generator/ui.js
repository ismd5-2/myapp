/** Load client-only security utility UI for uuid-generator. */
(() => {
  const root = document.querySelector('[data-addon-page="uuid-generator"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () => window.SecurityClientTools?.init?.(root, "uuid-generator");
  if (window.SecurityClientTools) return start();
  const script = document.createElement("script");
  script.src = "/js/security-client-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
