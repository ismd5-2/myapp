/** Real Developer Toolbox composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="developer-toolbox"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "developer-toolbox",
      tools: [
        {
          id: "url-codec",
          name: ["URL Encode / Decode", "URL Encode / Decode"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["url-codec"]
        },
        {
          id: "json-tools",
          name: ["JSON Tools", "JSON Tools"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["json-tools"]
        },
        {
          id: "base64-tools",
          name: ["Base64", "Base64"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["base64-tools"]
        },
        {
          id: "hash-generator",
          name: ["Hash", "Hash"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["hash-generator"]
        },
        {
          id: "uuid-generator",
          name: ["UUID", "UUID"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["uuid-generator"]
        },
        {
          id: "password-generator",
          name: ["Password", "Password"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["password-generator"]
        },
        {
          id: "jwt-decoder",
          name: ["JWT", "JWT"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["jwt-decoder"]
        },
        {
          id: "timestamp-converter",
          name: ["Timestamp", "Timestamp"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["timestamp-converter"]
        },
        {
          id: "cron-expression",
          name: ["Cron", "Cron"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["cron-expression"]
        },
        {
          id: "regex-tester",
          name: ["Regex", "Regex"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["regex-tester"]
        },
        {
          id: "code-formatter",
          name: ["Code Formatter", "Code Formatter"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["code-formatter"],
          apiBase: "/api/addons/developer-toolbox/code-formatter"
        },
        {
          id: "markdown-editor",
          name: ["Markdown", "Markdown"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["markdown-editor"]
        },
        {
          id: "text-tools",
          name: ["Text Tools", "Text Tools"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["text-tools"]
        },
        {
          id: "user-agent-parser",
          name: ["User-Agent", "User-Agent"],
          assets: ["components/user-agent-parser/assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["user-agent-parser"]
        }
      ]
    });
  if (window.CompositeUtility) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/developer-toolbox/assets/assets/composite-ui.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
