/** Load shared Part 8 web-inspection UI for user-agent-parser. */
(() => {
  const root = document.querySelector('[data-addon-page="user-agent-parser"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["user-agent-parser"] = root.dataset.addonRevision;
    return window.WebInspectorTools?.init?.(root, "user-agent-parser");
  };
  if (window.WebInspectorTools && revisions["user-agent-parser"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/user-agent-parser/assets/assets/web-inspector-tools.js";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
