"use strict";

(() => {
  const root = document.documentElement;
  let mode = root.dataset.configuredTheme || "system";
  try {
    const preference = localStorage.getItem("data-bs-theme");
    if (["light", "dark", "system"].includes(preference)) mode = preference;
  } catch {
    // Browsers may deny storage in private or restricted contexts.
  }
  root.setAttribute("data-bs-theme-mode", mode);
  const dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-bs-theme", dark ? "dark" : "light");
})();
