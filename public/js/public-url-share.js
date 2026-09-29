/** Public URL shortener page: optional password and 5-second redirect countdown. */
(() => {
  function init() {
    const root = document.querySelector("[data-public-url-share]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const slug = root.dataset.slug;
    const unlockForm = root.querySelector("[data-unlock]");
    const redirect = root.querySelector("[data-redirect]");
    const errorBox = root.querySelector("[data-error]");
    const titleNode = root.querySelector("[data-title]");
    const messageNode = root.querySelector("[data-message]");
    const targetNode = root.querySelector("[data-target]");
    const goNow = root.querySelector("[data-go-now]");
    let timer = null;
    let target = "";

    const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content || "";

    async function unlock(password) {
      const response = await fetch("/share/url/" + encodeURIComponent(slug) + "/unlock", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": csrf() },
        body: JSON.stringify({ password })
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json.status !== true)
        throw new Error(json?.message || tr("Mật khẩu không đúng.", "Incorrect password."));
      start(json.data.data);
    }

    function start(data) {
      if (timer) clearInterval(timer);
      target = data.targetUrl;
      titleNode.textContent = data.title || tr("Đang chuyển hướng", "Redirecting");
      targetNode.textContent = target;
      unlockForm.classList.add("d-none");
      errorBox.classList.add("d-none");
      redirect.classList.remove("d-none");

      let seconds = 5;
      const render = () => {
        messageNode.textContent = tr(
          "Bạn sẽ được chuyển hướng tới link bên dưới sau " + seconds + " giây.",
          "You will be redirected to the link below in " + seconds + " seconds."
        );
      };
      render();
      timer = setInterval(() => {
        seconds -= 1;
        render();
        if (seconds <= 0) {
          clearInterval(timer);
          location.assign(target);
        }
      }, 1000);
    }

    goNow.addEventListener("click", () => {
      if (timer) clearInterval(timer);
      if (target) location.assign(target);
    });

    unlockForm.addEventListener("submit", async event => {
      event.preventDefault();
      const button = unlockForm.querySelector("button");
      button.disabled = true;
      try {
        await unlock(unlockForm.querySelector("input").value);
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove("d-none");
      } finally {
        button.disabled = false;
      }
    });

    unlock("").catch(() => {
      if (root.dataset.protected !== "true") {
        errorBox.textContent = tr("Không thể tải link rút gọn.", "Unable to load the short link.");
        errorBox.classList.remove("d-none");
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
