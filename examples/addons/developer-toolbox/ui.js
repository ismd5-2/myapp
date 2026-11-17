/** Real Developer Toolbox composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="developer-toolbox"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const start = () =>
    window.DeveloperToolboxWorkbench?.init?.(root, {
      id: "developer-toolbox",
      tools: [
        {
          id: "url-codec",
          category: "web",
          name: ["URL Encode / Decode", "URL Encode / Decode"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["url-codec"]
        },
        {
          id: "json-tools",
          category: "development",
          name: ["JSON Format", "JSON Format"],
          assets: ["assets/json-formatter.js"],
          global: "DeveloperJsonFormatter",
          args: []
        },
        {
          id: "json-minify",
          name: ["JSON Minify", "JSON Minify"],
          category: "development",
          assets: ["assets/json-diff.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["json-minify"]
        },
        {
          id: "json-diff",
          name: ["JSON Diff", "JSON Diff"],
          category: "development",
          assets: ["assets/json-diff.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["json-diff"]
        },
        {
          id: "base64-tools",
          category: "converter",
          name: ["Base64", "Base64"],
          assets: ["components/url-codec/assets/client-internet-tools.js"],
          global: "ClientInternetTools",
          args: ["base64-tools"]
        },
        {
          id: "hash-generator",
          category: "crypto",
          name: ["Hash", "Hash"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["hash-generator"]
        },
        {
          id: "uuid-generator",
          category: "crypto",
          name: ["UUID", "UUID"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["uuid-generator"]
        },
        {
          id: "password-generator",
          category: "crypto",
          name: ["Password", "Password"],
          assets: ["components/hash-generator/assets/security-client-tools.js"],
          global: "SecurityClientTools",
          args: ["password-generator"]
        },
        {
          id: "jwt-decoder",
          name: ["JWT Parser & Verifier", "JWT Parser & Verifier"],
          category: "web",
          assets: ["assets/jwt-verifier.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["jwt-decoder"]
        },
        {
          id: "timestamp-converter",
          category: "converter",
          name: ["Timestamp", "Timestamp"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["timestamp-converter"]
        },
        {
          id: "cron-expression",
          category: "development",
          name: ["Cron", "Cron"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["cron-expression"]
        },
        {
          id: "regex-tester",
          name: ["Regex Tester", "Regex Tester"],
          category: "development",
          assets: ["assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["regex-tester"]
        },
        {
          id: "code-formatter",
          category: "development",
          name: ["Code Formatter", "Code Formatter"],
          assets: ["components/timestamp-converter/assets/developer-tools.js"],
          global: "DeveloperClientTools",
          args: ["code-formatter"],
          apiBase: "/api/addons/developer-toolbox/code-formatter"
        },
        {
          id: "docker-compose",
          name: ["Docker Run → Compose", "Docker Run → Compose"],
          category: "development",
          assets: ["assets/docker-convert.js", "assets/p0-views.js"],
          global: "DeveloperToolboxP0Views",
          args: ["docker-compose"]
        },
        {
          id: "markdown-editor",
          category: "converter",
          name: ["Markdown", "Markdown"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["markdown-editor"]
        },
        {
          id: "text-tools",
          category: "text",
          name: ["Text Tools", "Text Tools"],
          assets: ["components/markdown-editor/assets/content-media-tools.js"],
          global: "ContentMediaTools",
          args: ["text-tools"]
        },
        {
          id: "user-agent-parser",
          category: "web",
          name: ["User-Agent", "User-Agent"],
          assets: ["components/user-agent-parser/assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["user-agent-parser"]
        }
      ]
    });
  if (window.DeveloperToolboxWorkbench) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/developer-toolbox/assets/assets/workbench.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
