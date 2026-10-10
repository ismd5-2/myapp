/** Load addon UI when its page is mounted; no changes to the core router. */
(() => {
  const root = document.querySelector('[data-addon-page="ai-voice-studio"]');
  if (!root || root.dataset.voiceLoader) return;
  root.dataset.voiceLoader = "1";
  const start = () => window.QuangVoiceStudio?.init?.(root);
  if (window.QuangVoiceStudio) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/ai-voice-studio/assets/assets/voice-studio.js";
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
