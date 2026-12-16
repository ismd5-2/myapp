"use strict";
/**
 * Script riêng của trang chủ.
 */
(() => {
  const root = document.querySelector(".portfolio-home");
  if (!root || root.dataset.initialized === "1") return;
  root.dataset.initialized = "1";

  const images = root.querySelectorAll("[data-portfolio-avatar]");
  for (const avatar of images) {
    const fallback = avatar.dataset.avatarFallback;
    if (!fallback || avatar.src.endsWith(fallback)) continue;
    const useFallback = () => {
      avatar.src = fallback;
    };
    if (!avatar.complete) avatar.addEventListener("error", useFallback, { once: true });
    else if (!avatar.naturalWidth) useFallback();
  }

  const reveal = root.querySelectorAll(".reveal");
  if (!reveal.length) return;
  if (!("IntersectionObserver" in window)) {
    reveal.forEach(element => element.classList.add("visible"));
    return;
  }

  const observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("visible");
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.1 }
  );

  reveal.forEach(element => observer.observe(element));
  window.App?.onPageCleanup?.(() => observer.disconnect());
})();
