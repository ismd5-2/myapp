"use strict";

(() => {
  const loader = document.querySelector(".page-loader");
  const warning = loader?.querySelector("[data-page-loader-error]");
  if (!warning) return;

  let timer;
  function stop() {
    clearTimeout(timer);
    warning.hidden = true;
  }

  function start() {
    stop();
    timer = setTimeout(() => {
      if (loader.classList.contains("show")) warning.hidden = false;
    }, 12_000);
  }

  warning.querySelector('[data-page-loader-action="reload"]').addEventListener("click", () => location.reload());
  warning.querySelector('[data-page-loader-action="wait"]').addEventListener("click", start);
  window.AppPageLoader = { start, stop };
  if (loader.classList.contains("show")) start();
})();
