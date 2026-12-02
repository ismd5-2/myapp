(() => {
  function boot() {
    const root = document.querySelector('[data-addon-page="website-crawler"]');
    if (!root || root.dataset.crawlerLoader) return;
    root.dataset.crawlerLoader = "1";
    if (window.QuangWebsiteCrawler?.version === "1.3.0") return window.QuangWebsiteCrawler.init(root);
    const script = document.createElement("script");
    script.src = "/api/addons/website-crawler/assets/assets/crawler.js?v=1.3.0";
    script.addEventListener("load", () => window.QuangWebsiteCrawler?.init(root), { once: true });
    document.head.append(script);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
