(() => {
  const boot = () => {
    const root = document.querySelector('[data-addon-page="food-order"]');
    if (!root || root.dataset.foodReady) return;
    root.dataset.foodReady = "1";
    const revisions = (window.AddonBundleRevisions ||= {});
    const start = () => {
      revisions["food-order"] = root.dataset.addonRevision;
      window.FoodOrderAdmin(root);
    };
    if (window.FoodOrderAdmin && revisions["food-order"] === root.dataset.addonRevision) return start();
    const script = document.createElement("script");
    script.src = "/api/addons/food-order/assets/assets/admin.js";
    script.onload = start;
    document.head.append(script);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
