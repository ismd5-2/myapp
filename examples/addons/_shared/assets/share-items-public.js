/** Public viewer for Part 10 temporary shares and pastebin. */
(() => {
  function init() {
    const root = document.querySelector("[data-public-share-item]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const addon = root.dataset.addon;
    const slug = root.dataset.slug;
    const protectedShare = root.dataset.protected === "true";
    const unlockForm = root.querySelector("[data-unlock]");
    const content = root.querySelector("[data-content]");
    const title = root.querySelector("[data-title]");
    const meta = root.querySelector("[data-meta]");
    const kind = root.querySelector("[data-kind]");
    const textWrap = root.querySelector("[data-text-wrap]");
    const textNode = root.querySelector("[data-text]");
    const plainText = root.querySelector("[data-plain-text]");
    const richText = root.querySelector("[data-rich-text]");
    const fileWrap = root.querySelector("[data-file-wrap]");
    const filename = root.querySelector("[data-filename]");
    const fileMeta = root.querySelector("[data-file-meta]");
    const download = root.querySelector("[data-download]");
    let password = "";
    let current = null;

    const route = addon === "share-clipboard" ? "clipboard" : addon === "temporary-file-share" ? "temp-file" : "paste";
    const base = "/share/" + route + "/" + encodeURIComponent(slug);
    const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || "";

    function size(bytes) {
      const value = Number(bytes || 0);
      if (value < 1024) return value + " B";
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
      return (value / 1024 / 1024).toFixed(2) + " MiB";
    }

    async function post(path, body) {
      const response = await fetch(base + path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrf() },
        body: JSON.stringify(body || {})
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json.status !== true) throw new Error(json?.message || "Request failed");
      return json.data;
    }

    function appendHighlighted(target, value, language) {
      target.replaceChildren();
      const text = String(value || "");
      if (!["json", "javascript", "js", "css", "html"].includes(String(language || "").toLowerCase())) {
        target.textContent = text;
        return;
      }

      const pattern =
        /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\b(?:true|false|null|const|let|var|function|return|if|else|for|while|async|await|class|new|import|export)\b|\b\d+(?:\.\d+)?\b)/g;
      let offset = 0;
      for (const match of text.matchAll(pattern)) {
        if (match.index > offset) target.append(document.createTextNode(text.slice(offset, match.index)));
        const span = document.createElement("span");
        const token = match[0];
        span.className = /^["']/.test(token)
          ? "text-success"
          : /^\/\//.test(token) || /^\/\*/.test(token)
            ? "text-muted"
            : /^\d/.test(token)
              ? "text-info"
              : "text-primary";
        span.textContent = token;
        target.append(span);
        offset = match.index + token.length;
      }
      if (offset < text.length) target.append(document.createTextNode(text.slice(offset)));
    }

    function render(data) {
      current = data;
      title.textContent = data.title || data.filename || "Shared content";
      kind.textContent = data.kind === "paste" ? "Paste" : data.kind === "file" ? "File" : "Clipboard";
      const parts = [];
      if (data.expiresAt) parts.push("Expires: " + new Date(data.expiresAt).toLocaleString());
      if (data.maxDownloads) parts.push("Downloads: " + data.downloads + "/" + data.maxDownloads);
      meta.textContent = parts.join(" · ");

      if (data.kind === "file") {
        textWrap.classList.add("d-none");
        fileWrap.classList.remove("d-none");
        filename.textContent = data.filename || "download";
        fileMeta.textContent = size(data.bytes) + (data.mime ? " · " + data.mime : "");
      } else {
        fileWrap.classList.add("d-none");
        textWrap.classList.remove("d-none");
        const rich = data.kind === "text" && data.html && window.AddonContentEditors && richText;
        plainText?.classList.toggle("d-none", Boolean(rich));
        richText?.classList.toggle("d-none", !rich);
        if (rich) window.AddonContentEditors.render(richText, data);
        else appendHighlighted(textNode, data.text, data.language);
      }

      unlockForm.classList.add("d-none");
      content.classList.remove("d-none");
    }

    async function unlock(value) {
      const result = await post("/unlock", { password: value || "" });
      password = value || "";
      render(result.data);
    }

    unlockForm.addEventListener("submit", async event => {
      event.preventDefault();
      const button = unlockForm.querySelector("button");
      const input = unlockForm.querySelector("input");
      button.disabled = true;
      try {
        await unlock(input.value);
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        button.disabled = false;
      }
    });

    download.addEventListener("click", async () => {
      if (!current) return;
      download.disabled = true;
      try {
        const response = await fetch(base + "/download", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "x-csrf-token": csrf() },
          body: JSON.stringify({ password })
        });
        if (!response.ok) {
          const json = await response.json().catch(() => null);
          throw new Error(json?.message || "Download failed");
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = current.filename || "download";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1200);
        App.toast("Download started.");
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        download.disabled = false;
      }
    });

    unlock("").catch(error => {
      if (!protectedShare) App.toast(error.message, true);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
