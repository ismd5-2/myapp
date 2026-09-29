(() => {
 const root = document.querySelector('[data-addon-page="file-manager"]');
 if (!root || root.dataset.fileReady) return;
 root.dataset.fileReady = "1";
 if (window.FileManager) return window.FileManager(root);
 const script = document.createElement("script");
 script.src = "/js/file-manager.js";
 script.onload = () => window.FileManager(root);
 document.head.append(script);
})();
