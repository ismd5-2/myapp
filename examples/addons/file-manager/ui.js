(() => {
  const root = document.querySelector('[data-addon-page="file-manager"]');
  if (!root || root.dataset.fileReady) return;
  root.dataset.fileReady = "1";
  const revisions = (window.AddonBundleRevisions ||= {});
  const start = () => {
    revisions["file-manager"] = root.dataset.addonRevision;
    const mounting = window.FileManager(root);
    const cleanup = () => {
      window.removeEventListener("app:page-unloading", cleanup);
      mounting.then(dispose => dispose?.());
    };
    window.addEventListener("app:page-unloading", cleanup);
  };
  if (window.FileManager && revisions["file-manager"] === root.dataset.addonRevision) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/file-manager/assets/assets/file-manager.js";
  script.onload = start;
  document.head.append(script);
})();
