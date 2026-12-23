/** Async jobs use the shared authenticated socket; HTTP loads/reconciles once. */
(() => {
  async function init(root) {
    if (!root || root.dataset.voiceStudioReady) return;
    root.dataset.voiceStudioReady = "1";
    const t = key => App.addonT(root, key);
    const form = root.querySelector("[data-voice-form]");
    const text = form.elements.namedItem("input");
    const select = form.elements.namedItem("voice");
    const button = form.querySelector('[type="submit"]');
    const status = root.querySelector("[data-voice-status]");
    const list = root.querySelector("[data-voice-jobs]");
    const base = "/api/addons/ai-voice-studio";
    const jobs = new Map();
    const pendingEvents = new Map();
    const controller = new AbortController();
    let syncing = false,
      disposed = false;
    async function api(path, body) {
      const csrf = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
      const response = await fetch(base + path, {
        credentials: "same-origin",
        signal: controller.signal,
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf ? decodeURIComponent(csrf[1]) : "" },
        body: body ? JSON.stringify(body) : undefined
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.message);
      return json.data;
    }
    function render() {
      if (disposed) return;
      const completed = new Map(
        [...list.children].filter(node => node.dataset.completed).map(node => [node.dataset.job, node])
      );
      list.replaceChildren();
      for (const job of [...jobs.values()].sort((a, b) => b.id.localeCompare(a.id))) {
        if (job.status === "completed" && completed.has(job.id)) {
          list.append(completed.get(job.id));
          continue;
        }
        const row = document.createElement("div");
        row.dataset.job = job.id;
        if (job.status === "completed") row.dataset.completed = "1";
        row.className = "border rounded p-4 mb-3";
        const label = document.createElement("div");
        label.className = "fs-7 mb-2";
        label.textContent =
          job.id.slice(-8) + " · " + t("jobs." + job.status) + " · " + job.completedChunks + "/" + job.totalChunks;
        row.append(label);
        const progress = document.createElement("progress");
        progress.className = "w-100";
        progress.max = 100;
        progress.value = job.progress || 0;
        progress.setAttribute("aria-label", t("jobs.progress"));
        row.append(progress);
        if (job.status === "completed") {
          const audio = document.createElement("audio");
          audio.controls = true;
          audio.preload = "none";
          audio.className = "w-100 mt-3";
          audio.src = base + "/jobs/" + job.id + "/audio";
          const link = document.createElement("a");
          link.className = "btn btn-sm btn-light-primary mt-3";
          link.href = audio.src;
          link.textContent = t("form.download");
          row.append(audio, link);
        } else if (["queued", "running", "failed", "cancelled"].includes(job.status)) {
          const action = ["queued", "running"].includes(job.status) ? "cancel" : "resume";
          const actionButton = document.createElement("button");
          actionButton.className = "btn btn-sm btn-light mt-3";
          actionButton.textContent = t("jobs." + action);
          actionButton.addEventListener("click", async () => {
            if (action === "cancel" && !(await App.confirm(t("jobs.confirmCancel")))) return;
            actionButton.disabled = true;
            try {
              const value = await api("/jobs/" + job.id + "/" + action, {});
              jobs.set(value.id, value);
              render();
            } catch (_) {
              App.toast(t("status.unavailable"), true);
              actionButton.disabled = false;
            }
          });
          row.append(actionButton);
        }
        const expiry = document.createElement("div");
        expiry.className = "text-muted fs-8 mt-2";
        expiry.textContent = t("jobs.expires") + " " + new Date(job.expiresAt).toLocaleString();
        row.append(expiry);
        list.append(row);
      }
    }
    const onJob = value => {
      if (disposed || (jobs.get(value.id)?.revision ?? -1) > (value.revision ?? 0)) return;
      if (syncing) {
        if ((pendingEvents.get(value.id)?.revision ?? -1) <= (value.revision ?? 0)) pendingEvents.set(value.id, value);
      } else {
        jobs.set(value.id, value);
        render();
      }
    };
    async function sync() {
      if (syncing || disposed) return;
      syncing = true;
      try {
        const rows = await api("/jobs");
        if (disposed) return;
        jobs.clear();
        rows.forEach(row => jobs.set(row.id, row));
        pendingEvents.forEach(row => {
          if ((jobs.get(row.id)?.revision ?? -1) <= (row.revision ?? 0)) jobs.set(row.id, row);
        });
        pendingEvents.clear();
        render();
      } catch (_) {
        if (!disposed) App.toast(t("status.unavailable"), true);
      } finally {
        syncing = false;
      }
    }
    const socket = App.socket;
    socket?.on("addon:ai-voice-studio:job", onJob);
    socket?.on("connect", sync);
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      controller.abort();
      socket?.off("addon:ai-voice-studio:job", onJob);
      socket?.off("connect", sync);
      observer.disconnect();
      window.removeEventListener("pagehide", cleanup);
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("pagehide", cleanup, { once: true });
    text.addEventListener(
      "input",
      () => {
        root.querySelector("[data-voice-count]").textContent = text.value.length + "/200000";
      },
      { signal: controller.signal }
    );
    const retry = form.querySelector("[data-retry-voices]");
    async function loadVoices() {
      retry.hidden = true;
      button.disabled = select.disabled = true;
      select.replaceChildren(new Option(t("status.loading"), ""));
      try {
        const data = await api("/voices");
        if (disposed) return;
        if (!data.voices?.length) throw new Error(t("status.noVoices"));
        select.replaceChildren(
          ...data.voices.map(voice => new Option(voice.name, voice.id, false, voice.id === "diem_trinh"))
        );
        if (select.selectedIndex < 0) select.selectedIndex = 0;
        button.disabled = select.disabled = false;
        status.textContent = t("status.idle");
      } catch (_) {
        if (disposed) return;
        status.textContent = t("status.unavailable");
        select.replaceChildren(new Option(t("status.noVoices"), ""));
        retry.hidden = false;
      }
    }
    retry.addEventListener("click", loadVoices, { signal: controller.signal });
    void loadVoices();
    void sync();
    form.addEventListener(
      "submit",
      async event => {
        event.preventDefault();
        if (button.disabled || !select.value) return;
        if (!text.value.trim() || text.value.length > 200000) return App.toast(t("status.invalid"), true);
        button.disabled = true;
        try {
          const job = await api("/jobs", {
            input: text.value,
            voice: select.value,
            speed: Number(form.elements.namedItem("speed").value),
            response_format: form.elements.namedItem("response_format").value
          });
          jobs.set(job.id, job);
          render();
          status.textContent = t("jobs.queued");
          App.toast(t("jobs.queued"));
        } catch (_) {
          if (!disposed) App.toast(t("status.unavailable"), true);
        } finally {
          button.disabled = false;
        }
      },
      { signal: controller.signal }
    );
  }
  window.QuangVoiceStudio = { init };
})();
