/** Metronic form uses addon-scoped i18n, CSRF, and private authenticated API. */
(() => {
  function csrf() {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : document.querySelector('meta[name="csrf-token"]')?.content || "";
  }

  async function init(root) {
    if (!root || root.dataset.voiceStudioReady) return;
    root.dataset.voiceStudioReady = "1";
    const t = key => App.addonT(root, key);
    const form = root.querySelector("[data-voice-form]");
    const select = form.elements.namedItem("voice");
    const generate = form.querySelector('[type="submit"]');
    const player = root.querySelector("[data-voice-player]");
    const download = root.querySelector("[data-voice-download]");
    const status = root.querySelector("[data-voice-status]");
    const counter = root.querySelector("[data-voice-count]");
    const text = form.elements.namedItem("input");
    let objectUrl = "";

    text.addEventListener("input", () => {
      counter.textContent = String(text.value.length) + "/20000";
    });

    try {
      const response = await fetch("/api/addons/ai-voice-studio/voices", { credentials: "same-origin" });
      const json = await response.json();
      if (!response.ok || !json.data?.voices?.length) throw new Error("tts_unavailable");
      select.replaceChildren();
      json.data.voices.forEach(voice => {
        const option = document.createElement("option");
        option.value = voice.id;
        option.textContent = voice.name;
        if (voice.id === "diem_trinh") option.selected = true;
        select.append(option);
      });
    } catch (_) {
      status.textContent = t("status.unavailable");
      generate.disabled = true;
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const input = text.value.trim();
      if (!input || input.length > 20000) return App.toast(t("status.invalid"), true);
      generate.disabled = true;
      status.textContent = t("status.generating");
      try {
        const response_format = form.elements.namedItem("response_format").value;
        const response = await fetch("/api/addons/ai-voice-studio/speech", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf() },
          body: JSON.stringify({
            input,
            voice: select.value,
            speed: Number(form.elements.namedItem("speed").value),
            response_format
          })
        });
        if (!response.ok) throw new Error("tts_unavailable");
        const blob = await response.blob();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(blob);
        player.src = objectUrl;
        player.hidden = false;
        download.href = objectUrl;
        download.download = "quangit-voice." + response_format;
        download.hidden = false;
        status.textContent = t("status.ready");
        App.toast(t("status.ready"));
      } catch (_) {
        status.textContent = t("status.unavailable");
        App.toast(t("status.unavailable"), true);
      } finally {
        generate.disabled = false;
      }
    });
    window.addEventListener(
      "pagehide",
      () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      },
      { once: true }
    );
  }

  window.QuangVoiceStudio = { init };
})();
