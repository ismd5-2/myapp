"use strict";

// Optional diagnostics for the isolated Chrome regression workflow.
// No request bodies, cookies, secrets, or page HTML are recorded.
module.exports = (page, label) => {
  if (process.env.CI_BROWSER_DIAG !== "1") return page;
  for (const method of ["waitForFunction", "waitForSelector", "waitForResponse"]) {
    const original = page[method].bind(page);
    page[method] = async (...args) => {
      const caller = new Error().stack?.split("\n").slice(2, 5).join(" | ") || "unknown";
      try {
        return await original(...args);
      } catch (error) {
        let state;
        try {
          state = await page.evaluate(() => ({
            pathname: location.pathname,
            search: location.search,
            pageLoader: !!document.querySelector(".page-loader.show"),
            adminView: document.querySelector("[data-admin-view]")?.dataset.adminView,
            appToast: document.querySelector("[data-app-toast]")?.textContent?.slice(0, 120) || "",
            swalVisible: !!document.querySelector('.swal2-popup:not([style*="display: none"])')
          }));
        } catch {
          state = { navigationInProgress: true };
        }
        console.log("BROWSER_WAIT_DIAG", JSON.stringify({ label, method, caller, state, error: error.name }));
        throw error;
      }
    };
  }
  return page;
};
