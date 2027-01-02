/** Real API & Email Tools composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="api-tools"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "api-tools",
      tools: [
        {
          id: "request-builder",
          name: ["Request Builder", "Request Builder"],
          assets: ["assets/network-developer-tools.js"],
          global: "NetworkDeveloperTools",
          args: ["request-builder"],
          apiBase: "/api/addons/api-tools/request-builder"
        },
        {
          id: "webhook-tester",
          name: ["Webhook Tester", "Webhook Tester"],
          assets: ["assets/network-developer-tools.js"],
          global: "NetworkDeveloperTools",
          args: ["webhook-tester"],
          apiBase: "/api/addons/api-tools/webhook-tester",
          sharePrefix: "/share/webhook/"
        },
        {
          id: "email-tools",
          name: ["Email Tools", "Email Tools"],
          assets: ["assets/network-developer-tools.js"],
          global: "NetworkDeveloperTools",
          args: ["email-tools"],
          apiBase: "/api/addons/api-tools/email-tools"
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/api-tools/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
